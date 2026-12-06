// A two-phase Rubik's Cube solver (Kociemba's algorithm), written for the
// make.fun rubiks-cube-solver-01-run-20261206 bounty.
//
// Design notes:
//  - Cubie model and facelet layout follow the task's published definition
//    (faces U, R, F, D, L, B; corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB;
//    edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR).
//  - Phase 1 brings the cube into the subgroup G1 = <U, D, R2, F2, L2, B2>
//    (all orientations solved, the four middle-slice edges in the slice);
//    phase 2 solves inside G1. Both phases are IDA* searches driven by
//    pattern-database pruning tables built at start-up by breadth-first
//    search over the coordinate spaces.
//  - The solver attacks every cube from six views: the cube and its inverse,
//    each under three choices of the vertical axis (whole-cube rotations
//    applied to the facelet string). The shortest solution found wins.
//  - All search is cut off by node budgets, never by the clock, and every
//    table is built deterministically, so two executions write the same
//    bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------------------
// The cube: facelets, cubies, moves.
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
// Facelet index of (face, n), n counted 1..9 row by row as the face is seen
// from outside, U up (for U: F at the bottom of the picture; for D: F at the
// top).
const fIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie permutations and orientation
// changes (the task's move definition): BASIC[face] applied to a state s is
// s' with cp'[i] = s.cp[BASIC.cp[i]], co'[i] = (s.co[BASIC.cp[i]] + BASIC.co[i]) % 3,
// and likewise for edges with eo mod 2.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// All 18 moves (face * 3 + power; power 0 = quarter, 1 = half, 2 = counter-
// quarter) as cubie tables, composed from the quarter turns above. The
// composition convention matches the state transition in applyMoveToState:
// applying move M to state s gives cp'[i] = s.cp[M.cp[i]] and
// co'[i] = (s.co[M.cp[i]] + M.co[i]) % 3 (edges likewise, eo mod 2).
const MOVE_CP = [], MOVE_CO = [], MOVE_EP = [], MOVE_EO = [];
function composeCubie(a, b) {
  // The cubie transform "apply a, then b".
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const j = a.cp[i]; cp[i] = b.cp[j]; co[i] = (b.co[j] + a.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const j = a.ep[i]; ep[i] = b.ep[j]; eo[i] = (b.eo[j] + a.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
{
  const ID = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let face = 0; face < 6; face++) {
    let cur = ID;
    for (let power = 0; power < 3; power++) {
      cur = composeCubie(cur, BASIC[face]);
      MOVE_CP.push(cur.cp); MOVE_CO.push(cur.co); MOVE_EP.push(cur.ep); MOVE_EO.push(cur.eo);
    }
  }
}
// Two scratch cubie buffers, ping-ponged by applyMoveToState so advancing a
// state allocates nothing.
const SCRATCH = [
  { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) },
  { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) },
];
function applyMoveToState(st, m) {
  const mcp = MOVE_CP[m], mco = MOVE_CO[m], mep = MOVE_EP[m], meo = MOVE_EO[m];
  const cp = st.cp, co = st.co, ep = st.ep, eo = st.eo;
  const out = st.cp === SCRATCH[0].cp ? SCRATCH[1] : SCRATCH[0];
  const ncp = out.cp, nco = out.co, nep = out.ep, neo = out.eo;
  for (let i = 0; i < 8; i++) { const j = mcp[i]; ncp[i] = cp[j]; nco[i] = (co[j] + mco[i]) % 3; }
  for (let i = 0; i < 12; i++) { const j = mep[i]; nep[i] = ep[j]; neo[i] = (eo[j] + meo[i]) % 2; }
  st.cp = ncp; st.co = nco; st.ep = nep; st.eo = neo;
  return st;
}

