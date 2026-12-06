// Rubik's Cube solver — a from-scratch Kociemba two-phase solver.
//
// Written in this session for make.fun's "Build the best Rubik's Cube solver,
// 6 December 2026" (rubiks-cube-solver-01-run-20261206). Node 22 runs
// `node /bot/main.ts`; the program reads /input/<id>/cube.txt and writes
// /output/<id>/solution.txt for each of the set's 10 instances, in one run.
//
// Design:
//   * Cubie model and facelet/move conventions follow the kit's cube.mjs
//     (faces U, R, F, D, L, B; Kociemba facelet order; 18 moves in the
//     half-turn metric; the six BASIC face turns).
//   * Coordinates: corner twist (2187), edge flip (2048), E-slice (11880 =
//     495 combinations x 24 orders), corner permutation (40320), U/D edge
//     permutation (40320). Every move table and pruning table is computed at
//     run time from the six face turns; no tables are shipped, no network,
//     no clock reads. Budgets are counted in search nodes, so two runs write
//     the same bytes.
//   * Search: phase 1 by iterative deepening over the phase-1 depth d1 to
//     the subgroup <U, D, R2, F2, L2, B2>, then phase 2 inside the moves
//     left, iterative-deepened from its lower bound. Several deterministic
//     attempts (canonical order, inverse cube, shuffled orders, and the cube
//     under different phase-1 axes) run inside a fixed node budget each; the
//     shortest solution wins. Every solution is replayed on the scrambled
//     cube and checked solved before it is written.
//   * The half-turn metric counts U, U2 and U' as one move each.
//
// MIT License — see LICENSE.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube conventions

const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const FACE_OF = (m) => (m / 3) | 0;

/** The six face turns as cubie permutations and orientation changes (kit cube.mjs). */
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

/** Facelet numbers of each corner (URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB) and edge. */
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** A cube in cubie form: cp, co (8 corners), ep, eo (12 edges). */
function solvedCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function resetCubie(c) {
  c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.co = [0, 0, 0, 0, 0, 0, 0, 0];
  c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}
