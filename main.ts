// Rubik's cube solver v12: hybrid of v10 (WASM two-phase) and v11 (pure-JS
// 16-symmetry G1 sandwich). Phase 1 is v10 verbatim: pass 1 + 3 improve rounds.
// Phase 2 is v11 targeted by a GENERAL rule only: cubes whose best after
// phase 1 is longer than 16 moves, worst first (longest best, then lowest id),
// are tried with the sandwich engine, at most 6 front views in total across
// the whole phase, and the phase stops as soon as any cube improves. No
// cube id, par, or practice-set fact is used anywhere: the rule is purely
// "best length after phase 1". Every phase-2 solution is verified by applying
// it to the original cube before it is kept, and every final solution is
// re-verified before it is written out. All budgets are node counts / fixed
// radii / fixed view counts, never the clock, so two runs are byte-identical.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, coordsOf } from './twophase.mjs';
import { initWasm, releaseWasm, solveWasm as solve } from './wasm.mjs';
import { readFileSync as readBytes } from 'node:fs';
import * as S from './sandwich.mjs';
import { ROT_ID, ROT_X, ROT_Z, viewString, moveMap, invertCube, invertSeq } from './views.mjs';

// ---- Phase 1 (v10 verbatim) ----
const LEAN = [6000000, 4500000, 3500000, 2500000, 1500000, 1000000];
const VIEW_SHARE = [0.32, 0.24, 0.18, 0.12, 0.08, 0.06];

function buildViews(cube) {
  const views = [];
  for (const M of [ROT_ID, ROT_X, ROT_Z]) {
    const back = moveMap(M);
    const vc = M === ROT_ID ? cube : Cube.fromFacelets(viewString(cube.toFacelets(), M));
    for (const inv of [false, true]) {
      views.push({ cube: inv ? invertCube(vc) : vc, back, inv, firstLen: Infinity });
    }
  }
  return views;
}

const unmap = (v, moves) => (v.inv ? invertSeq(moves) : moves).map((m) => v.back[m]);

function improve(job, budgets) {
  const { views } = job;
  for (let i = 0; i < views.length && job.best !== null && job.best.length > 14; i++) {
    let remaining = budgets[i];
    while (remaining > 0 && job.best !== null && job.best.length > 14) {
      const cap = Math.min(20, job.best.length - 1);
      if (job.nextD1[i] > cap) break;
      const r = solve(views[i].cube, { maxLength: cap, nodes: remaining, first: false, d1Start: job.nextD1[i] });
      remaining -= r.nodes;
      job.nextD1[i] = r.nextD1;
      if (r.moves !== null) {
        const mapped = unmap(views[i], r.moves);
        if (mapped.length < job.best.length) job.best = mapped;
      }
      if (r.nodes === 0) break;
    }
  }
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const tStart = Date.now();
const rss = () => (process.memoryUsage().rss / 1048576).toFixed(0);
initTables();
await initWasm(readBytes(new URL('./solver.wasm', import.meta.url)), coordsOf(new Cube()).tables);

const jobs = [];
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const views = buildViews(cube);
  let best = null;
  for (const v of views) {
    const r = solve(v.cube, { maxLength: 22, first: true });
    if (r.moves !== null) {
      v.firstLen = r.moves.length;
      const mapped = unmap(v, r.moves);
      if (best === null || mapped.length < best.length) best = mapped;
    }
  }
  views.sort((a, b) => a.firstLen - b.firstLen);
  const job = { id, cube, views, best, nextD1: views.map(() => 0) };
  if (best !== null) improve(job, LEAN);
  jobs.push(job);
}

const ROUNDS = [
  [200000000, 150000000, 110000000, 75000000, 45000000],
  [280000000, 210000000, 150000000, 95000000, 60000000],
  [260000000, 190000000, 130000000],
];
for (const round of ROUNDS) {
  const ranked = [...jobs].sort((a, b) =>
    (b.best?.length ?? 99) - (a.best?.length ?? 99) || (a.id < b.id ? -1 : 1));
  round.forEach((chunk, rank) => {
    const job = ranked[rank];
    if (!job || job.best === null || job.best.length <= 15) return;
    improve(job, VIEW_SHARE.map((s) => Math.round(chunk * s)));
  });
}
console.error(`[v12] phase1 done ${((Date.now() - tStart) / 1000).toFixed(1)}s rss=${rss()}MB bests=${jobs.map((j) => j.best.length).join(',')}`);