function parseFacelets(s) {
  // The cube a 54-letter facelet string names, as {cp, co, ep, eo}, or null.
  if (typeof s !== 'string' || s.length !== 54) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const want = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(want);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b), o = 0;
    if (j < 0) { j = EDGE_COLOR.indexOf(b + a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function invertState(st) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[st.cp[i]] = i; co[st.cp[i]] = (3 - st.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[st.ep[i]] = i; eo[st.ep[i]] = st.eo[i]; }
  return { cp, co, ep, eo };
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invertMove = (m) => ((m / 3) | 0) * 3 + [2, 1, 0][m % 3];

// ---------------------------------------------------------------------------
// Coordinates. Phase 1 uses twist (corner orientation, 0..2186), flip (edge
// orientation, 0..2047) and slice (which positions the four slice edges
// occupy, 0..494). Phase 2 uses corner permutation (0..40319), the
// permutation of the eight U/D edges (0..40319) and the permutation of the
// four slice edges inside the slice (0..23).
// ---------------------------------------------------------------------------

const CNK = [];
for (let n = 0; n <= 12; n++) { CNK.push([]); for (let k = 0; k <= 12; k++) CNK[n].push(k === 0 ? 1 : n === 0 ? 0 : 0); }
for (let n = 1; n <= 12; n++) for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];

function encodeTwist(co) { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + co[i]; return v; }
function decodeTwist(v) {
  const co = new Array(8); let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function encodeFlip(eo) { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + eo[i]; return v; }
function decodeFlip(v) {
  const eo = new Array(12); let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; sum += eo[i]; v = (v / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
function encodeSlice(ep) {
  let v = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; v += CNK[i][k]; }
  return v;
}
function decodeSlice(v) {
  // Returns an edge permutation whose slice edges sit at the positions the
  // coordinate names (slice edges in order, the rest in order).
  const pos = [];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CNK[p + 1][k] <= v) p++;
    pos.push(p); v -= CNK[p][k];
  }
  pos.reverse();
  const ep = new Array(12); let s = 8, u = 0;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? s++ : u++;
  return ep;
}
function encodePerm8(p) {
  // Lehmer code of a permutation of 0..7 held in the first 8 slots.
  let v = 0;
  for (let i = 0; i < 7; i++) { let c = 0; for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) c++; v = v * (8 - i) + c; }
  return v;
}
function lehmerDecode(v, n) {
  const d = new Array(n);
  for (let i = n - 1; i >= 0; i--) { d[i] = v % (n - i); v = ((v - d[i]) / (n - i)) | 0; }
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { p[i] = avail[d[i]]; avail.splice(d[i], 1); }
  return p;
}
function encodeSlicePerm(ep) {
  const q = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
  let v = 0;
  for (let i = 0; i < 3; i++) { let c = 0; for (let j = i + 1; j < 4; j++) if (q[j] < q[i]) c++; v = v * (4 - i) + c; }
  return v;
}

const SLICE_HOME = encodeSlice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

// Move tables over coordinates, built by decoding each coordinate to a
// representative cubie state, applying the move, and re-encoding.
function buildMoveTable(size, decode, encode, apply) {
  const table = new Uint16Array(size * 18);
  for (let c = 0; c < size; c++) {
    const st = decode(c);
    for (let m = 0; m < 18; m++) table[c * 18 + m] = encode(apply(st, m));
  }
  return table;
}
const ID_CP = [0, 1, 2, 3, 4, 5, 6, 7], ID_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const twistMove = buildMoveTable(2187,
  (v) => ({ cp: ID_CP, co: decodeTwist(v), ep: ID_EP, eo: new Array(12).fill(0) }),
  (st) => encodeTwist(st.co),
  (st, m) => applyMoveToState({ cp: st.cp.slice(), co: st.co.slice(), ep: st.ep, eo: st.eo }, m));
const flipMove = buildMoveTable(2048,
  (v) => ({ cp: ID_CP, co: new Array(8).fill(0), ep: ID_EP, eo: decodeFlip(v) }),
  (st) => encodeFlip(st.eo),
  (st, m) => applyMoveToState({ cp: st.cp, co: st.co, ep: st.ep.slice(), eo: st.eo.slice() }, m));
const sliceMove = buildMoveTable(495,
  (v) => ({ cp: ID_CP, co: new Array(8).fill(0), ep: decodeSlice(v), eo: new Array(12).fill(0) }),
  (st) => encodeSlice(st.ep),
  (st, m) => applyMoveToState({ cp: st.cp, co: st.co, ep: st.ep.slice(), eo: st.eo.slice() }, m));
