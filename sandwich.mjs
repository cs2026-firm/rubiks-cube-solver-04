// Pure-JS G1 sandwich / meet-in-the-middle with 16-fold symmetry reduction.
//
// The back ball is a BFS in the (twist, flip, comb) quotient space from the identity,
// stored modulo the 16 symmetries preserving the UD axis (see sym.bin): each node is one
// orbit, keyed by the canonical (minimum) key of its 16 images. Radius 7 unsymmetrised
// is 13.2M states; as orbits it is ~0.8M, and radius 8 (~150M states) becomes ~9M
// orbits -- affordable in JS time and memory. The back ball is built once and shared by
// all cubes and views (the quotient space does not depend on the cube or the axis).
//
// The front ball grows from a scrambled cube (one view) in the same quotient space.
// A front node joins when its orbit is in the back ball; the join sequence is the front
// path plus the inverse of the back path to that orbit's representative, transformed by
// the symmetry that maps the front node onto the representative. Landings are evaluated
// with the exact p2 MITM (distance <= 10); every returned solution is verified by
// applying it to the cube.
//
// All budgets are node counts / fixed radii, never the clock, so runs are deterministic.

const N_FLIP = 2048, N_COMB = 495, HOME_COMB = 494;
const KEY_TW = N_FLIP * N_COMB; // 1013760
const keyOf = (tw, fl, comb) => (tw * N_FLIP + fl) * N_COMB + comb;

let T = null, combMove = null;
// symmetry tables (Uint16 views into sym.bin)
let SYM_TW = null, SYM_CB = null, SYM_PF = null, SYM_MC = null, SYM_MP = null, SYM_INV = null;

export function initSym(symU16) {
  if (symU16[0] !== 0x5359) throw new Error('sym.bin magic mismatch');
  let o = 1;
  SYM_TW = symU16.subarray(o, o + 16 * 2187); o += 16 * 2187;
  SYM_CB = symU16.subarray(o, o + 16 * 495); o += 16 * 495;
  SYM_PF = symU16.subarray(o, o + 16 * 2048); o += 16 * 2048;
  SYM_MC = symU16.subarray(o, o + 16 * 495); o += 16 * 495;
  SYM_MP = symU16.subarray(o, o + 16 * 18); o += 16 * 18;
  SYM_INV = symU16.subarray(o, o + 16);
  // spot checks: symmetry 0 is the identity on every table
  if (SYM_TW[123] !== 123 || SYM_CB[100] !== 100 || SYM_PF[1000] !== 1000 || SYM_MC[100] !== 0 || SYM_MP[5] !== 5 || SYM_INV[0] !== 0) {
    throw new Error('sym.bin identity spot check failed');
  }
}

// Canonical key of (tw, fl, comb) and the first symmetry attaining it.
// Key order is lexicographic in (tw, fl, comb), so the min is found by min tw, then min fl,
// then min comb. Returns [canonKey, sigma].
export function canon(tw, fl, comb) {
  let minTw = 0xFFFF;
  for (let s = 0; s < 16; s++) { const t = SYM_TW[s * 2187 + tw]; if (t < minTw) minTw = t; }
  let bestF = 0xFFFF, bestC = 0xFFFF, bestS = 0;
  for (let s = 0; s < 16; s++) {
    if (SYM_TW[s * 2187 + tw] !== minTw) continue;
    const f = SYM_PF[s * 2048 + fl] ^ SYM_MC[s * 495 + comb];
    const c = SYM_CB[s * 495 + comb];
    if (f < bestF || (f === bestF && c < bestC)) { bestF = f; bestC = c; bestS = s; }
  }
  return [(minTw * N_FLIP + bestF) * N_COMB + bestC, bestS];
}

// ---- back ball (orbit BFS) ----
const BH_BITS = 24, BH_MASK = (1 << BH_BITS) - 1;
const MAX_BNODES = 1 << 24; // 16.7M orbits (radius 8 is ~9M)
const bhVal = new Int32Array(1 << BH_BITS);
const bkey = new Uint32Array(MAX_BNODES);
const bpack = new Uint32Array(MAX_BNODES);
const bsym = new Uint8Array(MAX_BNODES); // symmetry mapping each node onto its representative
const blayer = new Int32Array(33);
const frontier = new Uint32Array(MAX_BNODES);
let bcount = 0, bdepthMax = 0;

