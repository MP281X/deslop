// The Stray, a boat of twelve metres that is a mouth. It drifts with a lamp burning: whoever comes under it is the bait. On its round floor it fights in two halves, first a boat, then capsized and rearing.
// One learns one thing: every phrase of it ends with the bow in the ground. Then it has fallen open for nearly three seconds, white within, and everybody may. Closed it is wood from every side.
import { Foe } from './rules.js'
import { clamp, lerp, hyp, near, wrap, fx, fz, to, gap, ease, spot } from './math.js'
import { inside } from './shape.js'
import { TURNS } from './acts.js'
import { BLOWS as DRAWN, LONG } from '../foes/stray.held.js'
// what the picture gives (tell, dur, shape, up, stuck, sure), and what the rules add. at: so long after the sign it is there. aside: step out of the lane. heavy: throws you further
const MORE = { snap: { at: 0.10 }, sweep: { at: 0.06 }, stamp: { at: 0.10, aside: 1, heavy: 1 }, breach: { at: 0.45, aside: 1, heavy: 1 }, reap: { at: 0.06 }, crash: { at: 0.10, aside: 1, heavy: 1 }, flail: { at: 0.04 } }
export const BLOWS = Object.fromEntries(Object.entries(DRAWN).map(([k, b]) => [k, { ...b, ...MORE[k] }]))
// its phrases, half by half: the first of each list comes first, then they are mixed. side: at whoever stands beside it, front: at whoever stands before it
const ACTS = [{ front: [['stamp'], ['snap', 'stamp'], ['snap', 'snap', 'stamp']], side: [['sweep', 'stamp'], ['sweep', 'snap', 'stamp']] }, { front: [['crash'], ['reap', 'crash'], ['reap', 'flail', 'crash']], side: [['flail', 'crash'], ['flail', 'reap', 'crash']] }, { front: [['snap', 'crash'], ['reap', 'stamp'], ['crash', 'flail', 'crash']], side: [['flail', 'stamp'], ['sweep', 'reap', 'crash']] }]
const strong = (n) => Math.round(100 * (1 + 0.8 * (n - 1))), LIT = 0.42, OPEN = LONG.stuck
export class Stray extends Foe {
  // place: { x, y, z, r: the round floor, water: how high the water lies, or nothing, drifts: [x, z] where it waits }
  constructor(S, place, o = {}) { const [x, z] = place.drifts ?? [place.x, place.z]; super(S, { kind: 'stray', r: 1.35, long: 4.1, h: 3.2, heavy: true, firm: true, boss: true, hp: strong(S.weight) * S.hard, x, y: place.water ?? place.y + 0.85, z, ...o }); Object.assign(this, { at: place, stage: { ...place, w: place.r * 2, d: place.r * 2 }, act: 0, side: 1, move: 'snap', k: 'snap', b: BLOWS.snap, string: [], i: 0, open: 0, met: new Set(), bags: {}, blowN: 0, dives: 0, fought: 0, idle: 1.2, v: 0 }); this.go('drift')
    // it has not forgotten who hurt it most the last time: it comes for them first and more often
    for (const p of S.people) if ((p.scar ?? 0) > (this.hates?.scar ?? 5)) this.hates = p; }
  get face() { return Math.min(2, this.act + 1) } get worn() { return 1 - this.hp / this.full }
  // the lake runs out in its third act, and it swims with it
  get water() { return this.at.water ?? this.at.y + 0.85 }
  get chase() { return this.s === 'drift' }
  get bare() { return this.open > 0 ? clamp(this.open / OPEN) : 0 }
  get wide() { return this.s === 'dead' || this.chase || this.s === 'swim' || this.s === 'lurk' ? 0 : lerp(5.5, this.at.r * 0.75, clamp(this.hp / this.full)) }
  get attacks() { return this.s === 'blow' && this.t < this.b.tell + this.b.dur } set attacks(v) { void v }
  can() { return this.open > 0 }
  // the lamp goes round once, from its right over the back to where it began: it meets each at their own moment
  meets(p) { return ((wrap(to(this, p) - this.yaw) + 1.5) % 6.283 + 6.283) % 6.283 / 6.283 }
  eta(m) { return this.s === 'blow' ? this.b.tell + (this.move === 'flail' && m ? Math.max(0, this.meets(m) - 0.05) * this.b.dur : this.b.at) - this.t : 9 }
  get danger() { const b = this.b, T = b.shape, left = b.tell - this.t; if (this.s !== 'blow' || this.t > b.tell + b.dur || this.move === 'breach' && !this.fixed) return null; return { k: T.k, w: T.w, a: T.a ?? 0, l: T.l, x: this.x, y: this.y, z: this.z, yaw: this.yaw + (T.turn ?? 0) * this.side, fill: this.move === 'breach' ? clamp(1 - left / 0.85) : clamp(this.t / (b.tell + b.at)), hot: this.t > b.tell + b.at - 0.1 } }
  keep(x, z, m = 0) { const A = this.at, d = hyp(x - A.x, z - A.z), q = Math.min(1, (A.r - m) / (d || 1)); return [A.x + (x - A.x) * q, A.z + (z - A.z) * q] }
  on(p) { return hyp(p.x - this.at.x, p.z - this.at.z) < this.at.r + (this.s === 'lurk' ? 0.5 : 5) && Math.abs(p.y - this.at.y) < 7 }
  // whoever swims in the ring is let alone, and it stays down until somebody stands on the floor
  wins(m) { return this.s !== 'drift' && hyp(m.x - this.at.x, m.z - this.at.z) > this.at.r - 1 && hyp(m.x - this.at.x, m.z - this.at.z) < 46 ? { x: this.at.x, z: this.at.z } : null }
  pick() { let q = null, best = 1e9; for (const p of this.S.people) { if (p.s === 'down' || p.s === 'taken' || !this.on(p)) continue; const d = gap(this, p) + (p === this.tgt ? 5 : 0) + (p.sore > this.S.time ? 7 : 0) - (p === this.hates ? 6 : 0); if (d < best) { best = d; q = p } } return q }
  turn(a, k, dt) { const d = clamp(wrap(a - this.yaw), -k * dt, k * dt); this.yaw += d }
  ahead(v, dt) { this.v += (v - this.v) * near(5, dt); [this.x, this.z] = this.keep(this.x + fx(this.yaw) * this.v * dt, this.z + fz(this.yaw) * this.v * dt, 5) }
  step(dt) { const S = this.S, s = this.s; this.vx = this.vz = 0; let red = 0; if (s === 'dead') { this.red *= 1 - near(4, dt); return } if (this.open > 0) this.open -= dt; if (s !== 'drift') this.fought += dt
    const T = this.tgt, d = T ? gap(this, T) : 99, a = T ? to(this, T) : this.yaw
    if (s === 'drift') { this.solid = true; const m = S.nearest(this, 64, true); /* or somebody ran past it and stands on its floor */ this.wait = m && (gap(this, m) < 13 || hyp(m.x - this.at.x, m.z - this.at.z) < this.at.r - 4) ? (this.wait ?? 0) + dt : 0; if (m && gap(m, spot(this, m)) < 3.4) this.wakes(m); else if (this.wait > 5) { this.tgt = m; S.say('sees', m, { foe: this }); this.sinks() } }
    else if (s === 'sees') { if (T) this.turn(a, 1.6, dt); if (this.t > LONG.sees) this.rests(0.2) }
    else if (s === 'idle') { this.settles(dt); if (!T || !this.on(T) || T.s === 'down' || T.s === 'taken') { this.tgt = this.pick(); if (!this.tgt) { this.t = 0; this.v *= 1 - near(4, dt); if ((this.alone = (this.alone ?? 0) + dt) > 4) { this.alone = 0; this.sinks() } return } } this.alone = 0
      this.turn(a, 1.3, dt); this.ahead(d > 9 ? 3.4 : d < 5 ? -1.6 : 0, dt); if (this.t > this.idle && (d < 14 || this.t > this.idle + 1.4)) this.starts() }
    else if (s === 'blow') red = this.blows(dt, T, a, d)
    else if (s === 'swim') { this.solid = false; const [x, z] = this.out, w = Math.atan2(x - this.x, z - this.z); this.y = lerp(this.y, this.water - (this.t > 0.5 ? 3.2 : 0.4), near(4, dt)); this.turn(w, 3, dt); this.v += (11 - this.v) * near(4, dt); this.x += fx(this.yaw) * this.v * dt; this.z += fz(this.yaw) * this.v * dt; if (hyp(x - this.x, z - this.z) < 2.5 || this.t > 4) this.go('lurk') }
    else if (s === 'lurk') { this.solid = false; this.y = lerp(this.y, this.water - 3.2, near(4, dt)); const A = this.at, w = Math.atan2(this.x - A.x, this.z - A.z) + 0.16 * this.side * dt, R = this.at.r + 5; this.x = A.x + fx(w) * R; this.z = A.z + fz(w) * R; this.v = 3; this.turn(w + 1.57 * this.side, 2, dt); if (this.t > 2.6) { this.tgt = this.pick(); if (this.tgt) { this.string = ['breach']; this.i = 0; this.begin() } } }
    else if (s === 'spent') { this.v = 0; if (this.t > 0.6) this.rests() }
    else if (s === 'stuck') { this.v = 0; if (this.t > OPEN) { this.open = 0; this.rests() } }
    else if (s === 'hurt') { if (this.t > LONG.hurt) { this.go('stuck'); this.t = 0.9; this.open = OPEN - 0.9; this.S.say('stuck', T, { foe: this }) } }
    else if (s === 'turn') { this.v = 0; if (this.t > LONG.turn) { S.say('act', null, { foe: this, n: this.act }); this.rests(0.5) } }
    this.red += (red - this.red) * near(16, dt) }
  settles(dt) { this.solid = true; const g = this.S.land.floor(this.x, this.z, this.at.y + 0.5); this.y = lerp(this.y, Math.max(g, this.at.y - 0.3), near(9, dt)) }
  wakes(m) { const H = this.hates; for (const p of this.S.people) p.scar = 0; if (H && H.s !== 'down') { m = H; this.S.say('reads', m, { foe: this }) } this.tgt = m; this.S.say('sees', m, { foe: this, bait: true }); this.S.say('begin', m, { foe: this }); this.y = this.at.water !== undefined && !this.near_() ? this.y : this.at.y; if (this.near_()) { this.string = ['snap', 'stamp']; this.i = 0; this.begin() } else this.sinks() }
  near_() { return hyp(this.x - this.at.x, this.z - this.at.z) < this.at.r - 4 }
  // down into the deep, out to the edge, round a little: only a lamp and ten posts are to be seen
  sinks() { const A = this.at, w = Math.atan2(this.x - A.x, this.z - A.z), R = A.r + 5; if (this.s === 'drift' && this.fought === 0) this.S.say('begin', this.tgt, { foe: this }); this.out = [A.x + fx(w) * R, A.z + fz(w) * R]; this.dives++; this.side = this.S.R() < 0.5 ? -1 : 1; this.last = this.S.time; this.go('swim'); this.S.say('dives', null, { foe: this, at: [this.x, this.water, this.z] }) }
  rests(idle) { this.go('idle'); this.idle = idle ?? [0.8, 0.55, 0.42][this.act] * (0.8 + 0.4 * this.S.R()) / (1 + 0.12 * (this.S.crew.length - 1)) }
  starts() { const S = this.S, T = this.tgt, q = Math.abs(wrap(to(this, T) - this.yaw)), key = q > 0.95 ? 'side' : 'front', n = this.act; if (S.time - (this.last ?? -9) > [14, 13, 11][n]) { this.sinks(); return } if (S.o.only) this.string = S.o.only.split('+'); else { const L = ACTS[n][key], B = (this.bags[key + n] ??= { L: L.map((_, i) => i).reverse(), first: true }); if (!B.L.length) B.L = L.map((_, i) => i).sort(() => S.R() - 0.5); this.string = L[B.L.pop()].slice() } this.i = 0; this.begin() }
  begin() { const S = this.S, T = this.tgt, k = (this.k = this.move = this.string[this.i]), b = BLOWS[k]; this.b = { ...b, tell: Math.max(this.i ? 0.66 : 0.8, b.tell * [1.12, 1, 0.92][this.act] * S.ease * (this.i ? 0.85 : 1)) }; this.side = T && wrap(to(this, T) - this.yaw) < 0 ? -1 : 1; this.met.clear(); this.lit = this.went = this.fell = this.fixed = false; this.open = 0; this.blowN++; this.v = 0; this.go('blow'); S.say('tell', T, { foe: this, k }) }
  blows(dt, T, a, d) { const S = this.S, b = this.b, t = this.t, left = b.tell - t; if (left < LIT && !this.lit) { this.lit = true; S.say('lit', T, { foe: this, k: this.k }) }
    if (this.move === 'breach') { // the wave runs at you, stops where it will rise, and then the place is drawn
      if (left > 0.85 && T) { this.solid = false; this.yaw = a; const [x, z] = this.keep(T.x - fx(a) * 3.6, T.z - fz(a) * 3.6, 4), k = clamp(dt / Math.max(0.02, left - 0.8)); this.x += (x - this.x) * Math.min(1, k * 1.6); this.z += (z - this.z) * Math.min(1, k * 1.6); this.y = lerp(this.y, this.at.y, near(3, dt)); if (!this.wave) { this.wave = true; S.say('wave', T, { foe: this }) } } else { if (!this.fixed) { this.fixed = true; this.wave = false } this.y = lerp(this.y, this.at.y, near(9, dt)) } this.solid = left < 0 }
    else { this.settles(dt); if (left > (b.aside ? 0.55 : 0.35)) { this.turn(this.b.shape.turn ? this.yaw : a, this.i ? 1.9 : 1.5, dt); if (d > 10 && !this.b.shape.turn) this.ahead(4.5, dt); else this.v *= 1 - near(6, dt) } else this.v = 0 }
    if (t >= b.tell && !this.went) { this.went = true; S.say('blow', T, { foe: this, k: this.k, at: [this.x, this.y, this.z] }) } if (t >= b.tell + b.at && t < b.tell + b.dur) this.lands()
    if (t > b.tell + b.dur + (b.stuck ? 0.12 : 0.34)) { if (++this.i < this.string.length && S.people.some((p) => p.s !== 'down')) { if (!T || T.s === 'down') this.tgt = this.pick() ?? T; this.begin() } else if (b.stuck) { this.go('stuck'); const kind = Math.min(0.4, (S.falls ?? 0) * 0.1); this.t = -kind; this.open = OPEN - 0.25 + kind; S.say('stuck', T, { foe: this }) } else this.go('spent') } return this.s === 'blow' ? left < LIT ? 1 : 0.35 * clamp(t / 0.4) : 0 }
  lands() { const S = this.S, b = this.b, D = this.danger; if (!D) return; if (!this.fell && b.stuck) { this.fell = true; S.say('slam', this.tgt, { foe: this, k: this.k, at: [this.x + fx(this.yaw) * 8, this.at.y + 0.1, this.z + fz(this.yaw) * 8] }) }
    for (const p of S.people) { if (this.met.has(p) || p.s === 'down' || p.y > this.y + (b.up ?? 3.4) || p.y < this.y - 2 || !inside(D, p) || this.move === 'flail' && Math.abs(this.meets(p) - (this.t - b.tell) / b.dur) > 0.05) continue; const f = spot(this, p), w = b.shape.turn ? this.yaw - 1.57 * this.side + (wrap(to(this, p) - this.yaw) * this.side > 1.57 ? 3.14 : 0) : b.shape.k === 'lane' ? this.yaw + (Math.sin(to(this, p) - this.yaw) < 0 ? -0.9 : 0.9) : to(f, p), how = S.strike(p, { by: this, dir: [fx(w), fz(w)], push: b.heavy ? 11 : 8.5, up: b.heavy ? 5.5 : 2.5, heavy: b.heavy, sure: b.sure, power: 1 }); if (!how) continue; this.met.add(p); if (how === 'hurt') p.sore = S.time + 4; if (how === 'parry') return } }
  // ---- what is done to it
  struck(m, h) { if (this.chase) { this.wakes(m); return 'shut' } if (this.open <= 0) return 'shut'; this.hurts(m, h.power, h); return 'hit' }
  hurts(m, n, h) { const S = this.S; m.scar = (m.scar ?? 0) + n; this.hp -= n * S.force(m); this.sqv = -5; this.flinch = [h.dir[0], h.dir[1], S.time]; if (TURNS[this.act] !== undefined && this.hp <= this.full * TURNS[this.act]) { this.hp = this.full * TURNS[this.act]; for (const p of S.people) if (p.s !== 'down' && p.hp < 3) { p.hp = 3; S.say('mended', p) } this.open = 0; this.string = []; m.stop = 0.14; this.stop = 0.16; S.say('finish', m, { foe: this, at: h.at ?? [this.x, this.y + 1.5, this.z], dir: h.dir }); this.act++; this.go('turn'); return } if (this.hp <= 0) this.dies(m, h.dir) }
  // somebody with the weight has come down on its deck: the bow goes under and it lies open, not longer than after its own blow and not again at once
  weighs(m) { if (this.chase || this.open > 0 || this.s === 'dead' || this.s === 'turn' || this.S.time < (this.dry ?? 0)) return; this.dry = this.S.time + 11; this.string = []; this.go('stuck'); this.t = 0.4; this.open = OPEN - 0.65; this.S.say('stuck', m, { foe: this }) }
  // cut back, its jaw flies open and it falls
  parried(m) { this.string = []; this.go('hurt'); this.open = LONG.hurt; this.hurts(m, 3, { dir: [-fx(this.yaw), -fz(this.yaw)] }); this.stop = 0.1 }
  gains(all) { if (!all || this.chase || this.s === 'dead') return; const top = this.full * (TURNS[this.act - 1] ?? 1), f = this.S.falls ?? 0; this.hp = lerp(this.hp, top, f > 6 ? 0.3 : 0.4 / (1 + f * 0.6)); this.string = []; this.open = 0; if (this.s !== 'turn') this.rests(1.6) }
  dies(by, dir) { super.dies(by, dir); this.open = 0 }
}
void ease