const cornPermMove = buildMoveTable(40320,
  (v) => ({ cp: lehmerDecode(v, 8), co: new Array(8).fill(0), ep: ID_EP, eo: new Array(12).fill(0) }),
  (st) => encodePerm8(st.cp),
  (st, m) => applyMoveToState({ cp: st.cp.slice(), co: st.co, ep: st.ep, eo: st.eo }, m));
const edgePermMove = buildMoveTable(40320,
  (v) => ({ cp: ID_CP, co: new Array(8).fill(0), ep: [...lehmerDecode(v, 8), 8, 9, 10, 11], eo: new Array(12).fill(0) }),
  (st) => encodePerm8(st.ep),
  (st, m) => applyMoveToState({ cp: st.cp, co: st.co, ep: st.ep.slice(), eo: st.eo }, m));
const slicePermMove = buildMoveTable(24,
  (v) => ({ cp: ID_CP, co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, ...lehmerDecode(v, 4).map((x) => x + 8)], eo: new Array(12).fill(0) }),
  (st) => encodeSlicePerm(st.ep),
  (st, m) => applyMoveToState({ cp: st.cp, co: st.co, ep: st.ep.slice(), eo: st.eo }, m));

// Pruning tables: exact BFS distances over pairs of coordinates.
// dist[(a, b)] for phase 1 pairs (twist|flip, slice); for phase 2 the ten
// G1 moves only, pairs (corner perm | U/D edge perm, slice perm).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
function buildPrune(sizeA, sizeB, tableA, tableB, moves, startA, startB) {
  const dist = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = startA * sizeB + startB;
  dist[start] = 0; queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const d = dist[cur] + 1;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const na = tableA[a * 18 + m], nb = tableB[b * 18 + m];
      const nidx = na * sizeB + nb;
      if (dist[nidx] === 255) { dist[nidx] = d; queue[tail++] = nidx; }
    }
  }
  return dist;
}
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const pruneTwistSlice = buildPrune(2187, 495, twistMove, sliceMove, ALL_MOVES, 0, SLICE_HOME);
const pruneFlipSlice = buildPrune(2048, 495, flipMove, sliceMove, ALL_MOVES, 0, SLICE_HOME);
const pruneTwistFlip = buildPrune(2187, 2048, twistMove, flipMove, ALL_MOVES, 0, 0);
const pruneCornSlice = buildPrune(40320, 24, cornPermMove, slicePermMove, P2_MOVES, 0, 0);
const pruneEdgeSlice = buildPrune(40320, 24, edgePermMove, slicePermMove, P2_MOVES, 0, 0);

// ---------------------------------------------------------------------------
// Whole-cube rotations, used to attack the cube with a different axis as the
// phase-1 (U/D) axis. Each facelet gets 3D coordinates from the net layout
// (x: L->R, y: D->U, z: B->F) plus its outward normal; a rotation permutes
// facelets by rotating both. After permuting, sticker colours are relabelled
// by the rotated centres, so the result parses as an ordinary cube whose
// face letters name positions in the rotated frame; a solution's moves map
// back by reading, for each rotated face, the colour its centre shows.
// ---------------------------------------------------------------------------