function bhFind(k) {
  let h = (Math.imul(k, 2654435761) >>> (32 - BH_BITS)) & BH_MASK;
  while (bhVal[h] !== 0) { const idx = bhVal[h] - 1; if (bkey[idx] === k) return idx; h = (h + 1) & BH_MASK; }
  return -1;
}
function bhPut(k, idx) {
  let h = (Math.imul(k, 2654435761) >>> (32 - BH_BITS)) & BH_MASK;
  while (bhVal[h] !== 0) h = (h + 1) & BH_MASK;
  bhVal[h] = idx + 1;
}

export function init(tables) {
  T = tables;
  combMove = new Int32Array(N_COMB * 18);
  for (let c = 0; c < N_COMB; c++)
    for (let m = 0; m < 18; m++) combMove[c * 18 + m] = (T.sliceMove[(c * 24) * 18 + m] / 24) | 0;
}

export function growBack(R) {
  bhVal.fill(0);
  const home = keyOf(0, 0, HOME_COMB);
  bhPut(home, 0);
  bkey[0] = home; bpack[0] = 0;
  bcount = 1; blayer[0] = 0; frontier[0] = 0;
  let fcur = 1, offCur = 0;
  for (let d = 1; d <= R; d++) {
    let fnxt = 0; const offNxt = offCur + fcur;
    blayer[d] = bcount;
    for (let fi = 0; fi < fcur; fi++) {
      const idx = frontier[offCur + fi], k = bkey[idx];
      const comb = k % N_COMB, fl = ((k / N_COMB) | 0) % N_FLIP, tw = (k / KEY_TW) | 0;
      // NO move pruning here. The same-face / opposite-face pruning of a plain BFS is
      // unsound in an orbit BFS: it depends on the path history, and different members
      // of one orbit have different histories, so a move pruned from the representative
      // can be the only way to reach a neighbour orbit. (Measured: with pruning the
      // R=7 orbit count was 748,580, but the unsymmetrised R=7 state count is
      // 13,209,134, so the orbit count must be >= 13,209,134/16 = 825,571.)
      for (let m = 0; m < 18; m++) {
        const nk = keyOf(T.twistMove[tw * 18 + m], T.flipMove[fl * 18 + m], combMove[comb * 18 + m]);
        // canon returns [canonical key, sigma] with sigma(neighbour) = representative.
        const [canonKey, sig] = canon(
          (nk / KEY_TW) | 0,
          ((nk / N_COMB) | 0) % N_FLIP,
          nk % N_COMB,
        );
        if (bhFind(canonKey) !== -1) continue;
        if (bcount >= MAX_BNODES || offNxt + fnxt >= MAX_BNODES) return bcount;
        const ni = bcount++;
        bkey[ni] = canonKey; bhPut(canonKey, ni); bpack[ni] = idx | ((m + 1) << 25);
        bsym[ni] = sig;
        frontier[offNxt + fnxt++] = ni;
      }
    }
    bdepthMax = d; offCur = offNxt; fcur = fnxt;
    if (fcur === 0) break;
  }
  blayer[R + 1] = bcount;
  return bcount;
}
export function getBackCount() { return bcount; }
export function backFindKey(k) { return bhFind(k); } // index of the orbit with canonical key k, or -1
export function backPack() { return bpack; }
export function backKey() { return bkey; }
export function backDepthOf(i) {
  for (let d = 0; d <= bdepthMax; d++) if (i < blayer[d + 1]) return d;
  return bdepthMax;
}
export function backLayerCounts() {
  const out = [];
  for (let d = 0; d <= bdepthMax; d++) out.push(blayer[d + 1] - blayer[d]);
  return out;
}

// ---- front ball (raw-key BFS) + joins ----
// NOTE: the front ball is NOT deduplicated by symmetry. A front ball grown from a generic
// scramble contains at most ~1 member of each 16-element orbit (its symmetric images are
// reachable from the symmetric scramble, not from this one), so orbit dedup merges almost
// nothing (measured: 590k raw vs 552k deduped at radius 5) while costing a canonicalisation
// per neighbour. Symmetry is used only for the back ball (grown from the identity, which
// every symmetry fixes) and for the join lookup (canonical key of each front node).
const FH_BITS = 24, FH_MASK = (1 << FH_BITS) - 1;
const MAX_FRONT = 1 << 23; // 8.4M nodes (a full radius-6 front ball is ~7.4M)
const fhVal = new Int32Array(1 << FH_BITS);
const fkey = new Uint32Array(MAX_FRONT);
const fpack = new Uint32Array(MAX_FRONT);
const flayer = new Int32Array(33);
let fcount = 0;
const MAX_JOINS = 1 << 19;
const joins = new Uint32Array(MAX_JOINS * 4);
let joinCount = 0;
const scratch = new Int8Array(64);

