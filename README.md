[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zhuangxin456/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zhuangxin456/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver — two-phase, six views

A Rubik's Cube solver written for the make.fun bounty
[rubiks-cube-solver-01-run-20261206](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

`main.ts` (Node 22, no dependencies) reads every instance under `/input`
(or `$MAKEFUN_INPUT_DIR`), solves each cube, and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`) in the half-turn
metric.

## How it works

- **Two-phase search (Kociemba's algorithm).** Phase 1 brings the cube into
  the subgroup G1 = <U, D, R2, F2, L2, B2> — orientations solved, slice edges
  in the slice — and phase 2 solves inside G1. Both phases are IDA* searches
  driven by pattern-database pruning tables (twist×slice, flip×slice,
  twist×flip for phase 1; corner-permutation×slice-permutation and
  edge-permutation×slice-permutation for phase 2), all built by BFS at
  start-up.
- **Six views.** Every cube is attacked as drawn, rotated so the F/B or L/R
  axis becomes the phase-1 axis, and inverted — six views in all, each with
  its own node quota; the shortest solution wins. A phase-1 landing may also
  end one G1 move short of G1, that move doubling as phase 2's first move.
- **Deterministic.** All search is cut off by node budgets, never by the
  clock, and every table is built deterministically, so two executions write
  byte-identical output.

On the kit's practice set this scores about 716,000 of 1,000,000 (house
baseline two-phase 1.0.0: about 585,000), with the slowest local execution
around 16 seconds of the 60-second wall budget.

## Licence

MIT — see `LICENSE`.
