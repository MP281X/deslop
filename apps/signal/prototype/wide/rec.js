// The builder's hands, K. A region says once what stands where; everything else is made from that: what is solid, the far shadow, the near, middle and far shapes, square by square
import { V3, r, seed, state } from './kit.js'
import { Block, poly, mask } from './block.js'
import { Things } from './things.js'
import { numberOf, groupOf } from './regions.js'
import { Row } from './tape.js'
export const NEAR = 50, FAR = 400, HALF = 800, KINDS = ['wall', 'plain', 'glow', 'metal', 'tile', 'cloth', 'post', 'mural', 'bark', 'dark', 'pave']
const burn = (n) => { let a = state(); for (let i = 0; i < n; i++) a = (a * 48271) % 2147483647; state(a) }, NONE = {}
const big = (x, y, z) => { const a = Math.max(x, y, z), c = Math.min(x, y, z); return Math.sqrt(a * (x + y + z - a - c)) }
class Rec {
  constructor(K, kind) { this.K = K; this.kind = kind; const me = this; this.l = { get length() { return 0 }, push(v) { me.put('line', state(), [v], (v[0] + v[3]) / 2, (v[2] + v[5]) / 2, Math.hypot(v[3] - v[0], v[4] - v[1], v[5] - v[2]) * 0.5) } } }
  put(f, st, a, x, z, v) { const K = this.K; K.said(f, this.kind, st, a, x + K.ox, z + K.oz, v) }
  box(x, y, z, w, h, d, o = NONE) { this.put('box', state(), [x, y, z, w, h, d, o], x, z, big(w, h, d)); burn((o.uv ? 1 : 2) + (o.bare ? 0 : o.thin ? 4 : 12) + 16); const K = this.K; if (!o.air) K.onBox(x + K.ox, y + K.oy, z + K.oz, w, h, d, o); return this }
  tube(P, R, o = NONE) { const m = P.length, Q = typeof R === 'function' ? P.map((_, i) => R(i / (m - 1))) : P.map(() => R), M = Math.max(...Q); let l = 0, x = 0, z = 0; P.forEach((p, i) => { x += p[0] / m; z += p[2] / m; if (i) l += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1], p[2] - P[i - 1][2]) }); this.put('tube', state(), [P, Q, o], x, z, Math.sqrt(l * M * 2)); const K = this.K; if (!o.air && M >= 0.06) K.onTube(P.map((p) => [p[0] + K.ox, p[1] + K.oy, p[2] + K.oz]), Q); return this }
  ball(x, y, z, R, o = NONE) { this.put('ball', state(), [x, y, z, R, o], x, z, R * 2); const K = this.K, q = (o.sq ?? 1) * R; if (!o.air && R > 0.17) K.onTube([[x + K.ox, y + K.oy - Math.max(0.01, q - R * 0.6), z + K.oz], [x + K.ox, y + K.oy + Math.max(0.01, q - R * 0.6), z + K.oz]], [R * 0.8, R * 0.8]); return this }
  tri(A, B, D, N, uv, t, e = 0, s = 0.4) { const U = [A, B, D].map(uv), g = (k) => Math.max(A[k], B[k], D[k]) - Math.min(A[k], B[k], D[k]); this.put('tri', 0, [A, B, D, N, U, t, e, s], (A[0] + B[0] + D[0]) / 3, (A[2] + B[2] + D[2]) / 3, big(g(0), g(1), g(2)) * 1.6) }
  poly(v, faces, tint, pen, flat) { const g = (k) => { let a = 1e9, b = -1e9; for (const p of v) { a = Math.min(a, p[k]); b = Math.max(b, p[k]) } return [b - a, (a + b) / 2] }, [X, x] = g(0), [Y] = g(1), [Z, z] = g(2), st = state(); this.put('poly', st, [v, faces, tint, pen, flat], x, z, big(X, Y, Z)); const B = new Block(); poly(B, v, faces, tint, pen, flat); const K = this.K; K.onPoly(v.map((p) => [p[0] + K.ox, p[1] + K.oy, p[2] + K.oz]), faces) }
}
const DRAW = { box: (B, a) => B.box(...a), tube: (B, a) => B.tube(...a), ball: (B, a) => B.ball(...a), tri: (B, [A, C, D, N, U, t, e, s]) => { let i = 0; B.tri(A, C, D, N, () => U[i++], t, e, s) }, poly: (B, a) => poly(B, ...a), line: (B, [v]) => B.l.push(v) }
export class Kit extends Things {
  constructor(land) { super(land); this.ox = this.oy = this.oz = 0; this.sq = new Map(); this.side = HALF * 2 / NEAR; this.log = [new Uint32Array(1 << 16), new Uint16Array(1 << 16), 0]; this.rec = {}; this.movers = []; this.many_ = new Map(); this.smokes = []; this.breezes = []; this.towns = []; this.poly = poly; this.mask = mask }
  p(kind) { return (this.rec[kind] ??= new Rec(this, kind)) }
  at(x, y, z, f) { const o = [this.ox, this.oy, this.oz]; this.ox += x; this.oy += y; this.oz += z; f(); [this.ox, this.oy, this.oz] = o }
  solid(x, y, z, w, h, d, o = NONE) { this.onBox(x + this.ox, y + this.oy, z + this.oz, w, h, d, o) }
  cast(x, z, a, b, top, turn = 0) { this.casters.push([x + this.ox, z + this.oz, a, b, top + this.oy, turn]) }
  // a paved floor with puddles. solid: how thick it is under one's feet, 0 for none
  floor(x0, z0, x1, z1, y, { solid = 1 } = NONE) { const P = this.p('pave'), uv = (v) => [v[0], v[2]]; for (const q of [[[x0, y, z0], [x0, y, z1], [x1, y, z1]], [[x0, y, z0], [x1, y, z1], [x1, y, z0]]]) P.tri(...q, [0, 1, 0], uv, [1, 1, 1], 0, 0.3); this.floors.push([x0 + this.ox, z0 + this.oz, x1 + this.ox, z1 + this.oz, y + this.oy]); if (solid) this.solid((x0 + x1) / 2, y - solid / 2, (z0 + z1) / 2, x1 - x0, solid, z1 - z0) }
  light(x, y, z, c = '#ff9a48') { this.lamps.push([x + this.ox, y + this.oy, z + this.oz, c]) }
  lamp(x, y, z, R = 0.3, c = '#ff9a48') { this.p('glow').ball(x, y, z, R, { tint: [1, 0.52, 0.2], sq: 1.15, n: 9, air: 1 }); this.light(x, y, z, c) }
  spot(o) { this.spots.push({ ...o, x: o.x + this.ox, y: o.y + this.oy, z: o.z + this.oz }) }
  mover(k, x, y, z, i, n) { this.movers.push([k, x + this.ox, y + this.oy, z + this.oz, i, state()]); burn(n) }
  flag(x, y, z, i = 0) { this.mover('flag', x, y, z, i, 22) }
  lantern(x, y, z, i = 0) { this.mover('lantern', x, y, z, i, 1) }
  bird([x, y, z], yaw) { this.mover('bird', x, y, z, yaw, 65) }
  blot([x, y, z], R, hop) { this.mover('blot', x, y, z, [R, hop], 1) }
  smoke(x, y, z, k = 1) { this.smokes.push([x + this.ox, y + this.oy, z + this.oz, k]) }
  breeze(x, y, z) { this.breezes.push([x + this.ox, y + this.oy, z + this.oz]) }
  // warm wind that carries one up: middle, half width, its foot and how high it reaches
  wind(x, z, R, foot, h) { this.winds.push([x + this.ox, z + this.oz, R, foot + this.oy, h]) }
  line(A, B, sag, flags, n = 14) { const at = (q) => [A[0] + (B[0] - A[0]) * q, A[1] + (B[1] - A[1]) * q - sag * 4 * q * (1 - q), A[2] + (B[2] - A[2]) * q], P = [], out = []; for (let i = 0; i <= 20; i++) P.push(at(i / 20)); this.p('dark').tube(P, 0.018, { n: 5, line: false }); for (let i = 1; i < n; i++) if (flags) out.push([at(i / n), 'flag', i]); else if (i % 3 === 1) out.push([at(i / n), 'lamp', i]); if (this.later) this.later.push(...out); else for (const [q, k, i] of out) this.hung(q, k, i) }
  hung(q, k, i) { if (k === 'flag') this.flag(...q, i); else { this.lantern(...q, i); if (i % 6 === 1) this.light(q[0], q[1] - 0.6, q[2], '#ff9a48') } }
  near(x, z, R) { for (const b of this.boxes) if (x > b.x0 - R * 0.35 && x < b.x1 + R * 0.35 && z > b.z0 - R * 0.35 && z < b.z1 + R * 0.35) return false; return true }
  // ---- blades of grass and leaves: many alike, kept by square
  one(kind, a, b) { const own_ = this.ox || this.oz, x = a[0] + this.ox, z = a[2] + this.oz, k = own_ ? kind + this.ox + ',' + this.oz : kind + Math.floor(x / 32) + ',' + Math.floor(z / 32); let m = this.many_.get(k); if (!m) this.many_.set(k, (m = { kind, o: own_ ? [this.ox, this.oy, this.oz] : [Math.floor(x / 32) * 32 + 16, 0, Math.floor(z / 32) * 32 + 16], a: [], b: [] })); m.a.push(x - m.o[0], a[1] + this.oy - m.o[1], z - m.o[2], a[3]); m.b.push(...b) }
  blade(q) { const [x, y, z, a, b, , k = 1] = q, t = r(0, 6.28), s = Math.sqrt(r()), X = Math.cos(t) * a * s, cl = 0.65 + 0.5 * Math.sin((x + X) * 5.1 + z) * Math.sin((x + X) * 2.3 + 1); this.one('blade', [x + X, y, z + Math.sin(t) * b * s, r(0.20, 0.58) * (1.15 - s * 0.4) * k * cl * (r() < 0.06 ? 1.5 : 1)], [r(0, 6.28), r(0.25, 1.1), r(0.011, 0.024), r()]) }
  tuft(q) { for (let i = 0; i < q[5]; i++) this.blade(q) }
  crown([x, y, z, R], n) { for (let i = 0; i < n; i++) { const t = r(0, 6.28), u = r(-0.8, 1), q = Math.sqrt(1 - u * u), k = R * r(0.72, 1.06); this.one('leaf', [x + Math.cos(t) * q * k, y + u * k * 0.8, z + Math.sin(t) * q * k, r(0.10, 0.21)], [t + r(-0.7, 0.7), u, r(0, 6.28), r()]) } }
  vine([x, y, z, l], n = 24) { for (let i = 0; i < n; i++) { const u = r(), k = r(0, 6.28); this.one('leaf', [x + Math.cos(k) * 0.07, y - u * l, z + Math.sin(k) * 0.07, r(0.05, 0.10) * (1.2 - u * 0.5)], [k, r(-0.2, 0.7), r(0, 6.28), r()]) } }
  fallen(x0, z0, x1, z1, y, n) { for (let i = 0; i < n; i++) this.one('leaf', [r(x0, x1), y + 0.02 + r(0, 0.012), r(z0, z1), r(0.05, 0.10)], [0, 1, r(0, 6.28), r()]) }
  // ---- the shapes. near and middle by squares of 50 m, far by squares of 400 m
  // each square has its own row from the first word on. log: in which square and where, for who asks for the i-th
  said(f, kind, st, a, x, z, v) { const n = this.side, i = Math.min(n - 1, Math.max(0, Math.floor((x + HALF) / NEAR))), j = Math.min(n - 1, Math.max(0, Math.floor((z + HALF) / NEAR))), k = j * n + i, G = this.log; let c = this.sq.get(k); if (!c) this.sq.set(k, (c = new Row())); if (G[2] === G[0].length) for (const q of [0, 1]) { const b = new G[q].constructor(G[2] * 2); b.set(G[q]); G[q] = b } G[0][G[2]] = c.put(f, kind, st, a, this.ox, this.oy, this.oz, v); G[1][G[2]++] = k }
  get prims() { const G = this.log, sq = this.sq; return new Proxy({}, { get: (_, i) => (i === 'length' ? G[2] : sq.get(G[1][i]).get(G[0][i])) }) }
  // all is said: nothing but the rows is kept
  sort() { this.log = null; for (const c of this.sq.values()) c.trim() }
}
// which squares lie in each block of 400 m
export const blocks = (squares) => { const n = HALF * 2 / NEAR, m = FAR / NEAR, B = new Map(); for (const k of squares) { const q = Math.floor(Math.floor(k / n) / m) * 4 + Math.floor((k % n) / m); if (!B.has(q)) B.set(q, []); B.get(q).push(k) } return B }
// the shapes of some squares, [square, row]. lod 0: all of it. 1: from 90 m on, without bevels and small things. 2: over the land, big blocks only
export function draw(rows, lod, min = 0, ink = 0) { min = Math.fround(min); const pale = Math.fround(ink), faint = Math.fround(ink * 0.7), B = {}, L = new Block(lod); for (const [c, row] of rows) for (let at = 0, p; at < row.n; at = p.next) { if (row.f[at + 2] < min) { p = { next: at + (row.u[at] >>> 12) }; continue } p = row.get(at); const b = p.f === 'line' ? L : (B[groupOf(p.kind)] ??= new Block(lod)), n = b.E.n, l0 = b.L.n; b.ox = p.ox; b.oy = p.oy; b.oz = p.oz; b.kd = numberOf(p.kind) + 1; state(p.st); if (p.f === 'line' && p.v < faint) continue; DRAW[p.f](b, p.a); if (p.f !== 'line') { if (p.v < pale) b.L.n = l0; else if (b.L.n > l0) { L.L.room(b.L.n - l0); L.L.a.set(b.L.a.subarray(l0, b.L.n), L.L.n); if (lod === 2) for (let i = L.L.n + 14; i < L.L.n + b.L.n - l0; i += 15) L.L.a[i] = -1 - c; L.L.n += b.L.n - l0; b.L.n = l0 } } if (lod === 2) for (let i = n; i < b.E.n; i++) b.S.a[i] = -1 - c } const out = [], T = []; for (const k in B) { if (!B[k].E.n) continue; const a = B[k].arrays(); if (lod === 2) a.j = null; a.k = k; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < a.p.length; i += 3) { x0 = Math.min(x0, a.p[i]); x1 = Math.max(x1, a.p[i]); y0 = Math.min(y0, a.p[i + 1]); y1 = Math.max(y1, a.p[i + 1]); z0 = Math.min(z0, a.p[i + 2]); z1 = Math.max(z1, a.p[i + 2]) } a.c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2]; for (const q of ['p', 'n', 'u', 't', 'e', 's', 'y', 'i', 'j']) if (a[q]) T.push(a[q].buffer); out.push(a) } const l = L.L.n ? L.L.done() : null; if (l) T.push(l.buffer); return [{ parts: out, l }, T] }
void seed; void V3