const invMove = (m) => { const f = (m / 3) | 0, p = m % 3; return f * 3 + (p === 1 ? 1 : 2 - p); };

// The back ball stores one representative per orbit, and the parent chain of a node is
// NOT a genuine move sequence: expanding a representative by a move reaches a state in
// the neighbour orbit, not the neighbour representative itself. Each back node therefore
// also stores the symmetry tau that maps the reached state onto its representative, and
// the genuine path to a node is built recursively:
//   path(X) = tau_X(path(parent(X))) ++ [pi_{tau_X}(move_X)]
// (applying tau to a whole path conjugates every move; the root's path is empty).
// backPath reconstructs that genuine path (length <= R) into out.
const _bpTaus = new Int8Array(16), _bpMoves = new Int8Array(16), _bpPath = new Int8Array(16);
function backPath(bi, out) {
  let d = 0, i = bi;
  while (bpack[i] >>> 25) {
    _bpMoves[d] = (bpack[i] >>> 25) - 1;
    _bpTaus[d] = bsym[i];
    i = bpack[i] & 0x1FFFFFF;
    d++;
  }
  let len = 0;
  for (let j = d - 1; j >= 0; j--) {
    const tau = _bpTaus[j];
    for (let k = 0; k < len; k++) out[k] = SYM_MP[tau * 18 + out[k]];
    out[len++] = SYM_MP[tau * 18 + _bpMoves[j]];
  }
  return len;
}

// Join sequence: front path, then the inverse of the back path to the representative,
// transformed by sigma^-1 (sigma maps the front node onto the representative). The
// transformed back path is a genuine path from the identity to the front node itself
// (in the quotient space), so its inverse takes the front node into G1.
function joinSequence(fi, bi, sigma, seq) {
  let len = 0, i = fi, n = 0;
  const tmp = new Int8Array(40);
  while (fpack[i] >>> 25) { tmp[n++] = (fpack[i] >>> 25) - 1; i = fpack[i] & 0x1FFFFFF; }
  for (let a = n - 1; a >= 0; a--) seq[len++] = tmp[a];
  const blen = backPath(bi, _bpPath);
  const invSig = SYM_INV[sigma];
  for (let a = blen - 1; a >= 0; a--) seq[len++] = invMove(SYM_MP[invSig * 18 + _bpPath[a]]);
  return len;
}
function landingBound(seq, len, c6, ul, db, par, sl) {
  for (let i = 0; i < len; i++) {
    const m = seq[i];
    c6 = T.corners6Move[c6 * 18 + m];
    ul = T.edgesULMove[ul * 18 + m];
    db = T.edgesDBMove[db * 18 + m];
    par ^= T.parityFlip[m];
    sl = T.sliceMove[sl * 18 + m];
  }
  const ud = T.merge[ul * 1320 + db];
  if (ud < 0) return 99;
  const sp = sl % 24;
  const ix = (ud * 24 + sp) * 2 + par, iy = (c6 * 24 + sp) * 2 + par;
  const b = T.pruneP2Edges[ix] > T.pruneP2Corners[iy] ? T.pruneP2Edges[ix] : T.pruneP2Corners[iy];
  return b;
}
function recordJoin(fi, bi, sigma, fdepth, maxLen, c60, ul0, db0, par0, sl0) {
  const total = fdepth + backDepthOf(bi);
  if (total > maxLen) return;
  const seq = new Int8Array(40);
  const len = joinSequence(fi, bi, sigma, seq);
  const bound = landingBound(seq, len, c60, ul0, db0, par0, sl0);
  if (joinCount >= MAX_JOINS) return;
  const rec = joinCount * 4;
  joins[rec] = fi; joins[rec + 1] = bi; joins[rec + 2] = len | (bound << 8); joins[rec + 3] = sigma;
  joinCount++;
}

