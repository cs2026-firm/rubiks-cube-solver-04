// Cubie model of the 3x3x3 cube, written for this solver.
//
// A cube state is four arrays: cp/co hold the eight corners (which corner cubie sits in each
// corner slot, and how far it is twisted), ep/eo the twelve edges the same way. Corner slots
// are numbered URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edge slots UR, UF, UL, UB, DR, DF, DL,
// DB, FR, FL, BL, BR. A face turn is itself a cube state (the BASIC table below): multiplying
// a state by a turn composes them, slot by slot — the cubie a turn brings into a slot, plus
// the orientation that turn adds there.
//
// Facelet strings follow the usual convention: faces in the order U, R, F, D, L, B, nine
// letters each read as the face is seen from outside, and a letter names the face whose centre
// the sticker belongs to. Moves are numbered face * 3 + power (0 quarter, 1 half, 2 three-
// quarter), so U = 0, U2 = 1, U' = 2, R = 3, and so on.

export const FACES = 'URFDLB';

// Corner and edge slot ids.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six clockwise face turns. cpFrom[s] is the slot whose cubie lands in slot s; coAdd[s]
// the twist the turn adds at slot s; likewise epFrom/eoAdd for the edges. These are the cube's
// geometry: a U turn cycles the top layer without twisting or flipping anything, R twists the
// four corners it moves, F and B also flip the four edges they move, and so on.
const TURNS = [
  { // U
    cpFrom: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], coAdd: [0, 0, 0, 0, 0, 0, 0, 0],
    epFrom: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eoAdd: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // R
    cpFrom: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], coAdd: [2, 0, 0, 1, 1, 0, 0, 2],
    epFrom: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eoAdd: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // F
    cpFrom: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], coAdd: [1, 2, 0, 0, 2, 1, 0, 0],
    epFrom: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eoAdd: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  { // D
    cpFrom: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], coAdd: [0, 0, 0, 0, 0, 0, 0, 0],
    epFrom: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eoAdd: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // L
    cpFrom: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], coAdd: [0, 1, 2, 0, 0, 2, 1, 0],
    epFrom: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eoAdd: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // B
    cpFrom: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], coAdd: [0, 0, 1, 2, 0, 0, 2, 1],
    epFrom: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eoAdd: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

/** The six face turns as cube states (see the Cube class), frozen. */
export const BASIC = Object.freeze(TURNS.map((t) => Object.freeze({
  cp: t.cpFrom, co: t.coAdd, ep: t.epFrom, eo: t.eoAdd,
})));

// Where each corner slot's stickers sit in the facelet string (the slot's U/D sticker first),
// and likewise for the edges (the U/D or F/B sticker first). Face blocks start at 9 * face.
const CORNER_STICKERS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_STICKERS = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_HOME = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_HOME = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export class Cube {
  constructor(from) {
    if (from) {
      this.cp = from.cp.slice(); this.co = from.co.slice();
      this.ep = from.ep.slice(); this.eo = from.eo.slice();
    } else {
      this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
      this.co = [0, 0, 0, 0, 0, 0, 0, 0];
      this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    }
  }

  clone() { return new Cube(this); }

  /** Compose: this state followed by m, corners only. */
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let s = 0; s < 8; s++) {
      const src = m.cp[s];
      cp[s] = this.cp[src];
      co[s] = (this.co[src] + m.co[s]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }

  /** Compose: this state followed by m, edges only. */
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let s = 0; s < 12; s++) {
      const src = m.ep[s];
      ep[s] = this.ep[src];
      eo[s] = (this.eo[src] + m.eo[s]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }

  /** Apply move number m (face * 3 + power) to this state. */
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) {
      this.cornerMultiply(face);
      this.edgeMultiply(face);
    }
    return this;
  }

  /** Apply a list of move numbers. */
  apply(moves) {
    for (const m of moves) this.turn(m);
    return this;
  }

  isSolved() {
    for (let s = 0; s < 8; s++) if (this.cp[s] !== s || this.co[s] !== 0) return false;
    for (let s = 0; s < 12; s++) if (this.ep[s] !== s || this.eo[s] !== 0) return false;
    return true;
  }

  /** Render the facelet string. */
  toFacelets() {
    const out = new Array(54);
    for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
    for (let s = 0; s < 8; s++) {
      const home = CORNER_HOME[this.cp[s]];
      for (let n = 0; n < 3; n++) out[CORNER_STICKERS[s][(n + this.co[s]) % 3]] = home[n];
    }
    for (let s = 0; s < 12; s++) {
      const home = EDGE_HOME[this.ep[s]];
      for (let n = 0; n < 2; n++) out[EDGE_STICKERS[s][(n + this.eo[s]) % 2]] = home[n];
    }
    return out.join('');
  }

  /** Parse a facelet string into a state, or null when the string names no reachable cube. */
  static fromFacelets(str) {
    if (typeof str !== 'string' || str.length !== 54) return null;
    for (let i = 0; i < 54; i++) if (!FACES.includes(str[i])) return null;
    for (let f = 0; f < 6; f++) if (str[9 * f + 4] !== FACES[f]) return null;
    const cube = new Cube();
    const usedC = new Set(), usedE = new Set();
    for (let s = 0; s < 8; s++) {
      // Orientation: how far the slot's U/D sticker is from the cubie's own U/D colour.
      let ori = 0;
      while (ori < 3 && str[CORNER_STICKERS[s][ori]] !== 'U' && str[CORNER_STICKERS[s][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const want = str[CORNER_STICKERS[s][ori]] + str[CORNER_STICKERS[s][(ori + 1) % 3]] + str[CORNER_STICKERS[s][(ori + 2) % 3]];
      const id = CORNER_HOME.indexOf(want);
      if (id < 0 || usedC.has(id)) return null;
      usedC.add(id);
      cube.cp[s] = id; cube.co[s] = ori;
    }
    for (let s = 0; s < 12; s++) {
      const a = str[EDGE_STICKERS[s][0]], b = str[EDGE_STICKERS[s][1]];
      let id = EDGE_HOME.indexOf(a + b), ori = 0;
      if (id < 0) { id = EDGE_HOME.indexOf(b + a); ori = 1; }
      if (id < 0 || usedE.has(id)) return null;
      usedE.add(id);
      cube.ep[s] = id; cube.eo[s] = ori;
    }
    return cube.toFacelets() === str ? cube : null;
  }
}

/** Move number to its name: 0 -> "U", 1 -> "U2", 2 -> "U'", 3 -> "R", ... */
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** Parse a whitespace-separated move string into move numbers, or null on a bad token. */
export function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const hit = /^([URFDLB])([2']?)$/.exec(tok);
    if (hit === null) return null;
    out.push(FACES.indexOf(hit[1]) * 3 + (hit[2] === '2' ? 1 : hit[2] === "'" ? 2 : 0));
  }
  return out;
}
