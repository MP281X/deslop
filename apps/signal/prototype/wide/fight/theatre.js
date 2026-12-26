// The Understudy's stage is a theatre, and each of his three acts turns it into something else, for good:
//   1 the lamps burn, the deck is bare and even      2 three lifts come up out of the floor, one a metre high, one a step more, one a whole jump: from everywhere one sees who stands where      3 the lifts are down again, the curtain falls and the lamps go out: a light on him, a small one on each of you
// Rules only: how high the stage is at every point. theatre.show.js draws it
import { clamp, ease } from './math.js'
// u along the front, v towards the seats, w and d their size, h how high they come
export const LIFTS = [{ u: -8.5, v: -3.5, w: 11, d: 9, h: 1.4 }, { u: 1, v: -6, w: 8, d: 8, h: 2.3 }, { u: 10, v: 0.5, w: 8.5, d: 9, h: 1.0 }], RISE = 1.5
export class Theatre {
  constructor(S, A) { this.S = S; this.A = A; this.act = 0; this.perch = true; this.t = 9; this.up = 0; this.was = 0; this.c = Math.cos(A.yaw ?? 0); this.s = Math.sin(A.yaw ?? 0); this.lifts = LIFTS.map((l, i) => { const [x, z] = this.at(l.u, l.v); return { ...l, i, x, z, y: 0 } }); S.set = this }
  at(u, v) { const A = this.A; return [A.x + u * this.c + v * this.s, A.z - u * this.s + v * this.c] }
  local(x, z) { const X = x - this.A.x, Z = z - this.A.z; return [X * this.c - Z * this.s, X * this.s + Z * this.c] }
  turns(act) { this.act = act; this.t = 0; this.S.say('set', null, { n: act, at: [this.A.x, this.A.y + 1, this.A.z] }) }
  step(dt) { this.t += dt; for (const l of this.lifts) { const k = clamp((this.t - 0.25 * l.i) / RISE), to = this.act === 1 ? l.h : 0; if (l.of !== this.act) { l.of = this.act; l.from = l.y } const was = l.y; l.y = l.from + (to - l.from) * ease(k); l.vy = dt ? (l.y - was) / dt : 0 } }
  over(x, z, m = 0) { const [u, v] = this.local(x, z); return this.lifts.find((l) => l.y > 0.05 && Math.abs(u - l.u) < l.w / 2 + m && Math.abs(v - l.v) < l.d / 2 + m) }
  // the top of the stage at this point
  top(x, z) { return this.A.y + (this.over(x, z)?.y ?? 0) }
  floor(x, z, y) { const l = this.over(x, z), h = this.A.y + (l?.y ?? 0); return l && h <= y + 0.35 ? h : -1e9 }
  // from here to there without a step up or down: how far one comes
  free(x, z, yaw, l) { const h = this.top(x, z), X = Math.sin(yaw), Z = Math.cos(yaw); for (let d = 0.4; d < l; d += 0.4) if (Math.abs(this.top(x + X * d, z + Z * d) - h) > 0.5) return d - 0.4; return l }
  // places to go to, the middle of every part of the stage
  spots() { const L = this.act === 1 ? [...this.lifts.map((l) => [l.u, l.v]), [-11, 7], [0, 7], [11, 8]] : [[-12, -7], [0, -8], [12, -7], [12, 6], [0, 7], [-12, 6], [-6, 0], [6, 0]]; return L.map(([u, v]) => this.at(u, v)) }
}
// The Doorman's square: with his second act three of its doors come down and stand across it, walls to hide behind. When he slides he runs them over, and with his third act they all lie flat
const LEAVES = [{ u: -8, v: 1, turned: 0 }, { u: 7, v: -6, turned: 1 }, { u: 3, v: 8, turned: 0 }], W = 4.6, H = 5.8, THIN = 0.5
export class Doors extends Theatre {
  constructor(S, A) { super(S, A); this.perch = false; this.lifts = LEAVES.map((l, i) => ({ ...l, i, s: 'none', t: 0, y: 0, w: l.turned ? THIN : W, d: l.turned ? W : THIN, h: H, k: 0, u0: l.u, v0: l.v })); for (const l of this.lifts) this.sets(l) }
  sets(l) { const f = l.s === 'flat'; l.y = l.s === 'up' ? H : f ? 0.42 : 0; const a = f ? H : THIN; l.w = l.turned ? a : W; l.d = l.turned ? W : a; l.u = l.u0 + (f && l.turned ? H / 2 : 0); l.v = l.v0 + (f && !l.turned ? H / 2 : 0); [l.x, l.z] = this.at(l.u, l.v); [l.bx, l.bz] = this.at(l.u0, l.v0) }
  turns(act) { this.act = act; this.t = 0; for (const l of this.lifts) if (act === 1) { l.s = 'comes'; l.t = -0.35 * l.i } else if (act === 2) this.tips(l); else { l.s = 'none'; this.sets(l) } this.S.say('set', null, { n: act, at: [this.A.x, this.A.y + 1, this.A.z] }) }
  tips(l) { if (l.s !== 'up' && l.s !== 'comes') return; l.s = 'tips'; l.t = 0; l.y = 0 }
  step(dt) { this.t += dt; for (const l of this.lifts) { l.t += dt; if (l.s === 'comes' && l.t > FALL) { l.s = 'up'; this.sets(l); this.lands(l) } else if (l.s === 'tips' && l.t > TIP) { l.s = 'flat'; this.sets(l); this.lands(l) } } }
  // whoever stands there is pushed off it
  lands(l) { const S = this.S; S.say('slam', null, { at: [l.x, this.A.y + 0.1, l.z], foe: { kind: 'leaf' } }); for (const p of S.people) { if (p.s === 'down' || p.s === 'taken' || p.y > this.A.y + 3) continue; const [u, v] = this.local(p.x, p.z), a = l.w / 2 + 0.5 - Math.abs(u - l.u), b = l.d / 2 + 0.5 - Math.abs(v - l.v); if (a < 0 || b < 0) continue; const to = a < b ? [Math.sign(u - l.u) || 1, 0] : [0, Math.sign(v - l.v) || 1], x = to[0] * this.c + to[1] * this.s, z = -to[0] * this.s + to[1] * this.c; if (l.s === 'flat') { p.y = this.A.y + 0.45 } else { p.x += x * (a + 0.1); p.z += z * (b + 0.1) } S.toss(p, [x, z], 0.45, 4) } }
  // is something in the way between two
  hides(a, b) { const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / 0.4); for (let i = 1; i < n; i++) { const l = this.over(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n); if (l && l.s === 'up') return true } return false }
}
export const FALL = 0.55, TIP = 0.5, LEAF = { W, H, THIN }