// Grow the front ball from (stw, sfl, scomb) to radius R (raw keys, standard BFS dedup).
// Every new front node is canonicalised once and checked against the back ball; joins are
// recorded with their phase-1 length and p2 prune bound. Returns the number of joins.
export function growFrontAndJoin(stw, sfl, scomb, R, maxLen, c60, ul0, db0, par0, sl0, maxFront = MAX_FRONT) {
  fhVal.fill(0);
  joinCount = 0;
  const sk = keyOf(stw, sfl, scomb);
  const [sck, ssig] = canon(stw, sfl, scomb);
  // fhVal maps raw key -> front index+1.
  fkey[0] = sk; fpack[0] = 0; fcount = 1; flayer[0] = 0; frontier[0] = 0;
  fhPut(sk, 0);
  {
    const bi = bhFind(sck);
    if (bi >= 0) recordJoin(0, bi, ssig, 0, maxLen, c60, ul0, db0, par0, sl0);
  }
  let fcur = 1, offCur = 0;
  for (let d = 1; d <= R; d++) {
    let fnxt = 0; const offNxt = offCur + fcur;
    flayer[d] = fcount;
    for (let fi = 0; fi < fcur; fi++) {
      const idx = frontier[offCur + fi], k = fkey[idx];
      const comb = k % N_COMB, fl = ((k / N_COMB) | 0) % N_FLIP, tw = (k / KEY_TW) | 0;
      const pm = (fpack[idx] >>> 25) - 1, pf = pm < 0 ? -1 : (pm / 3) | 0;
      for (let m = 0; m < 18; m++) {
        const f = (m / 3) | 0;
        if (f === pf) continue;
        if (pf >= 0 && f === (pf < 3 ? pf + 3 : pf - 3) && f < pf) continue;
        const ntw = T.twistMove[tw * 18 + m], nfl = T.flipMove[fl * 18 + m], ncomb = combMove[comb * 18 + m];
        const nk = keyOf(ntw, nfl, ncomb);
        if (fhFind(nk) !== -1) continue;
        if (fcount >= maxFront || offNxt + fnxt >= MAX_FRONT) return joinCount;
        const ni = fcount++;
        fkey[ni] = nk; fhPut(nk, ni);
        fpack[ni] = idx | ((m + 1) << 25);
        frontier[offNxt + fnxt++] = ni;
        const [ck, sig] = canon(ntw, nfl, ncomb);
        const bi = bhFind(ck);
        if (bi >= 0) recordJoin(ni, bi, sig, d, maxLen, c60, ul0, db0, par0, sl0);
      }
    }
    offCur = offNxt; fcur = fnxt;
    if (fcur === 0) break;
  }
  flayer[R + 1] = fcount;
  return joinCount;
}
function fhFind(k) {
  let h = (Math.imul(k, 2654435761) >>> (32 - FH_BITS)) & FH_MASK;
  while (fhVal[h] !== 0) { const idx = fhVal[h] - 1; if (fkey[idx] === k) return idx; h = (h + 1) & FH_MASK; }
  return -1;
}
function fhPut(k, idx) {
  let h = (Math.imul(k, 2654435761) >>> (32 - FH_BITS)) & FH_MASK;
  while (fhVal[h] !== 0) h = (h + 1) & FH_MASK;
  fhVal[h] = idx + 1;
}
export function frontLayerCounts() {
  const out = [];
  for (let d = 0; d < 7; d++) out.push(flayer[d + 1] - flayer[d]);
  return out;
}
export function getJoins() { return joins; }
export function getJoinCount() { return joinCount; }
export function getFrontCount() { return fcount; }
export function frontPack() { return fpack; }

// Reconstruct the full phase-1 sequence of a recorded join (exported for the driver).
export function joinSeqOf(joinIdx, out) {
  const rec = joinIdx * 4;
  return joinSequence(joins[rec], joins[rec + 1], joins[rec + 3], out);
}