function cloneCubie(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
/** Applies one BASIC face turn to the cubie, in place (kit cube.mjs's multiply). */
function applyBasic(c, face) {
  const m = BASIC[face];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}
/** Applies move number m (face x 3 + power) to the cubie, in place. */
function applyMove(c, m) {
  const face = FACE_OF(m);
  for (let k = 0; k <= m % 3; k++) applyBasic(c, face);
}
function applyMoves(c, moves) {
  for (const m of moves) applyMove(c, m);
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function permParity(p) {
  let s = 0;
  for (let i = 1; i < p.length; i++) for (let j = 0; j < i; j++) if (p[j] > p[i]) s++;
  return s % 2;
}
/** The cube a facelet string names, or null when it names none a cube can be in. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  // A cube's parities must agree: corner/edge permutation parity, twist sum, flip sum.
  let ts = 0; for (let i = 0; i < 8; i++) ts += c.co[i];
  let fs = 0; for (let i = 0; i < 12; i++) fs += c.eo[i];
  if (ts % 3 !== 0 || fs % 2 !== 0 || permParity(c.cp) !== permParity(c.ep)) return null;
  return c;
}
/** The inverse cube: the state that undoes this one (C times C^-1 is solved). */
function inverseCubie(c) {
  const inv = solvedCubie();
  for (let to = 0; to < 8; to++) {
    let j = 0; while (c.cp[j] !== to) j++;
    inv.cp[to] = j; inv.co[to] = (3 - c.co[j]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    let j = 0; while (c.ep[j] !== to) j++;
    inv.ep[to] = j; inv.eo[to] = c.eo[j];
  }
  return inv;
}
/** The inverse of a move sequence: reversed, each move inverted. */
function invertMoves(moves) {
  const invPow = [2, 1, 0];
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = FACE_OF(m) * 3 + invPow[m % 3];
  }
  return out;
}

// ---------------------------------------------------------------- coordinates

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return Math.round(s);
}

/** Corner twist, 0..2186: base-3 number, co[0] the least significant digit. */
function twistOf(co) {
  let v = 0;
  for (let i = 6; i >= 0; i--) v = v * 3 + co[i];
  return v;
}
function setTwist(c, t) {
  let s = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
/** Edge flip, 0..2047: base-2 number, eo[0] the least significant digit. */
function flipOf(eo) {
  let v = 0;
  for (let i = 10; i >= 0; i--) v = v * 2 + eo[i];
  return v;
}
function setFlip(c, f) {
  let s = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = f % 2; s += c.eo[i]; f = (f / 2) | 0; }
  c.eo[11] = (2 - (s % 2)) % 2;
}
/**
 * E-slice coordinate, 0..11879: combination (0..494) x 24 order. The combination
 * ranks the four positions holding the slice edges FR, FL, BL, BR (values 8..11)
 * by binomial coefficients; the order is the Lehmer code of those edges in
 * position order. The solved combination {8, 9, 10, 11} ranks 494, so the
 * solved coordinate is 494 * 24 = 11856.
 */
const SLICE_SOLVED = 494 * 24;
function sliceOf(ep) {
  const pos = []; const vals = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { pos.push(i); vals.push(ep[i] - 8); }
  let comb = 0;
  for (let k = 0; k < 4; k++) comb += cnk(pos[k], k + 1);
  let perm = 0;
  const used = [false, false, false, false];
  for (let k = 0; k < 4; k++) {
    let r = 0;
    for (let v = 0; v < vals[k]; v++) if (!used[v]) r++;
    used[vals[k]] = true;
    perm = perm * (4 - k) + r;
  }
  return comb * 24 + perm;
}
function setSlice(c, s) {
  let comb = (s / 24) | 0; let perm = s % 24;
  const pos = new Array(4);
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (cnk(p + 1, k + 1) <= comb) p++;
    comb -= cnk(p, k + 1);
    pos[k] = p;
  }
  const rem = [0, 1, 2, 3];
  const vals = new Array(4);
  for (let k = 0; k < 4; k++) {
    const f = FACT[3 - k];
    const idx = (perm / f) | 0;
    perm %= f;
    vals[k] = rem.splice(idx, 1)[0];
  }
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let k = 0; k < 4; k++) c.ep[pos[k]] = vals[k] + 8;
  let u = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] === -1) c.ep[i] = u++;
}
/** Corner permutation, 0..40319: Lehmer code of cp[0..7]. */
function cpOf(cp) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let r = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) r++;
    v = v * (8 - i) + r;
  }
  return v;
}
function setCp(c, v) {
  const rem = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const idx = (v / f) | 0;
    v %= f;
    c.cp[i] = rem.splice(idx, 1)[0];
  }
}
/**
 * U/D edge permutation, 0..40319: Lehmer code of ep[0..7]. Only defined while
 * the eight U/D edges sit in the eight U/D positions, which phase-2 moves
 * preserve — so this coordinate is used for phase 2 only.
 */
function ep8Of(ep) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let r = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) r++;
    v = v * (8 - i) + r;
  }
  return v;
}
function setEp8(c, v) {
  const rem = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const idx = (v / f) | 0;
    v %= f;
    c.ep[i] = rem.splice(idx, 1)[0];
  }
  for (let i = 8; i < 12; i++) c.ep[i] = i;
}

// ---------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 11880;
const N_COMB = 495;
const N_CP = 40320;
const N_EP8 = 40320;

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IDX2 = new Int8Array(18).fill(-1);
for (let i = 0; i < MOVES2.length; i++) IDX2[MOVES2[i]] = i;

const T = {};

/**
 * A move table for one coordinate: for every value, the value after each of
 * the 18 moves. Built by putting a representative cubie (that coordinate set,
 * everything else solved) through the six face turns.
 */
function buildMoveTable(size, setFn, getFn) {
  const tab = new Int32Array(size * 18);
  const c = solvedCubie();
  for (let i = 0; i < size; i++) {
    resetCubie(c);
    setFn(c, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        applyBasic(c, f);
        tab[i * 18 + f * 3 + k] = getFn(c);
      }
      applyBasic(c, f); // the fourth turn restores the representative
    }
  }
  return tab;
}

/** A breadth-first pruning table: the fewest moves from the solved state. */
function buildPruning(size, moves, next, start = 0) {
  const tab = new Uint8Array(size).fill(255);
  tab[start] = 0;
  const q = new Int32Array(size);
  let head = 0; let tail = 0;
  q[tail++] = start;
  while (head < tail) {
    const s = q[head++];
    const d = tab[s] + 1;
    for (let k = 0; k < moves.length; k++) {
      const t = next(s, moves[k]);
      if (tab[t] === 255) {
        tab[t] = d;
        q[tail++] = t;
      }
    }
  }
  return tab;
}

