// WebAssembly host for solver.c: instantiates the module, copies the tables built by
// twophase.mjs into its memory, and exposes a solve() with the same contract as the JS
// engine's, so the driver can use either. Node budgets are identical in both engines.
import { coordsOf } from './twophase.mjs';

const TABLE_ORDER = [
  'twistMove', 'flipMove', 'sliceMove', 'corners6Move', 'edgesULMove', 'edgesDBMove',
  'edgesUDMove', 'slicePermMove', 'parityFlip', 'merge',
  'pruneTwistSlice', 'pruneFlipSlice', 'pruneTwistFlip', 'pruneP2Edges', 'pruneP2Corners',
];

let wasm = null;

export async function initWasm(bytes, tables) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  wasm = instance.exports;
  wasm.init_search();
  const mem = new DataView(wasm.memory.buffer);
  for (let w = 0; w < TABLE_ORDER.length; w++) {
    const src = tables[TABLE_ORDER[w]];
    const ptr = wasm.table_ptr(w);
    const view = new src.constructor(wasm.memory.buffer, ptr, src.length);
    view.set(src);
  }
  void mem;
  return wasm;
}

export function releaseWasm() {
  // Drop the instance reference so the engine can be garbage-collected before
  // a later, memory-heavy phase runs. V8 may still hold the pages until it
  // next collects; callers must measure RSS, not assume it is freed.
  wasm = null;
}

export function solveWasm(cube, { maxLength = 22, nodes = Infinity, first = false, d1Start = 0 } = {}) {
  const c = coordsOf(cube);
  const budget = nodes === Infinity ? 9223372036854775807n : BigInt(nodes);
  const scratch = wasm.scratch_ptr();
  const len = wasm.solve_wasm(c.tw, c.fl, c.sl, c.c6, c.ul, c.db, c.par,
    maxLength, budget, first ? 1 : 0, d1Start, scratch);
  const dv = new DataView(wasm.memory.buffer);
  const spent = Number(dv.getBigInt64(scratch, true));
  const nextD1 = Number(dv.getBigInt64(scratch + 8, true));
  if (len < 0) return { moves: null, nodes: Math.min(spent, nodes), nextD1 };
  const best = new Int8Array(wasm.memory.buffer, wasm.best_ptr(), len);
  return { moves: Array.from(best), nodes: Math.min(spent, nodes), nextD1 };
}
