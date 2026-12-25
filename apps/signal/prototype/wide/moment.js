// The moment after: the big one has burst, a run is over, a new day begins. Everybody is who they are for 4 to 6 seconds, never the same twice. Whoever moves or presses is out of it at once.
// It changes no rule: it says what each does (p.says, look/wins.js), turns them to each other and lets the friends walk to where they stand. A picture of it: look, how near the lens may be
//   S.moment = new Moment(S, { kind, at, who, how, seed })   kind: 'boss' he fell, who gave the last blow · 'end' how: 'one' | 'all' | 'none', who is left with it, ball: the one it was taken from · 'morning' who kept what they had
//   stage(f, wide) once, before the first step, if there is a picture (moment-show.js does it) · find: what is held up
//   step(dt) every small step · mind(M, m, I) for a friend's head: I, or null when it has nothing to say · done
import { SAYS } from '../look/says.js'
const { sin, cos, atan2, hypot, min, max, abs, floor } = Math, wrap = (a) => atan2(sin(a), cos(a)), rng = (s) => () => { s = (s * 16807 + 11) % 2147483647; return s / 2147483647 }
// a part: [what, when it begins, towards whom]: 'who' the first of them, 'you' the next beside one, 'all' the middle, 'him' where he burst, 'up' the sky, 'lens' whoever watches, 'sun' the way they look. turn: only that
// each scene: what the first does, and what the others do by turns
const BOSS = {
  // up with the find, everybody round it
  find: { long: 5.4, first: [['trophy', 0.7, 'lens'], ['bow', 3.9, 'lens']], rest: [[['cheer', 1.2, 'who'], ['bow', 4.1, 'who']], [['point', 1.1, 'who'], ['cheer', 2.7, 'who']], [['shrug', 1.2, 'who'], ['cheer', 2.9, 'who']], [['laugh', 1.4, 'who'], ['bow', 4.0, 'who']]] },
  // one falls over, then all of them. The last one looks round, and does it too
  flat: { long: 5.6, first: [['pant', 0.3, 'him'], ['flop', 2.0, 'up']], rest: [[['flop', 0.8, 'up']], [['flop', 1.25, 'up'], ['shrug', 4.65, 'who']], [['shrug', 0.9, 'you'], ['flop', 2.4, 'up']], [['laugh', 1.0, 'who'], ['flop', 3.4, 'up']]] },
  // everybody with what they carry, then flat hand to flat hand
  own: { long: 5.0, first: [['win', 0.4, 'lens'], ['five', 3.4, 'you'], ['cheer', 4.2, 'lens']], rest: [[['win', 0.9, 'all'], ['five', 3.4, 'you']], [['win', 0.6, 'all'], ['five', 3.75, 'you']], [['pant', 0.4, 'him'], ['five', 3.75, 'you']], [['win', 1.1, 'all'], ['bow', 3.95, 'all']]] },
  // that was me! No, me!
  whose: { long: 5.2, first: [['win', 0.4, 'you'], ['point', 3.3, 'you']], rest: [[['point', 0.9, 'who'], ['flex', 2.5, 'who']], [['laugh', 1.7, 'who'], ['shrug', 4.0, 'all']], [['shake', 0.6, 'him'], ['laugh', 2.4, 'who']], [['shrug', 1.0, 'who'], ['laugh', 2.8, 'you']]] },
  // out of the ink like dogs, and whoever stands beside one gets it
  ink: { long: 4.8, first: [['shake', 0.5, 'lens'], ['laugh', 2.2, 'you']], rest: [[['cower', 0.75, 'who'], ['shake', 3.0, 'who']], [['shake', 1.3, 'all'], ['point', 3.0, 'who']], [['cower', 0.9, 'who'], ['cheer', 3.0, 'all']], [['shake', 0.9, 'all'], ['win', 2.0, 'all']]] },
  // one begins, and by the third beat all of them
  dance: { long: 6.0, first: [['dance', 0.6, 'lens']], rest: [[['laugh', 0.9, 'who'], ['dance', 3.12, 'who']], [['dance', 1.86, 'who']], [['shrug', 1.1, 'who'], ['dance', 2.7, 'who']], [['dance', 2.28, 'who']]] } }