function buildTables() {
  if (T.ready) return;
  T.twistM = buildMoveTable(N_TWIST, setTwist, (c) => twistOf(c.co));
  T.flipM = buildMoveTable(N_FLIP, setFlip, (c) => flipOf(c.eo));
  T.sliceM = buildMoveTable(N_SLICE, setSlice, (c) => sliceOf(c.ep));
  T.cpM = buildMoveTable(N_CP, setCp, (c) => cpOf(c.cp));
  // The slice combination after a move depends only on the combination.
  T.combM = buildMoveTable(N_COMB, (c, i) => setSlice(c, i * 24), (c) => (sliceOf(c.ep) / 24) | 0);
  // U/D edge permutation and slice order under phase-2 moves only.
  T.epM2 = new Int32Array(N_EP8 * 10);
  {
    const c = solvedCubie();
    for (let i = 0; i < N_EP8; i++) {
      resetCubie(c);
      setEp8(c, i);
      for (let k = 0; k < MOVES2.length; k++) {
        const m = MOVES2[k];
        const d = cloneCubie(c);
        applyMove(d, m);
        T.epM2[i * 10 + k] = ep8Of(d.ep);
      }
    }
  }
  T.permM = new Int32Array(24 * 10);
  {
    const c = solvedCubie();
    for (let i = 0; i < 24; i++) {
      resetCubie(c);
      setSlice(c, SLICE_SOLVED + i);
      for (let k = 0; k < MOVES2.length; k++) {
        const m = MOVES2[k];
        const d = cloneCubie(c);
        applyMove(d, m);
        T.permM[i * 10 + k] = sliceOf(d.ep) % 24;
      }
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  // The solved slice combination is 494 (the E-slice edges in place), so the
  // phase-1 tables are grown from (twist 0, combination 494), not from 0.
  T.p1a = buildPruning(N_TWIST * N_COMB, all, (s, m) => {
    const tw = (s / N_COMB) | 0; const cb = s % N_COMB;
    return T.twistM[tw * 18 + m] * N_COMB + T.combM[cb * 18 + m];
  }, N_COMB - 1);
  T.p1b = buildPruning(N_FLIP * N_COMB, all, (s, m) => {
    const fl = (s / N_COMB) | 0; const cb = s % N_COMB;
    return T.flipM[fl * 18 + m] * N_COMB + T.combM[cb * 18 + m];
  }, N_COMB - 1);
  T.p2a = buildPruning(N_CP * 24, MOVES2, (s, m) => {
    const cp = (s / 24) | 0; const pm = s % 24;
    return T.cpM[cp * 18 + m] * 24 + T.permM[pm * 10 + IDX2[m]];
  });
  T.p2b = buildPruning(N_EP8 * 24, MOVES2, (s, m) => {
    const ep = (s / 24) | 0; const pm = s % 24;
    return T.epM2[ep * 10 + IDX2[m]] * 24 + T.permM[pm * 10 + IDX2[m]];
  });
  T.ready = true;
}

// ---------------------------------------------------------------- whole-cube rotations

/** Face normals in 3D (x right, y up, z toward the viewer): U, R, F, D, L, B. */
const FACE_NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
/** Position and normal of every facelet, from the net in the kit's cube.mjs. */
const FACELET_MODEL = (() => {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        let p;
        if (f === 0) p = [c - 1, 1, r - 1];
        else if (f === 1) p = [1, 1 - r, 1 - c];
        else if (f === 2) p = [c - 1, 1 - r, 1];
        else if (f === 3) p = [c - 1, -1, 1 - r];
        else if (f === 4) p = [-1, 1 - r, c - 1];
        else p = [1 - c, 1 - r, -1];
        out[f * 9 + r * 3 + c] = { p, n: FACE_NORMALS[f] };
      }
    }
  }
  return out;
})();
const FACELET_KEY = (() => {
  const m = new Map();
  for (let i = 0; i < 54; i++) {
    const f = FACELET_MODEL[i];
    m.set(f.p.join(',') + '|' + f.n.join(','), i);
  }
  return m;
})();

const matMul = (a, b) => {
  // (a after b): apply b first, then a.
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
};
const matVec = (m, v) => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const matTranspose = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const matKey = (m) => m.join(',');

/**
 * A whole-cube rotation, built from its 3x3 matrix: the facelet permutation
 * that rotates a facelet string, and the face map that sends a move on the
 * rotated cube back to a move on the original cube.
 */
