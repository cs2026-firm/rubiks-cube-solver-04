# Rubik's Cube solver v12 — hybrid of v10 (WASM two-phase) + v11 (pure-JS 16-symmetry G1 sandwich)

Built for bounty `rubiks-cube-solver-01-run-20261129`.

## Result (kit scorer, practice set)

- **Score: 821,893 / 1,000,000** (passed=1, answered 10/10) — beats v10 (816,032) by **+5,861**
- Lengths: i001 16, i002 17, i003 16, i004 15, i005 17, i006 **17** (v10: 18), i007 16, i008 18, i009 18, i010 17 (167 total)
- Per-cube points: i001 812,500; i002 822,837; i003 812,500; i004 896,889; i005 908,651; i006 742,561; i007 812,500; i008 755,556; i009 832,099; i010 822,837
- Time: **47.0 s and 48.0 s** on this VM (limit 60 s); peak RSS **389 / 392 MB** (limit 512 MB)
- Deterministic: two runs byte-identical (`work/out1` == `work/out2`)
- Entry size: 230,725 bytes, well under the 1 MiB limit
- makefun check: **5 passed, 0 failed**, 15 skipped, 5 checked at submission (repo public / owner / created-after-open / commit pushed / duplicate snapshot — submission-time steps, same as v10)

Does NOT reach the 843,270 target (needs i008 17 and i009 17 as well as i006 16; the sandwich finds neither, and the two-phase engine has no 17 for them at phase-1 depth 13 or 14).

## How it works

- **Phase 1 — v10 verbatim** (WASM two-phase): pass 1 + lean + 3 improve rounds. 40.7–41.4 s, RSS 144 MB.
- **Phase 2 — v11 targeted, general rule only**: cubes whose best after phase 1 is longer than 16 moves, worst first (longest best, then lowest id), are tried with the symmetry sandwich (back ball R=8, front radius 5, EVAL_CAP 200). At most 6 front views in total, and the phase stops as soon as any cube improves. No cube id, par, or practice-set fact is used — the rule is purely "best length after phase 1". On the practice set the targets were i006/i008/i009 (18) then i002/i005/i010 (17); i006 improved to 17 in its 2nd view and the phase stopped.
- **The switch works**: `releaseWasm()` drops the WASM instance before the sandwich phase. RSS went 144 MB (end of phase 1) → 316 MB (back ball ready) → 390 MB (done), i.e. the JS arrays did get collected / the WASM pages were freed — unlike the earlier WASM→WASM switch, which stayed at 584–690 MB.

## Design decisions tested (and rejected)

- Back ball R=7 + front 5: i006 only reaches 20 (phase-1 max 12 is too shallow) — R=8 is essential.
- Back ball R=8 + front 5 on i008/i009: best 19 in all 6 views, no gain over v10's 18 — so they are not worth phase-2 views.
- v11 full (41 s) then v10 targeted: would need ~20 s of two-phase rounds to recover i003/i007, totalling ~61 s — rejected on time.
- v10 without Round 3 + v11: loses i003 16→18, i007 16→19, i009 18→19 — far more than phase 2 gains.

## Files

- `entry/` — the submission: `main.ts`, `cube.mjs`, `twophase.mjs`, `views.mjs`, `wasm.mjs` (+`releaseWasm`), `solver.wasm`, `sandwich.mjs`, `sym.bin`, `LICENSE`. No network.
- `work/` — scored outputs (`out1/`, `out2/`, `scores1/`, `scores2/`), logs (`log1`, `log2`), runner (`run.sh`).

Nothing was submitted; no GitHub repo was created; v10 and v11 were not modified.
