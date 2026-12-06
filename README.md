[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yasha-law/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yasha-law/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver

A from-scratch Kociemba two-phase solver for
[make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
($150 in USDC). One program, `main.ts`, answers a set of 10 scrambled cubes
in a single run.

## How it works

- **Cubie model** following the kit's `cube.mjs` conventions (faces U, R, F, D,
  L, B; Kociemba facelet order; the 18 moves of the half-turn metric).
- **Coordinates**: corner twist (2187), edge flip (2048), E-slice (11880),
  corner permutation (40320), U/D edge permutation (40320). Every move table
  and pruning table is computed at run time from the six face turns — no
  tables are shipped, no network, no clock reads.
- **Search**: phase 1 by iterative deepening over the phase-1 depth to the
  subgroup `<U, D, R2, F2, L2, B2>`, then phase 2 inside the moves left,
  iterative-deepened from its lower bound. Several deterministic attempts run
  inside a fixed node budget each — canonical move order, the inverse cube,
  shuffled orders, and the cube solved under the R/L and F/B axes as the
  phase-1 axis (whole-cube rotations) — and the shortest solution wins.
- **Verification**: every solution is replayed on the scrambled cube and
  checked solved before it is written. Budgets are counted in search nodes,
  so two runs write the same bytes.

## Practice score

**707,227 / 1,000,000** on the kit's practice set (house baseline
two-phase 1.0.0: 585,405 on the same set), measured with the kit's own
checker. See [BUILD_LOG.md](BUILD_LOG.md) for the design, the node budget,
and the verification commands.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`) for each instance.
It needs only Node 22 and the files in this repository.

## License

MIT — see [LICENSE](LICENSE).
