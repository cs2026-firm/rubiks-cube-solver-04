// Views of a cube for the two-phase search: whole-cube rotations (which move the solver's phase-2 axis
// to another physical axis of the cube) and the inverse cube. A rotation conjugates the cube: rotate its
// facelets in 3D and rename the colours so the centres sit still. The move correspondence between frames
// is not derived by hand — it is measured on one fixed cube at startup, so a wrong rotation would show
// up as an unsolved cube in testing, never as a wrong answer the checker accepts.
import { Cube, FACES } from './cube.mjs';

const NORMAL = { U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0] };
function faceletPos(face, r, c) {
  switch (face) {
    case 'U': return [c - 1, 1, r - 1];
    case 'D': return [c - 1, -1, 1 - r];
    case 'F': return [c - 1, 1 - r, 1];
    case 'B': return [1 - c, 1 - r, -1];
    case 'R': return [1, 1 - r, 1 - c];
    default: return [-1, 1 - r, c - 1]; // L
  }
}
const GEO = [];
const GEO_AT = new Map();
for (let fi = 0; fi < 6; fi++) {
  const face = FACES[fi];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const g = { p: faceletPos(face, r, c), n: NORMAL[face] };
    GEO.push(g);
    GEO_AT.set(g.p.join() + '|' + g.n.join(), GEO.length - 1);
  }
}
export const ROT_ID = (v) => v.slice();
export const ROT_X = ([x, y, z]) => [x, -z, y]; // about the R-L axis: solver's UD axis becomes the cube's FB axis
export const ROT_Z = ([x, y, z]) => [-y, x, z]; // about the F-B axis: solver's UD axis becomes the cube's RL axis

/** The facelet string of the cube conjugated by rotation M, centres renamed back to place. */
export function viewString(s, M) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const g = GEO[i];
    out[GEO_AT.get(M(g.p).join() + '|' + M(g.n).join())] = s[i];
  }
  const rename = {};
  for (const f of FACES) {
    const n = M(NORMAL[f]);
    for (const g of FACES) if (NORMAL[g][0] === n[0] && NORMAL[g][1] === n[1] && NORMAL[g][2] === n[2]) rename[f] = g;
  }
  return out.map((ch) => rename[ch]).join('');
}

/** back[m'] = the original-frame move that a rotated-frame move m' corresponds to (measured, not derived). */
export function moveMap(M) {
  const t = new Cube().apply([0, 5, 10, 15, 3, 8, 13, 17, 1, 6, 11, 16]);
  const tv = Cube.fromFacelets(viewString(t.toFacelets(), M));
  const phi = new Array(18);
  for (let m = 0; m < 18; m++) {
    const target = viewString(t.clone().turn(m).toFacelets(), M);
    for (let m2 = 0; m2 < 18; m2++) {
      if (tv.clone().turn(m2).toFacelets() === target) { phi[m] = m2; break; }
    }
  }
  const back = new Array(18);
  for (let m = 0; m < 18; m++) back[phi[m]] = m;
  return back;
}

/** The inverse cube: composing a cube with its inverse, either way round, gives the solved cube. */
export function invertCube(c) {
  const inv = new Cube();
  for (let to = 0; to < 8; to++) {
    const from = c.cp.indexOf(to);
    inv.cp[to] = from;
    inv.co[to] = (3 - c.co[from]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = c.ep.indexOf(to);
    inv.ep[to] = from;
    inv.eo[to] = c.eo[from]; // -x = x (mod 2)
  }
  return inv;
}
const INV_POWER = [2, 1, 0];
/** The move sequence that undoes `moves`: reverse order, each turn inverted. */
export const invertSeq = (moves) => moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + INV_POWER[m % 3]);