// ---- phase-2 MITM evaluator (port of sandwich.c p2_*, as in the JS probe) ----
const P2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const P2B_CAP = 1 << 16, P2F_CAP = 1 << 17;
const P2H_BITS = 18, P2H_SIZE = 1 << P2H_BITS, P2H_MASK = P2H_SIZE - 1;
const p2bKey = new Float64Array(P2B_CAP);
const p2bParent = new Int32Array(P2B_CAP);
const p2bMove = new Int8Array(P2B_CAP);
let p2bCount = 0;
const p2fKey = new Float64Array(P2F_CAP);
const p2fParent = new Int32Array(P2F_CAP);
const p2fMove = new Int8Array(P2F_CAP);
const p2bhKey = new Float64Array(1 << 16);
const p2bhVal = new Int32Array(1 << 16);
const p2fhKey = new Float64Array(P2H_SIZE);
const p2fhVal = new Int32Array(P2H_SIZE);
const p2fhStamp = new Uint32Array(P2H_SIZE);
let p2Gen = 0;
const p2KeyOf = (ud, c6, sp, par) => ((ud * 20160 + c6) * 24 + sp) * 2 + par;
const p2Hash = (key, bits) => {
  const lo = key >>> 0, hi = Math.floor(key / 4294967296);
  let h = Math.imul(lo, 0x9E3779B1) ^ Math.imul(hi, 0x85EBCA6B);
  h ^= h >>> 16;
  return (h >>> (32 - bits)) & ((1 << bits) - 1);
};
function p2bhFind(key) {
  let h = p2Hash(key, 16);
  while (p2bhVal[h] !== -1) { if (p2bhKey[h] === key) return p2bhVal[h]; h = (h + 1) & 0xFFFF; }
  return -1;
}
function p2bhPut(key, idx) {
  let h = p2Hash(key, 16);
  while (p2bhVal[h] !== -1) h = (h + 1) & 0xFFFF;
  p2bhKey[h] = key; p2bhVal[h] = idx;
}
function p2fhFind(key, gen) {
  let h = p2Hash(key, P2H_BITS);
  while (p2fhStamp[h] === gen) { if (p2fhKey[h] === key) return p2fhVal[h]; h = (h + 1) & P2H_MASK; }
  return -1;
}
function p2fhPut(key, idx, gen) {
  let h = p2Hash(key, P2H_BITS);
  while (p2fhStamp[h] === gen) h = (h + 1) & P2H_MASK;
  p2fhStamp[h] = gen; p2fhKey[h] = key; p2fhVal[h] = idx;
}
function p2Grow(seed, R, keys, parents, moves, cap, isBack, gen) {
  let count = 1;
  keys[0] = seed; parents[0] = -1; moves[0] = -1;
  if (isBack) p2bhPut(seed, 0); else p2fhPut(seed, 0, gen);
  let layerStart = 0, layerEnd = 1;
  for (let d = 1; d <= R; d++) {
    let nextEnd = layerEnd;
    for (let i = layerStart; i < layerEnd; i++) {
      const k = keys[i];
      const par = k & 1;
      const sp = Math.floor(k / 2) % 24;
      const rest = Math.floor(k / 48);
      const c6 = rest % 20160;
      const ud = (rest / 20160) | 0;
      for (let j = 0; j < 10; j++) {
        const m = P2_MOVES[j];
        const nk = p2KeyOf(T.edgesUDMove[ud * 18 + m], T.corners6Move[c6 * 18 + m], T.slicePermMove[sp * 18 + m], par ^ T.parityFlip[m]);
        const seen = isBack ? (p2bhFind(nk) !== -1) : (p2fhFind(nk, gen) !== -1);
        if (seen) continue;
        if (count >= cap) return count;
        const ni = count++;
        keys[ni] = nk; parents[ni] = i; moves[ni] = m;
        if (isBack) p2bhPut(nk, ni); else p2fhPut(nk, ni, gen);
        nextEnd = count;
      }
    }
    layerStart = layerEnd; layerEnd = nextEnd;
  }
  return count;
}
export function p2BuildBack(homeUd, homeC6) {
  p2bhVal.fill(-1);
  p2bCount = p2Grow(p2KeyOf(homeUd, homeC6, 0, 0), 5, p2bKey, p2bParent, p2bMove, P2B_CAP, 1, 0);
  return p2bCount;
}
function p2Depth(parents, i) { let d = 0; while (parents[i] >= 0) { d++; i = parents[i]; } return d; }
export function p2Eval(ud, c6, sp, par) {
  const gen = ++p2Gen;
  const n = p2Grow(p2KeyOf(ud, c6, sp, par), 5, p2fKey, p2fParent, p2fMove, P2F_CAP, 0, gen);
  let best = -1, bestF = -1, bestB = -1;
  for (let i = 0; i < n; i++) {
    const bi = p2bhFind(p2fKey[i]);
    if (bi < 0) continue;
    const total = p2Depth(p2fParent, i) + p2Depth(p2bParent, bi);
    if (best < 0 || total < best) { best = total; bestF = i; bestB = bi; }
  }
  if (best < 0) return -1;
  let len = 0;
  const tmp = new Int8Array(16);
  let tn = 0;
  for (let x = bestF; p2fParent[x] >= 0; x = p2fParent[x]) tmp[tn++] = p2fMove[x];
  for (let a = tn - 1; a >= 0; a--) scratch[len++] = tmp[a];
  tn = 0;
  for (let x = bestB; p2bParent[x] >= 0; x = p2bParent[x]) tmp[tn++] = p2bMove[x];
  for (let a = 0; a < tn; a++) scratch[len++] = invMove(tmp[a]);
  return best;
}
export function p2Scratch() { return scratch; }
