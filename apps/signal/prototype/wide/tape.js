// What the regions say, as plain numbers: every box, tube, ball, face, solid and pen line of a square in one row, a few dozen bytes each instead of an object. A row can be handed from one worker to another whole
// one record: head (what 3 bits, moved 1, kind 8, how long 20) | its dice | how big it looks | where it is moved to | its own numbers
import { NAMES, numberOf } from './regions.js'
const F = ['box', 'tube', 'ball', 'tri', 'poly', 'line'], NO = Object.fromEntries(F.map((f, i) => [f, i]))
// what a box, tube or ball may ask for: numbers (how many), then what is only there or not
const HAS = [['tint', 3], ['bevel', 1], ['uv', 2], ['rx', 1], ['ry', 1], ['rz', 1], ['fit', 1], ['pen', 1], ['n', 1], ['sq', 1], ['sheet', 3]], IS = [['bare', 1 << 11], ['thin', 1 << 12], ['noink', 1 << 13], ['scrap', 1 << 14]], LINE = 1 << 15
export class Row {
  constructor(buf) { this.f = buf ? new Float32Array(buf) : new Float32Array(1024); this.u = new Uint32Array(this.f.buffer); this.n = buf ? this.f.length : 0 }
  room(k) { if (this.n + k <= this.f.length) return; const f = new Float32Array(Math.max(this.f.length * 2, this.n + k)); f.set(this.f); this.f = f; this.u = new Uint32Array(f.buffer) }
  trim() { this.f = this.f.slice(0, this.n); this.u = new Uint32Array(this.f.buffer) }
  num(L, k = L.length) { this.room(k); for (let i = 0; i < k; i++) this.f[this.n + i] = L[i]; this.n += k }
  int(v) { this.room(1); this.u[this.n++] = v }
  opts(o, ball) { let m = 0; const at = this.n; this.int(0); HAS.forEach(([k, c], i) => { let v = o[k]; if (v === undefined && ball && k === 'n' && k in o) v = 8; if (v == null) return; m |= 1 << i; if (c === 1) { this.room(1); this.f[this.n++] = v } else this.num(v, c) }); for (const [k, b] of IS) if (o[k]) m |= b; if (o.line === false) m |= LINE; this.u[at] = m }
  // returns where it lies
  put(f, kind, st, a, ox, oy, oz, v) { const at = this.n, moved = ox || oy || oz ? 1 : 0, w = NO[f]; this.room(3); this.n += 3; this.u[at + 1] = st; this.f[at + 2] = v; if (moved) this.num([ox, oy, oz])
    if (w === 0) { this.num(a, 6); this.opts(a[6]) } else if (w === 1) { const [P, Q, o] = a; this.int(P.length); for (const p of P) this.num(p, 3); this.num(Q); this.opts(o) } else if (w === 2) { this.num(a, 4); this.opts(a[4], 1) } else if (w === 3) { for (let i = 0; i < 4; i++) this.num(a[i], 3); for (const q of a[4]) this.num(q, 2); this.num(a[5], 3); this.num([a[6], a[7]]) }
    else if (w === 4) { const [V, L, t, pen, flat] = a, many = Array.isArray(t[0]); this.int(V.length); this.int(L.length); for (const p of V) this.num(p, 3); for (const q of L) { this.int(q.length); for (const i of q) this.int(i) } this.int(many ? 1 : 0); if (many) L.forEach((_, i) => this.num(t[i], 3)); else this.num(t, 3); this.num([pen === undefined ? 1 : +pen, flat ? 1 : 0]) } else this.num(a[0], 14)
    this.u[at] = w | moved << 3 | numberOf(kind) << 4 | (this.n - at) << 12; return at }
  // the record at `at`, as it was said; `next` is where the one after it lies
  get(at) { const { f, u } = this, h = u[at], p = { f: F[h & 7], kind: NAMES[h >>> 4 & 255], st: u[at + 1], v: f[at + 2], ox: 0, oy: 0, oz: 0, a: null, next: at + (h >>> 12) }; let i = at + 3; const num = (k) => { const L = Array(k); for (let j = 0; j < k; j++) L[j] = f[i++]; return L }, opts = () => { const m = u[i++], o = {}; for (let j = 0; j < HAS.length; j++) if (m >> j & 1) { const [k, c] = HAS[j]; o[k] = c === 1 ? f[i++] : num(c) } for (const [k, b] of IS) if (m & b) o[k] = 1; if (m & LINE) o.line = false; return o }
    if (h & 8) { p.ox = f[i++]; p.oy = f[i++]; p.oz = f[i++] } const w = h & 7
    if (w === 0) { const a = num(6); a.push(opts()); p.a = a } else if (w === 1) { const m = u[i++], P = Array(m); for (let j = 0; j < m; j++) P[j] = num(3); p.a = [P, num(m), opts()] } else if (w === 2) { const a = num(4); a.push(opts()); p.a = a } else if (w === 3) { const a = [num(3), num(3), num(3), num(3), [num(2), num(2), num(2)], num(3)]; a.push(f[i++], f[i++]); p.a = a }
    else if (w === 4) { const nv = u[i++], nl = u[i++], V = Array(nv), L = Array(nl); for (let j = 0; j < nv; j++) V[j] = num(3); for (let j = 0; j < nl; j++) { const q = Array(u[i++]); for (let k = 0; k < q.length; k++) q[k] = u[i++]; L[j] = q } const t = u[i++] ? L.map(() => num(3)) : num(3); p.a = [V, L, t, f[i++], f[i++]] } else p.a = [num(14)]; return p }
}
