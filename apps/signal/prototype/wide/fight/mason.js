// The Mason, a gate as high as a house that got up. Three red stones hold it together, and none is reached like the one before.
// What wins: climb it. The knee comes down to you when its fist is stuck. The fist is the way up to the shoulder. The keystone sits over the arch, and its back is a stair whenever it sits down.
// No stone goes at one try, however many cut: hurt, it saves it (pulls). The keystone has an eye and a lid, and shuts three times. The jolt when it drops shakes the lid open: whoever has jumped and landed on it again strikes first
// Friends share the work: whoever cuts the hand on the ground holds it down, and the others go up. It shakes off whoever rides: jump when it drops
import { Foe } from './rules.js'
import { clamp, lerp, hyp, near, wrap, fx, fz, to, gap } from './math.js'
import { inside } from './shape.js'
import { SEATS } from './mason.seats.js'
import { ACTS as LESS } from '../foes/mason.seats2.js'
export const K = 5
export const BLOWS = {
  slam: { tell: 1.3, dur: 0.35, rec: 1.5, at: 0.17, stay: 2.1, aside: 1, heavy: 1, shape: { k: 'disc', l: 3.4 } }, // the fist, and it sticks
  sweep: { tell: 1.25, dur: 0.6, rec: 1.0, at: 0.18, stay: 0, aside: 0, heavy: 1, shape: { k: 'wedge', w: 1.2, a: 0, l: 11.5 } }, // along the ground, before it
  throw: { tell: 1.35, dur: 0.75, rec: 1.4, at: 0.7, stay: 0, aside: 1, heavy: 1, shape: { k: 'disc', l: 2.8 } }, // the stone in its tongs, at whoever is far away
  sit: { tell: 1.25, dur: 0.35, rec: 1.3, at: 0.27, stay: 2.4, up: 1, heavy: 1, shape: { k: 'disc', l: 7.4 } }, // the whole gate comes down. Under the arch nothing happens
}
const ACTS = [[['slam'], ['sweep', 'slam'], ['slam', 'slam']], [['slam'], ['sit', 'slam'], ['sweep', 'slam']], [['sit'], ['slam', 'sit'], ['sweep', 'sit']]]
const PULLS = [2, 2, 4] // how many times it must be got at
const strong = (n, out = 0) => Math.round([10, 10, 12][out] * (1 + 0.32 * (n - 1))), LIT = 0.42, LONG = { rise: 3.4, open: 3, hurt: 0.8 }, HELD = 3.6
// a red stone, or a hand that lies on the ground
export class Part extends Foe {
  constructor(S, of, i) { super(S, { kind: i < 3 ? 'red' : 'hand', r: i < 3 ? 1.15 : 1.7, h: i === 2 ? 5.4 : i < 3 ? 3.8 : 3.2, heavy: true, firm: true, hp: 1, solid: false, ghost: true }); this.of = of; this.i = i; this.go('on') }
  get wide() { return 0 }
  can(m) { const O = this.of; return this.i < 3 ? O.out === this.i && !O.lid && m.y > this.y - 2 && m.y < this.y + this.h + 1 : O.stuck_ && O.out > 0 && !O.rides(m) }
  get bare() { return 0 } wins(m) { return this.of.wins(m) }
  struck(m, h) { return this.i < 3 ? this.of.cutAt(this, m, h) : this.of.holds_(this, m, h) }
  parried() {}
  step() { const O = this.of, [x, y, z] = O.seat(this.i); this.x = x; this.z = z; this.y = y - (this.i === 2 ? 1.6 : this.i < 3 ? 1.2 : 1.6); this.yaw = O.yaw; const live = O.s !== 'dead' && O.s !== 'sleep' && O.s !== 'rise'; this.solid = live && (this.i < 3 ? O.out === this.i : O.stuck_ && O.out > 0 && this.i === (O.k === 'slam' && O.side < 0 ? 4 : 3)) }
}
export class Mason extends Foe {
  // place: { x, y, z, r: the level ground, yaw }
  constructor(S, place, o = {}) { super(S, { kind: 'mason', r: 5.5, h: 14, heavy: true, firm: true, boss: true, solid: false, ghost: true, x: place.x, y: place.y, z: place.z, yaw: place.yaw ?? 0, hp: 3, ...o }); Object.assign(this, { at: place, stage: { ...place, w: place.r * 2, d: place.r * 2 }, out: 0, side: 1, k: 'slam', b: BLOWS.slam, string: [], i: 0, met: new Set(), bags: {}, blowN: 0, idle: 1, v: 0, held: 0, u: 0, up_: 0, left: strong(1), stone: strong(1), shaken: 0 }); this.parts = [0, 1, 2, 3, 4].map((i) => new Part(S, this, i)); S.foes.push(...this.parts); this.go('sleep') }
  get chase() { return this.s === 'sleep' } get holds() { return this.chase || this.s === 'dead' && this.t > 5 ? 0 : 30 } get act() { return this.out } get worn() { return (this.out + 1 - this.left / this.stone) / 3 }
  // so long as it lies there: a fist in the ground, or the whole gate
  get stuck_() { return this.s === 'open' || this.s === 'blow' && (this.k === 'slam' || this.k === 'sit') && this.t > this.b.tell + this.b.dur && this.t < this.b.tell + this.b.dur + this.b.stay + this.held }
  get bare() { return this.s === 'open' ? clamp(1 - this.t / LONG.open) : this.stuck_ ? clamp((this.b.tell + this.b.dur + this.b.stay + this.held - this.t) / this.b.stay) : 0 } can() { return false }
  get wide() { return this.s === 'dead' || this.chase ? 0 : lerp(8, this.stage.r, clamp(1 - this.worn)) }
  get attacks() { return this.s === 'blow' && this.t < this.b.tell + this.b.dur } set attacks(v) { void v }
  eta() { return this.s === 'blow' ? this.b.tell + this.b.at - this.t : 9 }
  local(p) { const X = p.x - this.x, Z = p.z - this.z, c = fz(this.yaw), s = fx(this.yaw); return [X * c - Z * s, (p.y ?? this.y) - this.y, X * s + Z * c] }
  world(a, h, c) { return [this.x + a * fz(this.yaw) + c * fx(this.yaw), this.y + h, this.z - a * fx(this.yaw) + c * fz(this.yaw)] }
  // how far its move is: 0 to 1 the warning, to 2 the blow, to 3 back. While it sticks, it waits a little after 2
  get m() { const b = this.b, t = this.t; if (this.s !== 'blow') return 3 * clamp(t / (LONG[this.s] ?? 1)); if (t < b.tell) return t / b.tell; const u = t - b.tell - b.dur; if (u < 0) return 1 + (t - b.tell) / b.dur; const w = b.stay + this.held; return u < w ? 2 + 0.32 * u / w : 2 + clamp(b.stay ? 0.32 + 0.68 * (u - w) / b.rec : u / b.rec) }
  // for the figure: the same moment, in its own time
  get shown() { const b = this.b, m = this.m; return this.s !== 'blow' ? this.t : m < 1 ? m * b.tell : m < 2 ? b.tell + (m - 1) * b.dur : b.tell + b.dur + (m - 2) * b.rec }
  row() { const n = this.s === 'blow' ? this.k : this.s === 'walk' ? 'idle' : this.s, H = this.out > 1 ? LESS[2] : null /* the second stone holds arm and legs: with it they fall */, L = H ? H[n] ?? H.idle : SEATS[n + (this.side < 0 ? '-' : '')] ?? SEATS[n] ?? SEATS.idle; if (L.length === 1) return L[0]; const q = clamp(this.m * 4, 0, 12), i = Math.min(11, q | 0), k = q - i; return L[i].map((v, j) => lerp(v, L[i + 1][j], k)) }
  seat(i) { const n = this.now ?? this.row(); return this.world(n[i * 3] * K, n[i * 3 + 1] * K, n[i * 3 + 2] * K) }
  // whoever hangs on it or stands on it
  rides(p) { return p.s !== 'down' && p.s !== 'glide' && p.y > this.y + 2.6 && (p.ground || p.s === 'climb' || p.s === 'over' || p.s === 'cut' || p.s === 'air' && p.vy > -14) && gap(this, p) < 11.5 }
  on(p) { return hyp(p.x - this.at.x, p.z - this.at.z) < this.at.r + 5 && p.y > this.at.y - 4 && p.y < this.at.y + 26 }
  pick() { let q = null, best = 1e9; for (const p of this.S.people) { if (p.s === 'down' || p.s === 'taken' || !this.on(p)) continue; const d = Math.abs(gap(this, p) - 9) + (this.rides(p) ? 9 : 0) + (p === this.tgt ? 4 : 0) + (p.sore > this.S.time ? 7 : 0); if (d < best) { best = d; q = p } } return q }
  // the lens while the fist comes down and lies there, for whoever stands before it: so far back and so low that hand, knee and red stone are one picture. eye.js asks
  lens(m) { return !this.rides(m) && (this.s === 'open' || this.s === 'blow' && this.k === 'slam') ? 13 : 0 }
  // where somebody who has understood goes now. climb: and up from there
  wins(m) { if (this.chase || this.s === 'dead' || this.s === 'rise') return null; const O = this.out, at = ([x, , z]) => ({ x, z }), R = this.rides(m); if (O === 0) { if (this.stuck_) { const n = this.now ?? this.row(); return at(this.world(n[0] * K - 0.4, 0, n[2] * K + 2.2)) } return null }
    const up = (i) => { const [x, y, z] = this.seat(i); return { x, y, z, up: true } }; const q = this.local(m), top = (n) => { const [x, y, z] = this.world(...n); return { x, y, z, up: true } }; /* under the arch there is no way up: out to the back first */ if (O === 2 && Math.abs(q[0]) < 2.5 && Math.abs(q[2]) < 2.6 && m.y < this.seat(2)[1] - 1.5 && !(this.k === 'sit' && this.attacks)) return at(this.world(q[0] < 0 ? -1.2 : 1.2, 0, -4.6)); if (R) return O === 2 && q[2] < 1 && m.y < this.seat(2)[1] + 0.6 ? { ...top([clamp(q[0], -3, 3), 99, 0]) } : up(O); if (O === 2 && !this.attacks) return top([q[0] < 0 ? -3.6 : 3.6, 99, this.k === 'sit' && this.stuck_ ? -3 : -0.8]); if (!this.stuck_) return null; if (m.mate && m.id % 2) return at(this.seat(this.k === 'slam' && this.side < 0 ? 4 : 3)); const h = this.side < 0 && this.k === 'slam' ? 4 : 3, F = this.seat(h); return this.local(m)[1] > 1.5 || gap(m, { x: F[0], z: F[2] }) < 2.2 ? up(O) : { ...up(h), y: 99 } }
  step(dt) { const S = this.S, s = this.s; let red = 0; this.vx = this.vz = 0; this.v = 0; if (s === 'dead') { this.red *= 1 - near(4, dt); return } const T = this.tgt, d = T ? gap(this, T) : 99, a = T ? to(this, T) : this.yaw
    if (s === 'sleep') { const m = S.people.find((p) => p.s !== 'down' && !(p.rival && !p.ally) && this.on(p) && gap(this, p) < 14); if (m) { this.tgt = m; this.left = this.stone = strong(S.crew.length, this.out) * S.hard; this.since = S.time; this.falls0 = S.falls ?? 0; S.say('sees', m, { foe: this }); this.go('rise') } }
    else if (s === 'rise') { if (this.t > LONG.rise) { S.say('begin', T, { foe: this }); this.rests(0.3) } }
    else if (s === 'idle' || s === 'walk') { if (!T || !this.on(T) || T.s === 'down') this.tgt = this.pick(); if (!this.tgt) this.t = Math.min(this.t, 0.3); else { const ride = this.rides(this.tgt); if (!ride) { this.turn(a, 0.9, dt); this.goes(d - 11.5, a, 3.2, dt) } if (this.t > this.idle) this.starts() } }
    else if (s === 'blow') red = this.blows(dt, T, a, d)
    else if (s === 'open') { if (this.t > LONG.open) { S.say('act', null, { foe: this, n: this.out }); this.rests(0.4) } }
    else if (s === 'hurt' && this.t > LONG.hurt) this.rests(0.4)
    // somebody rides on it: it lets them for a while
    const up = S.people.some((p) => this.rides(p)); this.up_ = up ? this.up_ + dt : Math.max(0, this.up_ - dt * 0.5)
    const n = this.row(), k = near(16, dt); this.now = this.now ? this.now.map((v, i) => v + (n[i] - v) * k) : n; for (const p of this.parts) p.step(dt)
    this.red += (red - this.red) * near(16, dt) }
  turn(a, k, dt) { this.yaw += clamp(wrap(a - this.yaw), -k * dt, k * dt) }
  // it walks where it looks, and stays on its level ground
  goes(far, a, v, dt) { if (Math.abs(far) < 1.2) return; const w = Math.min(v, Math.abs(far) * 1.4) * Math.sign(far), x = this.x + fx(a) * w * dt, z = this.z + fz(a) * w * dt, r = hyp(x - this.at.x, z - this.at.z), q = Math.min(1, (this.at.r - 6) / (r || 1)); const X = this.at.x + (x - this.at.x) * q, Z = this.at.z + (z - this.at.z) * q; this.vx = (X - this.x) / dt; this.vz = (Z - this.z) / dt; this.v = hyp(this.vx, this.vz); this.x = X; this.z = Z }
  rests(idle) { this.go('idle'); this.idle = idle ?? [1.0, 0.85, 0.7][this.out] * (0.8 + 0.4 * this.S.R()) / (1 + 0.1 * (this.S.crew.length - 1)) }
  starts() { const S = this.S, T = this.tgt, n = Math.min(2, this.out), d = gap(this, T), under = !this.rides(T) && d < 5.5; if (S.o.only) this.string = S.o.only.split('+'); else if (this.up_ > 3.4 || under && this.lastK !== 'sit') { this.string = ['sit']; this.up_ = 0 } else if (d > 15 && this.lastK !== 'throw') this.string = ['throw']; else { const L = ACTS[n], Q = (this.bags[n] ??= L.map((_, i) => i).reverse()); if (!Q.length) Q.push(...L.map((_, i) => i).sort(() => S.R() - 0.5)); this.string = L[Q.pop()].slice() } this.i = 0; this.begin() }
  begin() { const S = this.S, T = this.tgt, k = (this.k = this.lastK = this.string[this.i]), b = BLOWS[k]; this.b = { ...b, tell: Math.max(0.95, b.tell * [1.1, 1, 0.94][Math.min(2, this.out)] * S.ease * (this.i ? 0.9 : 1)), stay: b.stay + (b.stay ? Math.min(1.2, 0.3 * (S.falls ?? 0)) : 0) }; this.held = 0; this.met.clear(); this.lit = this.went = this.fell = false; this.blowN++; const q = T ? this.local(T)[0] : 1
    this.side = this.out > 1 ? -1 : this.out === 0 && k === 'slam' ? 1 : q < 0 ? -1 : 1; this.mark = null; this.go('blow'); S.say('tell', T, { foe: this, k }) }
  // the fist comes down 10 m away, a little to the side
  fist() { return [this.side * 6.1, 8.1] }
  get danger() { const b = this.b, T = b.shape; if (this.s !== 'blow' || this.t > b.tell + b.dur) return null; const o = { ...T, y: this.y, yaw: this.yaw, x: this.x, z: this.z, fill: clamp(this.t / (b.tell + b.at)), hot: this.t > b.tell + b.at - 0.1 }; if (this.k === 'slam') { const [a, c] = this.fist(), [x, , z] = this.world(a, 0, c); return { ...o, x, z } } if (this.k === 'throw') { if (!this.mark) return null; return { ...o, x: this.mark[0], z: this.mark[1], y: this.mark[2] } } return o }
  blows(dt, T, a, d) { const S = this.S, b = this.b, t = this.t, left = b.tell - t; if (this.lid && this.blowN >= this.lid && (this.out === 0 || this.k === 'sit') && left < -b.at) { this.lid = 0; S.say('looks', T, { foe: this, at: this.seat(this.out) }) } if (left < LIT && !this.lit) { this.lit = true; S.say('lit', T, { foe: this, k: this.k }) }
    if (left > 0.36 && T && !this.rides(T)) { if (this.k === 'slam') { this.turn(a - this.side * 0.645, 1.5, dt); this.goes(d - 12.3, a, 3.4, dt) } else if (this.k === 'sweep') { this.turn(a, 1.3, dt); this.goes(d - 8, a, 3, dt) } else if (this.k === 'throw') this.turn(a, 1.3, dt) }
    if (this.k === 'throw' && T && left > 0.05) this.mark = [T.x + T.vx * 0.3, T.z + T.vz * 0.3, S.land.floor(T.x, T.z, T.y + 0.5)]
    if (t >= b.tell && !this.went) { this.went = true; S.say('blow', T, { foe: this, k: this.k, at: this.world(0, 5, 4) }) }
    if (this.k === 'throw') { const q = clamp((t - b.tell - 0.45 * b.dur) / (b.at - 0.45 * b.dur)); if (q > 0 && q < 1 && this.mark) { this.from ??= this.seat(4); const F = this.from, M = this.mark; this.fly = [lerp(F[0], M[0], q), lerp(F[1], M[2] + 1, q) + 5 * q * (1 - q), lerp(F[2], M[1], q)] } else { this.from = null; if (q >= 1 || q <= 0) this.fly = null } }
    if (t >= b.tell + b.at && !this.fell) { this.fell = true; const D = this.danger; if (this.k !== 'sweep' && D) S.say('slam', T, { foe: this, k: this.k, at: [D.x, D.y + 0.1, D.z] }) }
    if (t >= b.tell + b.at && t < b.tell + b.dur + 0.02) this.lands()
    const end = b.tell + b.dur + (b.stay ? b.stay + this.held + b.rec * 0.9 : b.rec * 0.7); if (t > end) { if (++this.i < this.string.length && S.people.some((p) => p.s !== 'down')) { this.tgt = this.pick() ?? T; this.begin() } else this.rests() } return this.s !== 'blow' || t > b.tell + b.dur ? 0 : left < LIT ? 1 : 0.35 * clamp(t / 0.4) }
  lands() { const S = this.S, b = this.b, D = this.danger; if (!D) return; for (const p of S.people) { if (this.met.has(p) || p.s === 'down') continue; const L = this.local(p); if (this.k === 'sit') { if (this.rides(p)) { this.met.add(p); if (p.ground || p.s === 'climb' && this.out < 2) this.shakes(p); continue } if (Math.abs(L[0]) < 2.1 && Math.abs(L[2]) < 2.6 || L[1] > 3) continue } else if (this.rides(p)) continue
      if (L[1] > (this.k === 'sweep' ? 3.6 : 3) && this.k !== 'throw' || !inside(D, p) || this.k === 'throw' && Math.abs(p.y - D.y) > 2.5) continue
      const f = this.k === 'sweep' ? this.yaw - this.side * 1.2 : to(D, p), how = S.strike(p, { by: this, dir: [fx(f), fz(f)], push: 10, up: 5, heavy: b.heavy, power: 1 }); if (!how) continue; this.met.add(p); if (how === 'hurt') p.sore = S.time + 4 } }
  // it drops with whoever is on its back, and throws them off: whoever has jumped lands on it again. Thrown off costs nothing but the way up
  shakes(p) { if (this.S.finds?.has(p, 'claw')) { this.S.say('clings', p, { foe: this, at: [p.x, p.y + 1, p.z] }); return } const a = to(this, p), q = gap(this, p) > 0.5 ? a : this.yaw + Math.PI; p.vx = fx(q) * 9; p.vz = fz(q) * 9; p.vy = 9; p.ground = false; p.on = null; p.tossed = 0.6; this.S.go(p, 'air'); this.S.say('shaken', p, { foe: this, at: [p.x, p.y, p.z] }) }
  // ---- what is done to it
  cutAt(P, m, h) { if (P.i !== this.out || this.s === 'dead' || this.chase || this.lid) return 'shut'; const S = this.S; this.left -= h.power * S.force(m) * (1 + clamp((S.time - (this.since ?? S.time) - 35) / 25, 0, 2)); /* a stone that has held for long comes loose by itself */ const n = Math.max(1, PULLS[P.i] - (S.falls ?? 0) + (this.falls0 ?? 0)); /* whoever has fallen here gets it easier */ if (this.left > 0 && (this.lids ?? 0) < n - 1 && this.left < this.stone * (1 - ((this.lids ?? 0) + 1) / n)) this.pulls(P, m); if (this.left > 0) return 'hit'; for (const p of S.people) if (p.s !== 'down' && p.hp < 3) { p.hp = 3; S.say('mended', p) } m.stop = 0.14; this.stop = 0.14; const at = this.seat(P.i); S.say('finish', m, { foe: this, at, dir: h.dir }); this.out++; this.string = []; this.held = 0; if (this.out > 2) { this.dies(m, h.dir); return 'hit' } this.left = this.stone = strong(S.crew.length, this.out) * S.hard; this.lids = this.lid = 0; this.since = S.time; this.go('open'); S.say('kneel', m, { foe: this }); return 'hit' }
  // hurt, it saves the stone, however many cut at it: the knee pulls its fist out and stands up. Shoulder and keystone shut, and the whole gate drops next: the jolt opens them, for whoever has jumped
  pulls(P, m) { this.lids = (this.lids ?? 0) + 1; this.lid = this.blowN + 1; this.S.say('lid', m, { foe: this, at: this.seat(P.i) }); this.string = []; if (P.i < 2) { this.up_ = P.i ? 9 : 0; if (this.s === 'open') this.rests(0.3); else if (this.stuck_) { this.held = 0; this.t = Math.max(this.t, this.b.tell + this.b.dur + this.b.stay) } } }
  // whoever cuts the hand on the ground keeps it there
  holds_(P, m, h) { const q = Math.min(HELD - this.held, 0.3 * h.power); if (this.s === 'blow' && q > 0) { this.held += q; this.S.say('knock', m, { foe: P, big: h.power > 1.5 }) } else if (this.s === 'open') this.t = Math.max(0.3, this.t - 0.15 * h.power); return 'hit' }
  parried() { if (this.k === 'slam') { this.held = Math.max(this.held, 1.4); return } this.string = []; this.fly = null; this.go('hurt') }
  gains(all) { if (!all || this.chase || this.s === 'dead') return; this.left = lerp(this.left, this.stone, (this.S.falls ?? 0) > 2 ? 0 : 0.4); this.up_ = 0 }
  dies(by, dir) { super.dies(by, dir); this.fly = null; for (const p of this.parts) { p.solid = false; p.gone = true } }
}