function makeRotation(mat) {
  const inv = matTranspose(mat);
  const perm = new Array(54);
  for (let j = 0; j < 54; j++) {
    const f = FACELET_MODEL[j];
    const p = matVec(inv, f.p);
    const n = matVec(inv, f.n);
    perm[j] = FACELET_KEY.get(p.join(',') + '|' + n.join(','));
  }
  const faceMap = new Array(6);
  for (let f = 0; f < 6; f++) {
    const n = matVec(mat, FACE_NORMALS[f]);
    faceMap[f] = FACE_NORMALS.findIndex((x) => x[0] === n[0] && x[1] === n[1] && x[2] === n[2]);
  }
  const invFaceMap = new Array(6);
  for (let f = 0; f < 6; f++) invFaceMap[faceMap[f]] = f;
  return { perm, faceMap, invFaceMap };
}

/** The 24 rotations, generated from 90-degree turns about the x and y axes. */
const ROTATIONS = (() => {
  const rx = [1, 0, 0, 0, 0, -1, 0, 1, 0]; // (x, y, z) -> (x, -z, y)
  const ry = [0, 0, 1, 0, 1, 0, -1, 0, 0]; // (x, y, z) -> (z, y, -x)
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const seen = new Map();
  const queue = [id];
  seen.set(matKey(id), id);
  while (queue.length > 0) {
    const m = queue.pop();
    for (const g of [rx, ry]) {
      const n = matMul(g, m);
      const k = matKey(n);
      if (!seen.has(k)) {
        seen.set(k, n);
        queue.push(n);
      }
    }
  }
  return Array.from(seen.values()).map(makeRotation);
})();

/** A rotation that puts the R/L axis where U/D was (faceMap[R] == U). */
const ROT_AXIS_RL = ROTATIONS.find((r) => r.faceMap[1] === 0);
/** A rotation that puts the F/B axis where U/D was (faceMap[F] == U). */
const ROT_AXIS_FB = ROTATIONS.find((r) => r.faceMap[2] === 0);

/**
 * The facelet string of the cube rotated by `rot`. A whole-cube rotation
 * moves the centres, which the fixed-centre cubie model cannot show by
 * permuting positions alone, so the colours are relabelled by the same
 * rotation (the face a centre moves to) as well: the rotated string is the
 * position permutation followed by the colour relabelling. Verified against
 * the kit's cube: every single move under every one of the 24 rotations
 * maps to the move of the face it rotates to.
 */
function rotateFacelets(s, rot) {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = FACES[rot.faceMap[FACES.indexOf(s[rot.perm[j]])]];
  return out.join('');
}

// ---------------------------------------------------------------- the search

/** The canonical move order: the 18 moves in numeric order. */
const CANON_ORDER = Array.from({ length: 18 }, (_, i) => i);

/**
 * The moves allowed after a move of face `last` (6 = start): no face twice
 * running, and opposite faces only in the order U D, R L, F B (a D after a U
 * is allowed, a U after a D is not). Every state reachable in n moves has a
 * representative sequence obeying this, so nothing is lost.
 */
function allowedAfter(last, order) {
  const out = [];
  for (const m of order) {
    const f = FACE_OF(m);
    if (last !== 6 && (f === last || (last >= 3 && f === last - 3))) continue;
    out.push(m);
  }
  return out;
}

/**
 * One deterministic search of a cube: phase 1 by iterative deepening over
 * the phase-1 depth d1, then phase 2 inside the moves left, iterative-
 * deepened from its lower bound. Keeps the shortest solution found within
 * `nodes` search nodes and `maxLen` moves. Returns { moves, nodes } or null.
 */
