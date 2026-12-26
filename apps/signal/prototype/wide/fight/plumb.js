// Plumb, who fishes with her own braid. She sits across a gap, out of reach, and throws the weight on its end at you. It sticks in the floor for a while, and whatever you cut slides.
// What wins: knock her own weight over the rim. It drags her down over her knees, and her head hangs before you. Three pins hold the braid; without them she is free of it
import { Foe } from './rules.js'
import { clamp, hyp, near, lerp, wrap, fx, fz, to, gap } from './math.js'
import { inside } from './shape.js'
export const BLOWS = {
  cast: { tell: 1.15, dur: 0.3, at: 0.24, stay: 3.0, move: 'cast', aside: 1, heavy: 1, shape: { k: 'disc', l: 2.7 } }, // it comes down where you stand, and sticks
  feint: { tell: 0.9, dur: 0.3, at: 0.24, stay: 0.25, move: 'cast', aside: 1, heavy: 1, shape: { k: 'disc', l: 2.7 } }, // and up again at once
  sweep: { tell: 1.2, dur: 0.95, at: 0.02, stay: 0.1, move: 'cast', aside: 1, heavy: 1, shape: { k: 'lane', w: 1.5, a: 0 } }, // from one side to the other, through where you stand
  swat: { tell: 0.85, dur: 0.3, at: 0.08, stay: 0, move: 'swat', shape: { k: 'wedge', w: 1.25, a: 0, l: 9.5 } }, // whoever stands at the rim before her
}
const ACTS = [[['cast'], ['sweep', 'cast']], [['feint', 'cast'], ['sweep', 'cast'], ['cast']], [['feint', 'feint', 'cast'], ['sweep', 'feint', 'cast'], ['cast']]]
const strong = (n) => Math.round(84 * (1 + 0.62 * (n - 1))), LIT = 0.42, OPEN = 3.6, HAUL = 0.9, SLIP = 0.9, RUB = 7, SLOPE = 70
// the weight. A thing one cuts to push it
export class Bob extends Foe {
  constructor(S, P) { super(S, { kind: 'bob', r: 1.3, h: 2.2, heavy: true, firm: true, hp: 1, solid: false, x: P.x, y: P.y, z: P.z }); this.P = P; this.go('up') }
  get wide() { return 0 }
  can(m) { return this.s === 'stuck' && Math.cos(to(m, this) - (this.P.yaw + Math.PI)) > 0.72 }
  // behind it, seen from her
  wins(m) { if (this.s !== 'stuck') return null; const w = this.can(m) ? this.P.yaw : this.P.yaw + clamp(wrap(to(this, m) - this.P.yaw), -1.1, 1.1) * 0.8, l = this.can(m) ? 1.9 : 2.7; return { x: this.x + fx(w) * l, z: this.z + fz(w) * l } }
  struck(m, h) { if (this.s !== 'stuck') return 'shut'; const n = 1 + 0.26 * (this.S.crew.length - 1), ram = this.S.finds?.has(m, 'ram'), v = (h.power > 1.5 ? 10.5 : 5.2) * (ram ? 1.45 : 1) * this.S.force(m) / n; this.vx += h.dir[0] * v; this.vz += h.dir[1] * v; this.rammed = ram; /* it falls deeper and drags her longer */ this.sqv = -3; this.S.say('knock', m, { foe: this, big: h.power > 1.5 }); return 'hit' }
  parried(m) { void m }
  step(dt) { if (this.s !== 'stuck') { this.vx = this.vz = 0; return } const F = this.S.land.floor, y = F(this.x, this.z, this.y + 1), gx = (F(this.x + 0.5, this.z, this.y + 1) - F(this.x - 0.5, this.z, this.y + 1)), gz = (F(this.x, this.z + 0.5, this.y + 1) - F(this.x, this.z - 0.5, this.y + 1)), tilt = hyp(gx, gz); if (tilt < 0.2) { // the floor leans: it slides further downhill, and by itself when enough people stand at the rim
      this.y = y; const pull = SLOPE * tilt; if (hyp(this.vx, this.vz) > 0.05 || pull > RUB * 0.55) { this.vx -= gx * SLOPE * dt; this.vz -= gz * SLOPE * dt } }
    const v = hyp(this.vx, this.vz), q = v > 0 ? Math.max(0, v - (tilt < 0.2 ? Math.max(2.5, RUB - SLOPE * tilt * 0.6) : RUB) * dt) / v : 0; this.vx *= q; this.vz *= q; const P = this.P, [u, w] = P.local(this.x + this.vx * dt, this.z + this.vz * dt), W = P.stage.w / 2 - 1.4; if (Math.abs(u) > W || w > P.stage.d - 1) { this.vx *= -0.35; this.vz *= -0.35 } else { this.x += this.vx * dt; this.z += this.vz * dt } if (w < 0.1) P.dragged() }
}
export class Plumb extends Foe {
  // place: { seat: { x, y, z, yaw } the edge she sits on, looking at the floor; stage: { y, w, d, gap } its floor: how wide, how deep, how far its rim lies ahead of the edge }
  constructor(S, place, o = {}) { const A = place.seat, T = place.stage; super(S, { kind: 'plumb', r: 2.1, h: 3.4, heavy: true, firm: true, boss: true, solid: false, hp: strong(S.weight) * S.hard, x: A.x, y: T.y, z: A.z, yaw: A.yaw, ...o }); Object.assign(this, { at: place, seat: A, rim: { x: A.x + fx(A.yaw) * T.gap, z: A.z + fz(A.yaw) * T.gap }, pins: 3, side: 1, k: 'cast', b: BLOWS.cast, string: [], i: 0, open: 0, met: new Set(), bags: {}, blowN: 0, idle: 1, aim: [0, 0] }); this.stage = { ...T, x: this.rim.x + fx(A.yaw) * T.d / 2, z: this.rim.z + fz(A.yaw) * T.d / 2, yaw: A.yaw, r: T.d / 2 }; [this.x, this.z] = this.world(0, 0.35); this.bob = new Bob(S, this); S.foes.push(this.bob); this.go('works') }
  // so far away the eye still holds her: she never comes nearer
  get holds() { return this.chase || this.s === 'dead' && this.t > 4.5 ? 0 : 23 }
  // back from the rim, unless she hangs there
  wins(m) { if (this.chase || this.s === 'dead') return null; const [u, w] = this.local(m.x, m.z); return w < (this.open > 0 ? 0.9 : 2.2) ? (([x, z]) => ({ x, z }))(this.world(u, this.open > 0 ? 1.8 : 5)) : null }
  // u to the side, w from the rim into the floor
  local(x, z) { const X = x - this.rim.x, Z = z - this.rim.z, c = fz(this.yaw), s = fx(this.yaw); return [X * c - Z * s, X * s + Z * c] }
  world(u, w) { const c = fz(this.yaw), s = fx(this.yaw); return [this.rim.x + u * c + w * s, this.rim.z - u * s + w * c] }
  get act() { return 3 - this.pins } get worn() { return 1 - this.hp / this.full } get chase() { return this.s === 'works' }
  get bare() { return this.open > 0 ? clamp(this.open / OPEN) : 0 } can() { return this.open > 0 }
  get wide() { return this.s === 'dead' || this.chase ? 0 : lerp(4, this.stage.d * 0.62, clamp(this.hp / this.full)) }
  get attacks() { return this.s === 'blow' && this.t < this.b.tell + this.b.dur } set attacks(v) { void v }
  eta() { return this.s === 'blow' ? this.b.tell + this.b.at + (this.k === 'sweep' ? 0.4 : 0) - this.t : 9 }
  get danger() { const b = this.b, T = b.shape; if (this.s !== 'blow' || this.t > b.tell + b.dur) return null; const o = { ...T, y: this.stage.y, yaw: this.yaw, fill: clamp(this.t / (b.tell + b.at)), hot: this.t > b.tell + b.at - 0.1 }; if (this.k === 'swat') { const [x, z] = this.world(0, -3.5); return { ...o, x, z, yaw: this.yaw } } if (this.k === 'sweep') { const [x, z] = this.world(-this.side * this.stage.w / 2, this.aim[1]); return { ...o, x, z, y: this.S.land.floor(x, z, this.stage.y + 1.4), yaw: this.yaw + this.side * Math.PI / 2, l: this.stage.w } } const [x, z] = this.world(...this.aim); return { ...o, x, z, y: this.S.land.floor(x, z, this.stage.y + 1) } }
  on(p) { const [u, w] = this.local(p.x, p.z); return Math.abs(u) < this.stage.w / 2 + 1 && w > -1.5 && w < this.stage.d + 2 && Math.abs(p.y - this.stage.y) < 7 }
  pick() { let q = null, best = 1e9; for (const p of this.S.people) { if (p.s === 'down' || p.s === 'taken' || !this.on(p)) continue; const d = this.local(p.x, p.z)[1] * 0.3 + (p === this.tgt ? 5 : 0) + (p.sore > this.S.time ? 8 : 0); if (d < best) { best = d; q = p } } return q }
  step(dt) { const S = this.S, s = this.s, B = this.bob; let red = 0; this.y = S.land.floor(this.x, this.z, this.stage.y + 1); if (Math.abs(this.y - this.stage.y) > 3) this.y = this.stage.y; if (s === 'dead') { this.red *= 1 - near(4, dt); B.solid = false; return }
    if (s === 'works') { const m = S.people.find((p) => p.s !== 'down' && !(p.rival && !p.ally) && this.on(p)); if (m) { this.tgt = m; this.full = this.hp = strong(S.weight) * S.hard; S.say('sees', m, { foe: this }); this.go('sees') } }
    else if (s === 'sees') { if (this.t > 1.5) { S.say('begin', this.tgt, { foe: this }); this.rests(0.2) } }
    else if (s === 'idle') { this.tgt = this.pick(); if (!this.tgt) this.t = Math.min(this.t, 0.3); else if (this.t > this.idle) this.starts() }
    else if (s === 'blow') red = this.blows(dt)
    else if (s === 'open') { this.open -= dt; if (this.pins && this.open <= 0) { this.open = 0; this.solid = false; this.away(); this.rests(0.9) } else if (!this.pins && this.t > 1.5) this.dies(this.last_, [fx(this.yaw), fz(this.yaw)]) }
    else if (s === 'slip') { if (this.t > SLIP) { S.say('act', null, { foe: this, n: this.act }); this.away(); this.rests(0.7) } }
    else if (s === 'hurt' && this.t > 0.8) this.rests(0.4)
    this.red += (red - this.red) * near(16, dt) }
  rests(idle) { this.go('idle'); this.idle = idle ?? [0.9, 0.75, 0.6][this.act] * (0.8 + 0.4 * this.S.R()) / (1 + 0.1 * (this.S.crew.length - 1)) }
  // the weight goes back to where she swings it
  away() { const B = this.bob; if (B.s === 'up') return; B.go('up'); B.solid = false; B.from = [B.x, B.y, B.z]; this.haul = this.S.time }
  starts() { const S = this.S, n = this.act, [u, w] = this.local(this.tgt.x, this.tgt.z); if (S.o.only) this.string = S.o.only.split('+'); else if (w < 4.5 && Math.abs(u) < 6 && this.lastK !== 'swat' && S.R() < 0.55) this.string = ['swat', 'cast']; else { const L = ACTS[n], Q = (this.bags[n] ??= L.map((_, i) => i).reverse()); if (!Q.length) Q.push(...L.map((_, i) => i).sort(() => S.R() - 0.5)); this.string = L[Q.pop()].slice() } this.i = 0; this.begin() }
  begin() { const S = this.S, k = (this.k = this.lastK = this.string[this.i]), b = BLOWS[k]; this.b = { ...b, tell: Math.max(this.i ? 0.7 : 0.85, b.tell * [1.12, 1, 0.92][this.act] * S.ease * (this.i ? 0.88 : 1)), stay: b.stay + (b.stay > 1 ? Math.min(1.2, 0.3 * (S.falls ?? 0)) : 0) }; this.met.clear(); this.lit = this.went = this.fell = false; this.blowN++; this.side = S.R() < 0.5 ? -1 : 1; this.away(); this.go('blow'); S.say('tell', this.tgt, { foe: this, k }) }
  blows(dt) { const S = this.S, b = this.b, t = this.t, T = this.tgt, B = this.bob, left = b.tell - t, W = this.stage.w / 2 - 1.2; if (left < LIT && !this.lit) { this.lit = true; S.say('lit', T, { foe: this, k: this.k }) }
    if (left > (this.k === 'sweep' ? 0.5 : 0.34) && T) { const [u, w] = this.local(T.x + T.vx * 0.12, T.z + T.vz * 0.12); this.aim = [clamp(u, -W, W), clamp(w, 1.8, this.stage.d - 1.6)] }
    if (t >= b.tell && !this.went) { this.went = true; S.say('blow', T, { foe: this, k: this.k, at: [this.x, this.y + 3, this.z] }) }
    if (this.k !== 'swat' && t > b.tell) { if (this.k === 'sweep') { const e = clamp((t - b.tell) / b.dur), [x, z] = this.world(this.side * this.stage.w * (e - 0.5) * 1.15, this.aim[1]); B.x = x; B.z = z; B.y = this.stage.y + 0.25 + 9 * Math.abs(e - 0.5) ** 3 * 8 * 0.2 } else if (t > b.tell + b.at && B.s === 'up') { const [x, z] = this.world(...this.aim); Object.assign(B, { x, y: S.land.floor(x, z, this.stage.y + 1), z, vx: 0, vz: 0, solid: true }); B.go('stuck'); S.say('slam', T, { foe: this, k: this.k, at: [x, B.y + 0.1, z] }) } }
    if (t >= b.tell + b.at && t < b.tell + b.dur) this.lands()
    if (t > b.tell + b.dur + b.stay) { if (++this.i < this.string.length && S.people.some((p) => p.s !== 'down')) { this.tgt = this.pick() ?? T; this.begin() } else { this.away(); this.rests() } } return this.s !== 'blow' || t > b.tell + b.dur ? 0 : left < LIT ? 1 : 0.35 * clamp(t / 0.4) }
  lands() { const S = this.S, b = this.b, D = this.danger, B = this.bob; if (!D) return; for (const p of S.people) { if (this.met.has(p) || p.s === 'down' || p.y > this.stage.y + 2.6 || p.y < this.stage.y - 1.5) continue; if (this.k === 'sweep' ? gap(B, p) > 1.9 : !inside(D, p)) continue
      const f = this.k === 'sweep' ? this.yaw + this.side * Math.PI / 2 : this.k === 'swat' ? this.yaw : this.inward(to(D, p), p), how = S.strike(p, { by: this, dir: [fx(f), fz(f)], push: b.heavy ? 10 : 9, up: b.heavy ? 5 : 2, heavy: b.heavy, power: 1 }); if (!how) continue; this.met.add(p); if (how === 'hurt') p.sore = S.time + 4 } }
  // nobody is thrown over the rim: near it, the blow throws to the side
  inward(a, p) { const c = Math.cos(a - this.yaw); if (c > 0 || this.local(p.x, p.z)[1] > 9) return a; return this.yaw + (Math.sin(a - this.yaw) < 0 ? -1 : 1) * 1.35 }
  // the weight has gone over the rim, and she goes with it
  dragged() { const B = this.bob; if (this.s === 'dead' || this.s === 'open') return; B.go('over'); B.solid = false; this.string = []; this.go('open'); this.open = OPEN + (B.rammed ? 1.1 : 0) + Math.min(0.6, 0.15 * (this.S.falls ?? 0)); B.rammed = false; const [x, z] = this.world(0, 0.35); this.x = x; this.z = z; this.solid = true; this.S.say('drags', this.tgt, { foe: this, at: [B.x, B.y, B.z] }); this.S.say('kneel', this.tgt, { foe: this }) }
  struck(m, h) { if (this.open <= 0) return 'shut'; const S = this.S; this.hp -= h.power * S.force(m); this.sqv = -4; this.last_ = m; const floor = this.full * (this.pins - 1) / 3; if (this.hp <= floor) { this.hp = floor; this.pins--; this.open = 0; this.solid = false; m.stop = 0.14; this.stop = 0.14; for (const p of S.people) if (p.s !== 'down' && p.hp < 3) { p.hp = 3; S.say('mended', p) } S.say('finish', m, { foe: this, at: h.at ?? [this.x, this.y + 1.8, this.z], dir: h.dir }); if (this.pins) this.go('slip'); else { this.go('open'); this.open = 0 } } return 'hit' }
  // thrown back: the weight flies home, a good way towards the rim
  parried(m) { const B = this.bob; if (this.k === 'swat') { this.go('hurt'); return } if (this.k === 'sweep') { this.go('hurt'); this.away(); return } void m; this.pushed = true; B.vx = -fx(this.yaw) * 7; B.vz = -fz(this.yaw) * 7 }
  gains(all) { if (!all || this.chase || this.s === 'dead' || this.s === 'open') return; const f = this.S.falls ?? 0; this.hp = lerp(this.hp, this.full * this.pins / 3, f > 2 ? 0 : 0.3) }
  dies(by, dir) { super.dies(by, dir); this.open = 0; this.bob.solid = false; this.bob.gone = true }
}