// ---- Phase 2 (v11 targeted, general rule only) ----
// Targeted cubes: best longer than 16 after phase 1, worst first.
// At most PHASE2_VIEW_CAP front views in total; stop as soon as any cube improves.
const FRONT_R = 5;
const EVAL_CAP = 200;
const PHASE2_VIEW_CAP = 6;
const targets = [...jobs]
  .filter((j) => j.best !== null && j.best.length > 16)
  .sort((a, b) => b.best.length - a.best.length || (a.id < b.id ? -1 : 1));

if (targets.length > 0) {
  // Drop the WASM engine before the memory-heavy sandwich phase.
  releaseWasm();
  const { tables: T } = coordsOf(new Cube());
  S.initSym(new Uint16Array(readBytes(new URL('./sym.bin', import.meta.url)).buffer));
  S.init(T);
  S.growBack(8);
  const home = coordsOf(new Cube());
  S.p2BuildBack(T.merge[home.ul * 1320 + home.db], home.c6);
  console.error(`[v12] phase2 back ball ready ${((Date.now() - tStart) / 1000).toFixed(1)}s rss=${rss()}MB targets=${targets.map((j) => j.id + ':' + j.best.length).join(',')}`);

  let viewsUsed = 0;
  let improved = false;
  for (const job of targets) {
    if (improved || viewsUsed >= PHASE2_VIEW_CAP) break;
    const views = buildViews(job.cube);
    for (const v of views) {
      if (improved || viewsUsed >= PHASE2_VIEW_CAP) break;
      viewsUsed++;
      const c = coordsOf(v.cube);
      const maxLen = job.best.length - 1;
      const nj = S.growFrontAndJoin(c.tw, c.fl, (c.sl / 24) | 0, FRONT_R, Math.min(13, maxLen), c.c6, c.ul, c.db, c.par, c.sl);
      const joins = S.getJoins();
      const cands = [];
      for (let j = 0; j < nj; j++) {
        const len = joins[j * 4 + 2] & 0xFF, bound = (joins[j * 4 + 2] >>> 8) & 0xFF;
        if (len + bound < job.best.length) cands.push({ len, bound, ord: j });
      }
      cands.sort((x, y) => (x.len + x.bound) - (y.len + y.bound) || x.len - y.len || x.ord - y.ord);
      const p2Cache = new Map();
      let evaluated = 0;
      const seq = new Int8Array(40);
      for (const cand of cands) {
        if (cand.len + cand.bound >= job.best.length) break;
        if (evaluated >= EVAL_CAP) break;
        const len = S.joinSeqOf(cand.ord, seq);
        const landing = v.cube.clone().apply([...seq.slice(0, len)]);
        const lc = coordsOf(landing);
        const ud = T.merge[lc.ul * 1320 + lc.db];
        const key = ((ud * 20160 + lc.c6) * 24 + (lc.sl % 24)) * 2 + lc.par;
        let d = p2Cache.get(key);
        if (d === undefined) { d = S.p2Eval(ud, lc.c6, lc.sl % 24, lc.par); p2Cache.set(key, d); }
        evaluated++;
        if (d >= 0) {
          const total = cand.len + d;
          if (total < job.best.length) {
            const wit = [...S.p2Scratch().slice(0, d)];
            const full = unmap(v, [...seq.slice(0, len)].concat(wit));
            if (job.cube.clone().apply(full).isSolved()) {
              job.best = full;
              improved = true;
            }
          }
        }
      }
    }
    console.error(`[v12] phase2 ${job.id} best=${job.best.length} improved=${improved} viewsUsed=${viewsUsed} ${((Date.now() - tStart) / 1000).toFixed(1)}s rss=${rss()}MB`);
  }
  console.error(`[v12] phase2 done ${((Date.now() - tStart) / 1000).toFixed(1)}s rss=${rss()}MB improved=${improved} viewsUsed=${viewsUsed}`);
}

// ---- Output: verify every solution against the original cube before writing. ----
for (const job of jobs) {
  mkdirSync(join(O, job.id), { recursive: true });
  const ok = job.best !== null && job.cube.clone().apply(job.best).isSolved();
  writeFileSync(join(O, job.id, 'solution.txt'), ok ? job.best.map(moveName).join(' ') + '\n' : '\n');
}
console.error(`[v12] total ${((Date.now() - tStart) / 1000).toFixed(1)}s rss=${rss()}MB bests=${jobs.map((j) => j.best.length).join(',')}`);