const FACELET_KEY = new Map();
{
  const defs = [
    (r, c) => [[c - 1, 1, r - 1], [0, 1, 0]],   // U
    (r, c) => [[1, 1 - r, 1 - c], [1, 0, 0]],   // R
    (r, c) => [[c - 1, 1 - r, 1], [0, 0, 1]],   // F
    (r, c) => [[c - 1, -1, 1 - r], [0, -1, 0]], // D
    (r, c) => [[-1, 1 - r, c - 1], [-1, 0, 0]], // L
    (r, c) => [[1 - c, 1 - r, -1], [0, 0, -1]], // B
  ];
  for (let face = 0; face < 6; face++) for (let n = 0; n < 9; n++) {
    const [p, nr] = defs[face]((n / 3) | 0, n % 3);
    FACELET_KEY.set([...p, ...nr].join(','), face * 9 + n);
  }
}
// Coordinate tables: FACELET_POS[i] / FACELET_NRM[i] give facelet i's 3D
// position and outward normal.
const FACELET_POS = [], FACELET_NRM = [];
{
  const defs = [
    (r, c) => [[c - 1, 1, r - 1], [0, 1, 0]],
    (r, c) => [[1, 1 - r, 1 - c], [1, 0, 0]],
    (r, c) => [[c - 1, 1 - r, 1], [0, 0, 1]],
    (r, c) => [[c - 1, -1, 1 - r], [0, -1, 0]],
    (r, c) => [[-1, 1 - r, c - 1], [-1, 0, 0]],
    (r, c) => [[1 - c, 1 - r, -1], [0, 0, -1]],
  ];
  for (let face = 0; face < 6; face++) for (let n = 0; n < 9; n++) {
    const [p, nr] = defs[face]((n / 3) | 0, n % 3);
    FACELET_POS.push(p); FACELET_NRM.push(nr);
  }
}
function rotatedFrame(s, rot) {
  // Returns { str, faceMap }: str is the rotated, relabelled facelet string;
  // faceMap[rotated face index] = original face index for solution moves.
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const p = rot(FACELET_POS[i]), nr = rot(FACELET_NRM[i]);
    const j = FACELET_KEY.get([...p, ...nr].join(','));
    out[j] = s[i];
  }
  const relabel = {}, faceMap = new Array(6);
  for (let face = 0; face < 6; face++) {
    const centreColour = out[face * 9 + 4];
    relabel[centreColour] = FACES[face];
    faceMap[face] = FACES.indexOf(centreColour);
  }
  let str = '';
  for (let i = 0; i < 54; i++) str += relabel[out[i]];
  return { str, faceMap };
}
const ROTATIONS = [
  (v) => v,                              // U/D axis as drawn
  ([x, y, z]) => [x, -z, y],             // tip forward: F/B axis vertical
  ([x, y, z]) => [-y, x, z],             // tip sideways: L/R axis vertical
];

// ---------------------------------------------------------------------------
// The search. One shared node counter budgets all work; nothing reads the
// clock, so runs are byte-for-byte reproducible.
// ---------------------------------------------------------------------------

const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face
let nodeBudget = 0;
let nodeStop = 0; // per-view cutoff: the smaller of the cube budget and the view's quota
let nodesUsed = 0;