// one act each, to be read in half a second: the first in the middle, all the others do the same
const END = {
  // it all belongs to one now, and the others are very small
  giant: { long: 5.2, first: [['flex', 0.3, 'lens'], ['trophy', 2.1, 'lens']], rest: [[['cower', 0.4, 'who'], ['bow', 2.4, 'who']], [['cower', 0.4, 'who'], ['bow', 2.9, 'who']]] },
  // it was all of it, and is a small ball now
  fallen: { long: 5.0, first: [['cower', 0.3, 'lens'], ['shrug', 3.0, 'lens']], rest: [[['point', 0.4, 'who'], ['laugh', 2.0, 'who']], [['laugh', 0.7, 'who'], ['point', 3.1, 'who']]] },
  // a little more than the others is enough: one stands
  most: { long: 5.0, first: [['pant', 0.2, 'lens'], ['trophy', 1.6, 'lens']], rest: [[['flop', 0.8, 'up']], [['flop', 1.1, 'up']]] },
  // nobody wanted it, and it is gone: together, in one row
  none: { long: 5.6, first: [['dance', 0.4, 'lens'], ['cheer', 3.76, 'lens']], rest: [[['dance', 0.4, 'lens'], ['cheer', 3.76, 'lens']]] } }
// up out of the grass, and then all of them look where the sun is
const MORNING = { wake: { long: 5.6, stay: 1, first: [['wake', 0, 'lens'], ['turn', 3.0, 'sun'], ['point', 3.7, 'sun']], rest: [[['wake', 0.25, 'lens'], ['turn', 3.35, 'sun']], [['wake', 0.55, 'lens'], ['turn', 3.6, 'sun']], [['wake', 0.8, 'lens'], ['turn', 3.85, 'sun']]] } }
const LONG = { ...SAYS, turn: 9 }, TALL = { trophy: 3, cheer: 3, win: 2.6, flex: 2.2, dance: 2, wave: 2, point: 1.5, shrug: 1.2, shake: 1, laugh: 1, five: 1, turn: 1, wake: 0, pant: 0, bow: 0, cower: -1, flop: -2 }, tall = (L) => max(...L.map(([k]) => TALL[k] ?? 0)), big = (p) => p.want ?? p.size ?? 1
const HAND = 0.95
// on a tall screen, four or more: the first in the middle, two beside, two behind, two before (their capes to the lens), one far behind
const ROUND = [[0, 0], [1.42, 0.1], [-1.42, 0.1], [-0.78, 1.55], [0.78, 1.55], [1.02, -1.55], [-1.02, -1.55], [0, 2.9]]
const was = {} // which came last, so that none comes twice
export class Moment {
  constructor(S, o) { Object.assign(this, { S, o, t: 0, done: false, at: o.at }); const R = (this.R = rng(1 + floor((o.seed ?? Math.random()) * 1e6) % 2147483000)); for (let i = 0; i < 3; i++) R()
    const L = S.people.filter((p) => !p.gone && p.s !== 'taken'), set = o.kind === 'boss' ? BOSS : o.kind === 'morning' ? MORNING : END, first = o.who ?? o.ball ?? L.reduce((a, b) => (this.far(b) < this.far(a) ? b : a), L[0]); let name = o.scene
    if (!name) { const N = o.kind === 'end' ? [o.how === 'one' ? (o.who ? 'giant' : 'fallen') : o.how === 'all' ? 'most' : 'none'] : Object.keys(set).filter((k) => k !== was[o.kind]); name = N[floor(R() * N.length)] } was[o.kind] = this.name = name; const A = (this.scene = set[name]), rest = A.rest.map((q) => [R(), q]).sort((a, b) => a[0] - b[0]).map((q) => q[1]); this.first = first; this.turn = R() * 6.28; this.find = o.find ?? (o.kind === 'boss' ? THINGS[floor(R() * 4)] : 'mask')
    const near = L.filter((p) => p !== first).sort((a, b) => this.far(a) - this.far(b)); this.cast = [first, ...near].map((p, i) => ({ p, i, late: i ? 0.22 * R() : 0, parts: [], on: false, out: false })); this.rest = rest; for (const c of this.cast) c.you = this.cast[0]
    const real = L.filter((p) => !p.mate).sort((a, b) => this.far(a) - this.far(b)); this.hub = real[0] ?? first; this.look0 = this.hub.eye ?? this.hub.yaw }
  // the picture: f, the way the lens looks, and how wide it is for its height. Everybody gets a place of their own: a row, when they are many a second one that looks through its gaps, on a tall screen a circle; the first in the middle, who throws up the arms at the sides
  stage(f = this.look0, wide = 1.5) { this.f = f; const C = this.cast; for (const c of C) c.at = null; const N = C.length, A = this.scene, S = this.S, h = this.hub, H = this.of(h) ?? C[0], slim = wide < 0.9, round = slim && N > 3, m = N > 5 ? (N + 3) >> 1 : N, sp = slim ? 1.2 : 1.35, L = []; this.rows = round ? 3 : m < N ? 2 : 1
    if (round) for (let i = 0; i < N; i++) { const [u0, w] = ROUND[i % 8], u = u0 * (N < 6 ? 0.82 : 1); L.push({ u, w: w + 2.9 * floor(i / 8), q: false }) } else for (let i = 0; i < N; i++) { const q = i >= m, n = q ? N - m : m, u = ((q ? i - m : i) - (n - 1) / 2) * sp + (this.rows === 2 && n === m ? (q ? 0.25 : -0.25) * sp : 0); L.push({ u, w: (q ? 1.5 : 0) - 0.09 * u * u, q }) }
    // the first in the middle, whoever plays beside them, the others where they stand anyway: nobody crosses
    const X = -cos(f), Z = sin(f), side = (c) => (c.p.x - h.x) * X + (c.p.z - h.z) * Z, take = (c) => { const b0 = c !== C[0]; let b = null, q = 1e9; for (const s of L) { if (s.c) continue; const d = abs(s.u) + (round ? 0.4 * abs(s.w + (b0 ? 1.55 : 0)) : s.q ? 9 : 0) + (side(c) * s.u < 0 ? 0.01 : 0); if (d < q) { q = d; b = s } } b.c = c; c.at = b }; take(C[0]); if (big(C[0].p) < 0.8) C[0].at = { u: 0, w: -1.3 }; if (H !== C[0]) take(H); const left = L.filter((s) => !s.c).sort((a, b) => a.u - b.u), men = C.filter((c) => !c.at).sort((a, b) => side(a) - side(b)); men.forEach((c, i) => { c.at = left[i]; left[i].c = c })
    // room for whoever has grown
    const g = (big(C[0].p) - 1) * 0.4; if (g > 0) for (const c of C) if (c !== C[0]) c.at.u += Math.sign(c.at.u - C[0].at.u) * g
    // what they do: the tall ones outside. Two who stand side by side belong together
    const say = [...Array(N - 1)].map((_, i) => this.rest[i % this.rest.length]).sort((a, b) => tall(b) - tall(a)), out = C.filter((c) => c.i).sort((a, b) => abs(b.at.u) + b.at.w - abs(a.at.u) - a.at.w); C[0].parts = A.first; out.forEach((c, i) => (c.parts = say[i])); const row = [...C].sort((a, b) => a.at.q - b.at.q || a.at.u - b.at.u), pair = [C[0], ...row.filter((c) => c !== C[0] && c.at.q === C[0].at.q).sort((a, b) => abs(a.at.u - C[0].at.u) - abs(b.at.u - C[0].at.u)), ...row.filter((c) => c.at.q !== C[0].at.q)]; pair.forEach((c, i) => (c.you = pair[i ^ 1] ?? pair[max(0, i - 1)]))
    for (const c of C) c.parts = c.parts.filter(([k]) => N > 1 || k !== 'five' && k !== 'point' || A === MORNING.wake).map(([k, t, to]) => ({ k: c.p.small && k === 'win' ? 'cheer' : k, t: t + (k === 'five' || k === 'dance' ? 0 : c.late), to })); for (const c of C) { const a = c.parts.find((q) => q.k === 'five'), b = c.you.parts.find((q) => q.k === 'five'); if (a && (!b || c.you.you !== c)) a.k = 'wave'; else if (a) a.t = b.t = min(a.t, b.t) }
    // where that is in the land: beside whoever plays, never over an edge or in a wall
    const O = H.at, y = h.y, ok = (x, z) => { const l = S.land; if (!l) return true; if (!h.ground) return true; return abs(l.floor(x, z, y + 1) - y) < 0.7 && !l.wall?.(x, z, y + 0.3) }; for (const c of C) { const u = c.at.u - O.u, w = c.at.w - O.w; for (const k of [1, 0.8, 0.6, 0]) { const x = h.x + (X * u + sin(f) * w) * k, z = h.z + (Z * u + cos(f) * w) * k; if (k && !ok(x, z)) continue; c.x = k ? x : c.p.x; c.z = k ? z : c.p.z; break } if (c === H) { c.x = h.x; c.z = h.z } }
    const u0 = min(...C.map((c) => c.at.u - 0.3 * big(c.p))), u1 = max(...C.map((c) => c.at.u + 0.3 * big(c.p))), um = (u0 + u1) / 2 - O.u; this.frame = { x: h.x + X * um - sin(f) * O.w, y, z: h.z + Z * um - cos(f) * O.w, half: (u1 - u0) / 2, low: min(...C.map((c) => c.at.w)), tall: max(...C.map((c) => big(c.p) * (c.parts.some((q) => q.k === 'trophy') ? 2.65 : 2.25))), rows: this.rows, n: N }; return this }
  far(p) { return hypot(p.x - this.at[0], p.z - this.at[2]) }
  gap(c) { return hypot(c.p.x - c.you.p.x, c.p.z - c.you.p.z) }
  of(p) { return this.cast.find((c) => c.p === p) }
  // where a friend stands. For a flat hand close beside the other
  place(c, hand) { const q = c.you; if (hand && q !== c && (!q.p.mate || q.i < c.i)) { const a = atan2(c.x - q.p.x, c.z - q.p.z); return [q.p.x + sin(a) * HAND, q.p.z + cos(a) * HAND] } return [c.x, c.z] }
  aim(c, to, k) { const y = c.p.y + 1.3, f = this.f, F = this.frame, q = to === 'who' ? this.first : to === 'you' ? c.you.p : null; if (q && q !== c.p) { const n = k === 'point' || k === 'five' || c.at.w < this.cast[0].at.w - 1 ? 0 : this.o.kind === 'end' ? 0.7 : 1.7; return [q.x - sin(f) * n, q.y + 1.3 * (q.size ?? 1), q.z - cos(f) * n] } if (to === 'lens' || q) return [F.x - sin(f) * 5, y, F.z - cos(f) * 5]; if (to === 'sun') return [c.p.x + sin(f) * 40, y + 7, c.p.z + cos(f) * 40]; if (to === 'him') return [this.at[0], y - 0.6, this.at[2]]; if (to === 'up') return [c.p.x + sin(c.p.yaw) * 3, y + 9, c.p.z + cos(c.p.yaw) * 3]; let x = 0, z = 0, n = 0; for (const o of this.cast) if (o !== c && !o.out) { x += o.p.x; z += o.p.z; n++ } return n && hypot(x / n - c.p.x, z / n - c.p.z) > 0.3 ? [x / n, y, z / n] : [this.at[0] + sin(this.turn) * 9, y, this.at[2] + cos(this.turn) * 9] }
  // where they really are, seen along f: the middle and half the width. Who is far off does not count
  get wide() { const F = this.frame, X = -cos(this.f), Z = sin(this.f); let a = 1e9, b = -1e9; for (const c of this.cast) { const u = (c.p.x - F.x) * X + (c.p.z - F.z) * Z, r = 0.3 * big(c.p) + (c.q?.k === 'flop' ? 0.5 : 0); if (c.i && abs(u) > F.half + 2.2) continue; a = min(a, u - r); b = max(b, u + r) } if (b < a) { a = -F.half; b = F.half } return [(a + b) / 2, max(0.9, (b - a) / 2)] }
  // whoever plays came down somewhere else than they were when it was laid out
  moves(p) { const F = this.frame, h = this.of(p), x = p.x - h.x, z = p.z - h.z; for (const c of this.cast) { c.x += x; c.z += z } F.x += x; F.z += z; F.y = p.y; this.down = true }
  leaves(c) { if (c.out) return; c.out = true; if (c.on) c.p.says = null; c.on = false }
  ends() { for (const c of this.cast) this.leaves(c); this.done = true }
  step(dt) { if (this.done) return; if (!this.frame) this.stage(); this.t += dt; const { t } = this, long = this.scene.long; let real = 0, stay = 0
    for (const c of this.cast) { const p = c.p, v = hypot(p.vx ?? 0, p.vz ?? 0), free = p.s === 'run' && p.ground && !p.wet && !p.pose; if (!p.mate) { real++; if (!c.out) stay++ } if (c.out) continue; if (this.scene.stay && c.t0 === undefined && p.mate && !p.ground) { const k = min(1, 4 * dt); p.x += (c.x - p.x) * k; p.z += (c.z - p.z) * k } if (!p.mate && !c.on && t > 0.8 && !this.scene.stay && (v > 1.3 || p.busy && p.s !== 'down')) { this.leaves(c); continue }
      // out: somebody who already stood in it moves again, or is hit
      if (c.on && (!free || !p.mate && v > 1.3 || p.mate && v > 3)) { this.leaves(c); continue } if (!free || v > (p.mate ? 1.4 : 0.6)) continue; if (p.mate && !c.on && !c.here && !this.scene.stay) { if (t < c.parts[0].t + 1.3 && hypot(c.x - p.x, c.z - p.z) > 0.35) continue; c.here = true }
      // a morning begins for each when they come down
      if (this.scene.stay && c.t0 === undefined) { c.t0 = t; if (p === this.hub) this.moves(p) } const u = t - (c.t0 ?? 0); let q = null; for (const s of c.parts) if (u >= s.t && u < s.t + min(LONG[s.k], 9)) q = s; if (u > long) q = null; const f = c.parts.find((s) => s.k === 'five' && u < s.t + 0.05); if (f && p.mate && u > f.t - 0.9 && u < f.t && this.gap(c) > HAND + 0.2) q = null; if (q?.k === 'five') c.met ??= this.gap(c) < 1.5 ? 'five' : 'wave'; if (q?.k === 'five' && c.met === 'wave') q = c.wave ??= { ...q, k: 'wave' }
      if (!q) { if (c.on) { p.says = null; c.on = false } continue } const aim = this.aim(c, q.to, q.k); if (c.q !== q || !c.on) { c.q = q; c.on = true; c.from = u - q.t < 0.25 || q.k === 'dance' || q.k === 'five' ? q.t : u } p.says = q.k === 'turn' ? null : { k: q.k, t: u - c.from, aim }
      // turned to whom it is meant for
      if (q.to !== 'up') { const a = wrap(atan2(aim[0] - p.x, aim[2] - p.z) - p.yaw); p.yaw += max(-7 * dt, min(7 * dt, a)) * (q.k === 'turn' ? 0.5 : 1) * (q.k === 'dance' && u - c.from > 0.5 ? 0 : 1) } }
    const last = this.scene.stay ? 12 : long; if (t > last || this.scene.stay && this.cast.every((c) => c.out || c.t0 !== undefined && t - c.t0 > long) || real && !stay && t > 1.5) this.ends() }
  // a friend walks to where it stands, then stands
  mind(M, m, I) { void M; if (this.done) return null; if (!this.frame) this.stage(); const c = this.of(m); if (!c || c.out || this.scene.stay && c.t0 === undefined) return null; if (this.scene.stay || c.on) return I; const f = c.parts.find((s) => s.k === 'five'), hand = f && this.t > f.t - 0.95 && this.t < f.t, [x, z] = this.place(c, hand), d = hypot(x - m.x, z - m.z); if ((hand || this.t < c.parts[0].t + 1.3) && d > (hand ? 0.12 : 0.2) && d < 16) { const a = atan2(x - m.x, z - m.z), v = min(1, 0.12 + d * 0.55); I.mx = sin(a) * v; I.mz = cos(a) * v; I.eye = m.eye = a } return I }
  // for the lens, if it wants: the middle of them, and how far apart
  get look() { let x = 0, y = 0, z = 0, r = 0, n = 0; for (const c of this.cast) if (!c.out) { x += c.p.x; y += c.p.y; z += c.p.z; n++ } if (!n) return null; x /= n; y /= n; z /= n; for (const c of this.cast) if (!c.out) r = max(r, hypot(c.p.x - x, c.p.z - z)); return { x, y: y + 1.1, z, r } }
}
export const THINGS = ['echo', 'sun', 'weight', 'step', 'nail', 'ram', 'claw']
export const SCENES = { boss: Object.keys(BOSS), end: Object.keys(END), morning: Object.keys(MORNING) }