function solveAttempt(cubie, order, nodes, maxLen) {
  const next1 = []; const next2 = [];
  for (let last = 0; last < 7; last++) {
    next1[last] = allowedAfter(last, order);
    next2[last] = allowedAfter(last, order).filter((m) => IDX2[m] >= 0);
  }
  const path = new Int8Array(40);
  let best = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (tw, fl, sl) => {
    const c = (sl / 24) | 0;
    const a = T.p1a[tw * N_COMB + c];
    const b = T.p1b[fl * N_COMB + c];
    return a > b ? a : b;
  };
  const dist2 = (cp, ep, pm) => {
    const a = T.p2a[cp * 24 + pm];
    const b = T.p2b[ep * 24 + pm];
    return a > b ? a : b;
  };

  function phase2(depth, togo, cp, ep, pm, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return cp === 0 && ep === 0 && pm === 0;
    if (dist2(cp, ep, pm) > togo) return false;
    const list = next2[last];
    for (let k = 0; k < list.length; k++) {
      const m = list[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.cpM[cp * 18 + m], T.epM2[ep * 10 + IDX2[m]], T.permM[pm * 10 + IDX2[m]], FACE_OF(m))) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    const c = cloneCubie(cubie);
    for (let i = 0; i < d1; i++) applyMove(c, path[i]);
    const cp = cpOf(c.cp);
    const ep = ep8Of(c.ep);
    const pm = sliceOf(c.ep) % 24;
    const last = d1 === 0 ? 6 : FACE_OF(path[d1 - 1]);
    const d2min = dist2(cp, ep, pm);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, ep, pm, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, tw, fl, sl, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      // In the subgroup: twist and flip solved and the E-slice edges in the
      // slice — in any order (the slice permutation is phase 2's job), so
      // the check is on the slice combination, not the full coordinate.
      // The last phase-1 move must not itself be a phase-2 move (that
      // solution is found with phase 2 starting one move sooner).
      if (tw === 0 && fl === 0 && ((sl / 24) | 0) === N_COMB - 1 && (depth === 0 || IDX2[path[depth - 1]] < 0)) startPhase2(depth);
      return;
    }
    if (dist1(tw, fl, sl) > togo) return;
    const list = next1[last];
    for (let k = 0; k < list.length; k++) {
      const m = list[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.twistM[tw * 18 + m], T.flipM[fl * 18 + m], T.sliceM[sl * 18 + m], FACE_OF(m));
      if (stop) return;
    }
  }

  const tw0 = twistOf(cubie.co);
  const fl0 = flipOf(cubie.eo);
  const sl0 = sliceOf(cubie.ep);
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, tw0, fl0, sl0, 6);
  return best === null ? null : { moves: best, nodes: spent };
}

// ---------------------------------------------------------------- attempts

/**
 * The attempt schedule: each entry is one deterministic search of the cube
 * (or of a variant of it) inside a fixed node budget. The shortest verified
 * solution across attempts wins. Node budgets, not the clock, bound the work.
 * Measured on the practice set (see BUILD_LOG.md): the shuffled-order and
 * rotation-inverse attempts never improved a cube over these four, and
 * larger budgets did not either, so the schedule stays at four attempts —
 * about 24 s of the 60 s wall on this machine, leaving margin for a slower
 * grader CPU.
 */
const SCHEDULE = [
  { kind: 'plain', nodes: 10_000_000 }, // canonical order
  { kind: 'inverse', nodes: 10_000_000 }, // inverse cube, canonical
  { kind: 'rotR', nodes: 10_000_000 }, // R/L axis as U/D
  { kind: 'rotF', nodes: 10_000_000 }, // F/B axis as U/D
];
const MAX_LEN = 22;

/** Solves one cube; returns the shortest verified move list, or null. */
function solveCube(cube, facelets) {
  let best = null;
  let bestLen = MAX_LEN + 1;
  for (const att of SCHEDULE) {
    let variant = cube;
    let mapBack = null;
    if (att.kind === 'inverse') {
      variant = inverseCubie(cube);
    } else if (att.kind === 'rotR' || att.kind === 'rotF') {
      const rot = att.kind === 'rotR' ? ROT_AXIS_RL : ROT_AXIS_FB;
      variant = fromFacelets(rotateFacelets(facelets, rot));
      if (variant === null) continue;
      mapBack = rot.invFaceMap;
    }
    const order = CANON_ORDER;
    const res = solveAttempt(variant, order, att.nodes, MAX_LEN);
    if (res === null) continue;
    let moves = res.moves;
    if (att.kind === 'inverse') moves = invertMoves(moves);
    else if (mapBack !== null) moves = moves.map((m) => mapBack[FACE_OF(m)] * 3 + (m % 3));
    // Every solution is replayed on the scrambled cube and checked solved.
    const test = cloneCubie(cube);
    applyMoves(test, moves);
    if (!isSolved(test)) continue;
    if (moves.length < bestLen) {
      best = moves;
      bestLen = moves.length;
      if (bestLen <= 17) break; // excellent already; save the remaining budget
    }
  }
  if (best === null) {
    // Safety net: a first-solution search with a generous budget. The
    // two-phase search finds one quickly; this only fires if every
    // attempt above spent its budget without one.
    const res = solveAttempt(cube, CANON_ORDER, 20_000_000, MAX_LEN);
    if (res !== null) {
      const test = cloneCubie(cube);
      applyMoves(test, res.moves);
      if (isSolved(test)) best = res.moves;
    }
  }
  return best;
}

// ---------------------------------------------------------------- main

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(text);
  let moves = [];
  if (cube !== null) {
    const sol = solveCube(cube, text);
    if (sol !== null) moves = sol;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