function solveFrame(start, limit) {
  // Enumerate phase-1 sequences by increasing length d1; complete each G1
  // landing with a phase-2 IDA* bounded by the current best total length.
  // Returns the shortest solution found with length < limit, or null.
  const tw0 = encodeTwist(start.co), fl0 = encodeFlip(start.eo), sl0 = encodeSlice(start.ep);
  const lb1 = Math.max(pruneTwistSlice[tw0 * 495 + sl0], pruneFlipSlice[fl0 * 495 + sl0], pruneTwistFlip[tw0 * 2048 + fl0]);
  const moves1 = [];
  let best = null;
  let bestLen = limit;

  function phase2(stateAfter1, budget, prevFace) {
    const cp0 = encodePerm8(stateAfter1.cp), ep0 = encodePerm8(stateAfter1.ep), sp0 = encodeSlicePerm(stateAfter1.ep);
    const est0 = Math.max(pruneCornSlice[cp0 * 24 + sp0], pruneEdgeSlice[ep0 * 24 + sp0]);
    const moves2 = [];
    function dfs2(corn, edge, slice, depth, target, prev) {
      if (nodesUsed++ > nodeStop) return false;
      if (depth === target) return corn === 0 && edge === 0 && slice === 0;
      const rem = target - depth;
      if (pruneCornSlice[corn * 24 + slice] > rem || pruneEdgeSlice[edge * 24 + slice] > rem) return false;
      for (let i = 0; i < 10; i++) {
        const m = P2_MOVES[i], f = (m / 3) | 0;
        if (f === prev || (prev >= 0 && f === OPP[prev] && f < prev)) continue;
        moves2.push(m);
        if (dfs2(cornPermMove[corn * 18 + m], edgePermMove[edge * 18 + m], slicePermMove[slice * 18 + m], depth + 1, target, f)) return true;
        moves2.pop();
      }
      return false;
    }
    for (let target = est0; target <= budget; target++) {
      if (dfs2(cp0, ep0, sp0, 0, target, prevFace)) return moves2.slice();
      if (nodesUsed > nodeStop) return null;
    }
    return null;
  }

  function tryComplete(prevFace, extraMove) {
    // Rebuild the cubie state after moves1 (+ extraMove when the phase-1
    // landing is one G1 move short of G1) and try to finish in phase 2.
    const st = { cp: start.cp.slice(), co: start.co.slice(), ep: start.ep.slice(), eo: start.eo.slice() };
    for (const m of moves1) applyMoveToState(st, m);
    let used = moves1.length;
    if (extraMove >= 0) { applyMoveToState(st, extraMove); used++; }
    const tail = phase2(st, bestLen - used - 1, prevFace);
    if (tail !== null) {
      best = extraMove >= 0 ? [...moves1, extraMove, ...tail] : [...moves1, ...tail];
      bestLen = best.length;
    }
  }

  function dfs1(tw, fl, sl, depth, d1, prev) {
    if (nodesUsed++ > nodeStop) return;
    if (depth === d1) {
      if (tw === 0 && fl === 0 && sl === SLICE_HOME) { tryComplete(prev, -1); return; }
      // Relaxed landing: one G1 move away from G1. That move doubles as the
      // first phase-2 move, which is where two-phase solutions usually win
      // a move. Same-face continuations are skipped: merged into one move,
      // they are the strict landing of a different split.
      for (let i = 0; i < 10; i++) {
        const m = P2_MOVES[i], f = (m / 3) | 0;
        if (f === prev) continue;
        if (twistMove[tw * 18 + m] === 0 && flipMove[fl * 18 + m] === 0 && sliceMove[sl * 18 + m] === SLICE_HOME) {
          tryComplete(f, m);
        }
      }
      return;
    }
    const rem = d1 - depth;
    if (pruneTwistSlice[tw * 495 + sl] > rem || pruneFlipSlice[fl * 495 + sl] > rem || pruneTwistFlip[tw * 2048 + fl] > rem) return;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (f === prev || (prev >= 0 && f === OPP[prev] && f < prev)) continue;
      moves1.push(m);
      dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, d1, f);
      moves1.pop();
      if (nodesUsed > nodeStop) return;
    }
  }

  for (let d1 = lb1; d1 <= 14 && d1 + 1 < bestLen; d1++) {
    dfs1(tw0, fl0, sl0, 0, d1, -1);
    if (nodesUsed > nodeStop) break;
  }
  return best;
}

function solveCube(facelets, budget) {
  nodeBudget = budget;
  nodesUsed = 0;
  let best = null;
  const frames = [];
  for (const rot of ROTATIONS) frames.push(rotatedFrame(facelets, rot));
  const QUOTAS = [0.26, 0.20, 0.16, 0.14, 0.12, 0.12];
  let quota = 0, view = 0;
  for (const frame of frames) {
    for (const inverted of [false, true]) {
      if (nodesUsed > nodeBudget) return best;
      quota += QUOTAS[view++] * nodeBudget;
      nodeStop = Math.min(nodeBudget, Math.floor(quota));
      const parsed = parseFacelets(frame.str);
      if (parsed === null) continue;
      const start = inverted ? invertState(parsed) : parsed;
      const limit = best ? best.length : 27;
      const sol = solveFrame(start, limit);
      if (sol !== null) {
        let mapped = sol.map((m) => frame.faceMap[(m / 3) | 0] * 3 + (m % 3));
        if (inverted) mapped = mapped.reverse().map(invertMove);
        if (!best || mapped.length < best.length) best = mapped;
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main: answer every instance in the input directory.
// ---------------------------------------------------------------------------

const PER_CUBE_NODES = 26_000_000;
for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const sol = solveCube(facelets, PER_CUBE_NODES);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), (sol ?? []).map(moveName).join(' ') + '\n');
}
