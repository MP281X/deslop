// The small enemies, each with one thing to understand about it
import { Foe } from './rules.js'
import { inside } from './shape.js'
import { clamp, lerp, hyp, near, wrap, fx, fz, to, gap } from './math.js'
// a blot of ink. It hops round into your sight, crouches, goes red and leaps where you stand. Roll through it, cut it back, or step aside: then it lies flat for a moment
export class Blot extends Foe {
  constructor(S, o) { super(S, { kind: 'blot', r: 0.44, h: 0.80, hp: 6, ...o }); this.wake = S.R() * 0.6 }
  step(dt) {
    const S = this.S, m = S.nearest(this, this.awake ? 18 : 11), d = m ? gap(this, m) : 99, a = m ? to(this, m) : this.yaw, turn = (k) => (this.yaw += wrap(a - this.yaw) * near(k, dt)), slow = (k) => { this.vx *= 1 - near(k, dt); this.vz *= 1 - near(k, dt) }; let red = 0; this.awake = !!m; this.attacks = false; const s = this.s
    if (s === 'dead') { if (this.t > 0.5) this.gone = true; return }
    if (s === 'wait') { slow(9); if (this.ground) { if (m) turn(6); if (this.t > (m ? 0.55 + this.wake : 1.4)) { const sees = m && Math.abs(wrap(to(m, this) - (m.eye ?? m.yaw))) < 0.95, late = (this.tries ?? 0) > 2; if (m && d < 3.1 && (sees || late) && Math.abs(m.y - this.y) < 1.6 && S.turn(this)) { this.tries = 0; this.go('tell'); S.say('tell', m, { foe: this }) } else this.hops(m, d, sees) } } }
    else if (s === 'hop') { if (this.ground && this.t > 0.1) { this.go('wait'); this.t = 0.32 - this.wake * 0.3 } }
    else if (s === 'tell') { this.attacks = true; red = 1; slow(12); if (this.t < 0.55) turn(9); if (this.t > 0.16 && this.t < 0.60) { this.vx = -fx(this.yaw) * 1.1; this.vz = -fz(this.yaw) * 1.1 } if (this.t < 0.62) this.far = clamp(d, 1.2, 3.8); this.sq += (-0.36 - this.sq) * near(9, dt); this.sqv = 0; if (this.t > 0.78) { this.go('leap'); this.past = null; this.sqv = 9; const v = this.far / 0.42; this.sx = this.x; this.sz = this.z; this.vx = fx(this.yaw) * v; this.vz = fz(this.yaw) * v; this.vy = 4.6; this.ground = false; this.daring = true; S.say('leap', m, { foe: this }) } }
    else if (s === 'leap') { this.attacks = true; red = 1; if (!this.done && this.t > 0.08) for (const p of S.people) if (gap(this, p) < this.r + 0.42 && this.y < p.y + 1.5 && this.y + this.h > p.y) { const D = this.danger, how = D && !inside(D, p, 0.3) ? '' : S.strike(p, { by: this, dir: [fx(this.yaw), fz(this.yaw)], push: 6.5 }); if (how) { this.done = true; if (how === 'hurt') { this.vx *= -0.35; this.vz *= -0.35 } break } } if (this.ground && this.s === 'leap') { this.daring = false; this.vx = this.vz = 0; this.go('flat'); S.say('flat', null, { foe: this }) } }
    // it missed and lies flat: now it takes double
    else if (s === 'flat') { slow(10); this.sq += (-0.40 - this.sq) * near(14, dt); this.sqv = 0; if (this.t > (this.past ? 1.15 : 0.85)) { this.go('wait'); this.sqv = 8 } }
    else if (s === 'dazed') { slow(this.ground ? 5 : 0.6); if (this.t > 1.0 && this.ground) this.go('wait') }
    else if (s === 'hurt') { slow(this.ground ? 6 : 0.5); if (this.t > 0.42 && this.ground) { this.go('wait'); this.t = 0.2 } }
    if (this.s === 'tell' || this.s === 'leap') red = 1; this.red += (red - this.red) * near(18, dt); this.carry(dt); if (this.s !== 'tell' && this.s !== 'flat') this.soft(dt)
    // one that flies into another knocks it over
    if (this.flung && (hyp(this.vx, this.vz) < 3 || this.ground && this.t > 0.2)) this.flung = null; if (this.flung) for (const f of S.foes) if (f !== this && f.solid && f.kind === 'blot' && f.s !== 'hurt' && gap(this, f) < this.r + f.r + 0.15 && Math.abs(f.y - this.y) < 1) { f.struck(this.flung, { power: 2, dir: [this.vx / hyp(this.vx, this.vz), this.vz / hyp(this.vx, this.vz)], at: [f.x, f.y + 0.5, f.z] }); S.say('bowl', this.flung, { foe: f, at: [f.x, f.y + 0.5, f.z] }) }
  }
  get danger() { const s = this.s, on = s === 'leap'; return s === 'tell' || on && !this.done ? { k: 'lane', w: 0.52, a: 0.2, l: (this.far ?? 2) + 0.75, x: on ? this.sx : this.x, y: this.y, z: on ? this.sz : this.z, yaw: this.yaw, fill: on ? 1 : clamp(this.t / 0.78), hot: on } : null }
  get bare() { return this.s === 'flat' ? 1 - this.t / (this.past ? 1.15 : 0.85) : this.s === 'dazed' ? 1 - this.t : 0 }
  // how long until it is upon you
  eta(m) { return this.s === 'leap' ? Math.max(0, (gap(this, m) - this.r - 0.42) / (hyp(this.vx, this.vz) || 1)) : this.s === 'tell' ? 0.78 - this.t + 0.2 : 9 }
  hops(m, d, sees) { const B = this.brings; if (B && d > 3.6) { /* back to him with what it carries */ this.go('hop'); this.vy = 3.7; this.ground = false; this.sqv = 5; const w = B.local && B.rim ? B.yaw + Math.PI : to(this, B); this.vx = fx(w) * 4; this.vz = fz(w) * 4; return } this.tries = (this.tries ?? 0) + (m && d < 4 ? 1 : 0); this.go('hop'); this.vy = 3.7; this.ground = false; this.sqv = 5; let X, Z, v = 2.6; if (!m) { const a = this.S.R() * 6.283; X = this.home[0] + fx(a) * 2.5 - this.x; Z = this.home[2] + fz(a) * 2.5 - this.z; v = 1.6 } else { const e = m.eye ?? m.yaw, b = wrap(to(m, this) - e), way = sees ? e + b + (this.id % 2 ? 0.5 : -0.5) : e + (b < 0 ? -0.8 : 0.8), R = d > 6 ? 0 : 2.3; X = m.x + fx(way) * R - this.x; Z = m.z + fz(way) * R - this.z; v = d > 6 ? 5.2 : 4.2 } const l = hyp(X, Z) || 1; v = Math.min(v, l * 2.6); this.vx = X / l * v; this.vz = Z / l * v }
  struck(m, h) {
    const twice = this.s === 'flat' || this.s === 'dazed', big = h.power > 1, n = h.power * (twice ? 2 : 1); this.hp -= n; this.vx = h.dir[0] * (big ? 9 : 3.2); this.vz = h.dir[1] * (big ? 9 : 3.2); this.sqv = big ? -9 : -6; if (big) { this.vy = 3.4; this.ground = false; this.daring = true; this.flung = m } else this.daring = false
    if (this.hp <= 0) { this.dies(m, h.dir); return 'hit' } if (this.s !== 'leap' || big) this.go('hurt'); return 'hit' }
  parried(m, b) { this.go('dazed'); this.done = true; this.vx = -b.dir[0] * 10; this.vz = -b.dir[1] * 10; this.vy = 4.2; this.ground = false; this.flung = m; this.hp -= 2; if (this.hp <= 0) this.dies(m, [-b.dir[0], -b.dir[1]]) }
  trod(m, well) { this.sqv = -9; this.vx = this.vz = 0; this.hp -= well ? 2 : 1; if (this.hp <= 0) this.dies(m, [0, 0]); else if (this.s !== 'leap') { this.go('flat') } }
}
void lerp
// a thief: it has a chest on its head, or somebody. It runs along the way as fast as you, but every few steps it has to breathe. One hit and it lets go
export class Thief extends Foe {
  constructor(S, o) { super(S, { kind: 'thief', r: 0.36, h: 1.3, hp: 3, s: 'lurk', runs: true, bag: 'chest', daring: true, ...o }); this.dir = 1; if (this.bag?.person) { S.go(this.bag, 'taken'); this.bag.by = null; S.say('carried', this.bag, { foe: this }) } }
  get wide() { return 0 } get bare() { return this.s === 'breath' ? clamp(1 - this.t / 1.1) : this.s === 'drop' ? clamp(1 - this.t / 0.7) : 0 }
  drops(m) { const S = this.S, b = this.bag; this.bag = null; if (!b) return; if (b.person) { b.y = this.y + 0.6; S.toss(b, [0, 0], 0, 5); if (m && !m.rival) S.folk?.joins(b, m, 'freed'); S.say('freed', m, { r: b, at: [this.x, this.y + 1.3, this.z] }) } else S.finds?.spill(this, m) }
  struck(m, h) { this.hp -= h.power; const had = !!this.bag; this.drops(m); this.vx = h.dir[0] * 6; this.vz = h.dir[1] * 6; if (this.hp <= 0 || !had && h.power > 1) this.dies(m, h.dir); else this.go('drop'); return 'hit' }
  trod(m) { this.drops(m); this.go('drop') } dies(by, dir) { this.drops(by); super.dies(by, dir) }
  step(dt) { const S = this.S; if (this.s === 'dead') { if (this.t > 0.6) this.gone = true; return } let v = 0, a = this.yaw, near_ = 1e9, who = null; for (const p of S.people) if (p !== this.bag && (!p.rival || p.ally) && p.s !== 'down') { const d = gap(p, this); if (d < near_) { near_ = d; who = p } }
    if (this.s === 'lurk') { if (near_ < 13) { this.go('run'); const W = S.way; if (W) { const s = W.at(this); this.dir = W.at(who) <= s + 1 ? 1 : -1; if (s > W.long - 40) this.dir = -1 } S.say('thief', who, { foe: this }) } else if (who && S.time % 2 < 1) a = to(this, who) }
    else if (this.s === 'drop') { v = 0; if (this.t > 0.7) this.go('run') } else { const W = S.way; if (W) { const [x, , z] = W.next(this, clamp(W.at(this) + 14 * this.dir, 0, W.long)); a = Math.atan2(x - this.x, z - this.z) } else if (who) a = to(who, this); if (W && (W.at(this) > W.long - 34 && this.dir > 0 || W.at(this) < 4 && this.dir < 0)) this.dir *= -1; v = this.s === 'breath' ? 1.2 : 6.9; if (this.s === 'run' && this.t > (this.ran ? 2.6 : 3.4)) { this.ran = true; this.go('breath') } else if (this.s === 'breath' && this.t > 1.1) this.go('run'); this.free = near_ > 45 || !this.bag && this.t > 1.5 && near_ > 9 ? (this.free ?? 0) + dt : 0; if (this.free > 3) { this.drops(null); this.gone = true } }
    this.yaw += wrap(a - this.yaw) * near(9, dt); const k = near(this.s === 'drop' ? 5 : 12, dt); this.vx += (fx(this.yaw) * v - this.vx) * k; this.vz += (fz(this.yaw) * v - this.vz) * k; this.hitWall = false; this.carry(dt); if (this.hitWall && this.ground && v > 3) { this.vy = 7; this.ground = false } this.soft(dt)
    const b = this.bag; if (b?.person) { if (b.s !== 'taken') this.bag = null; else { b.x = this.x; b.y = this.y + 1.15; b.z = this.z; b.yaw = this.yaw + 1.57; b.vx = b.vy = b.vz = 0; b.ground = false } } }
}
// long legs with ink on top, out of reach. It stamps where you stand, and then that foot is stuck for a moment: cut it, and all of it comes down to you. Or come down on its head
export class Stilts extends Foe {
  constructor(S, o) { super(S, { kind: 'stilts', r: 0.95, h: 4.2, hp: 11, s: 'walk', heavy: true, firm: false, top: 4.2, foot: null, ...o }); this.full = this.hp; this.leg = 0 }
  get danger() { return this.s === 'stomp' ? { k: 'disc', l: 1.7, x: this.foot[0], y: this.y, z: this.foot[1], yaw: 0, fill: clamp(this.t / 0.85), hot: this.t > 0.74 } : null }
  get bare() { return this.s === 'stuck' ? clamp(1 - this.t / 1.25) : this.s === 'open' ? clamp(1 - this.t / 2.3) : 0 } eta() { return this.s === 'stomp' ? 0.85 - this.t : 9 } can() { return this.s === 'stuck' || this.s === 'open' }
  tip(m) { this.go('buckle'); this.S.say('buckle', m, { foe: this, at: [this.x, this.y + 0.4, this.z] }) }
  struck(m, h) { if (this.s === 'open') { this.hp -= h.power; if (this.hp <= 0) this.dies(m, h.dir); return 'hit' } if (this.s === 'stuck') { this.tip(m); return 'hit' } return 'shut' }
  trod(m) { if (this.s === 'walk' || this.s === 'stuck' || this.s === 'stomp') this.tip(m) } parried() { this.go('stuck') }
  step(dt) { const S = this.S, s = this.s, m = S.nearest(this, 24); this.attacks = s === 'stomp'; this.red += ((this.attacks ? 1 : 0) - this.red) * near(14, dt); if (s === 'dead') { this.top += (0.6 - this.top) * near(9, dt); if (this.t > 1.6) this.gone = true; return } const want = s === 'open' || s === 'buckle' ? 1.3 : 4.2; this.top += (want - this.top) * near(s === 'buckle' ? 14 : 6, dt); this.h = this.top; this.solid = true
    if (s === 'walk') { const d = m ? gap(this, m) : 99, a = m ? to(this, m) : this.yaw, v = d > 2.4 && m ? 1.7 : 0; this.yaw += clamp(wrap(a - this.yaw), -2.4 * dt, 2.4 * dt); this.vx += (fx(this.yaw) * v - this.vx) * near(4, dt); this.vz += (fz(this.yaw) * v - this.vz) * near(4, dt); this.carry(dt); if (m && d < 4 && this.t > 0.7 && S.turn(this)) { this.leg = (this.leg + 1) % 3; this.foot = [m.x, m.z]; this.mark = m; this.go('stomp'); S.say('tell', m, { foe: this }) } }
    else if (s === 'stomp') { const q = this.mark; if (this.t < 0.5 && q) { const X = q.x - this.x, Z = q.z - this.z, l = Math.max(1, hyp(X, Z) / 3.6); this.foot[0] += (this.x + X / l - this.foot[0]) * near(12, dt); this.foot[1] += (this.z + Z / l - this.foot[1]) * near(12, dt) } if (this.t > 0.85) { const D = { ...this.danger, hot: true }; this.go('stuck'); S.say('slam', null, { foe: this, at: [D.x, this.y + 0.1, D.z], small: true }); for (const p of S.people) if (inside(D, p, 0.2) && p.y < this.y + 0.7 && p.y > this.y - 1) { const d = hyp(p.x - D.x, p.z - D.z) || 1; S.strike(p, { by: this, dir: [(p.x - D.x) / d, (p.z - D.z) / d], push: 7 }) } } }
    else if (s === 'stuck') { if (this.t > 1.25) this.go('walk') } else if (s === 'buckle') { if (this.t > 0.32) { this.go('open'); S.say('flat', null, { foe: this }) } } else if (s === 'open') { if (this.t > 2.3) this.go('walk') } }
}
// a choir that sleeps in half a ring. Woken, it sings together, and each note runs over the ground as a ring: jump it, or hush them one by one
export class Choir extends Foe {
  constructor(S, o) { super(S, { kind: 'choir', r: 0.34, h: 1.1, hp: 1, s: 'sleep', i: 0, beat: 0, ...o }) }
  get every() { return 2.5 - 0.22 * this.group.filter((c) => c.s === 'dead').length }
  get wide() { return 0 } get lead() { return this.group.find((c) => c.s !== 'dead') === this }
  get danger() { const g = this.group; return this.lead && g.on > 0 ? { k: 'ring', w: 0.3, l: g.on, x: g.x, y: this.y, z: g.z, yaw: 0, fill: 1, hot: true } : null }
  eta(m) { const g = this.group, d = hyp(m.x - g.x, m.z - g.z); return g.on > 0 ? (d - g.on) / 7.5 : 9 } b = { up: 0.45 }
  struck(m, h) { this.dies(m, h.dir); this.hushes(); return 'hit' } trod(m) { this.dies(m, [0, 0]); this.hushes() }
  // one of them struck: the others pull their heads in and lose their place
  hushes() { const g = this.group; g.on = 0; g.t = -0.9; for (const c of g) if (c.s === 'sing' || c.s === 'sleep') c.go('hush') }
  static set(S, x, y, z, yaw, n = 4) { const g = []; Object.assign(g, { x, z, on: 0, t: 0, n: 0 }); for (let i = 0; i < n; i++) { const a = yaw + Math.PI + (i - (n - 1) / 2) * 0.62, X = x + fx(a) * 2.6, Z = z + fz(a) * 2.6; if (S.land.wall(X, Z, y)) continue; const c = new Choir(S, { x: X, y: S.land.floor(X, Z, y + 1), z: Z, yaw, i, group: g }); g.push(c); S.foes.push(c) } return g }
  step(dt) { const S = this.S, g = this.group; if (this.s === 'dead') { this.attacks = false; if (this.t > 0.6) this.gone = true; return } { const e = this.every, k = g.t / e; this.beat = clamp(k < 0 ? 1 + k : k); if (this.s === 'hush' && g.t > -0.25) this.go('sing') } if (!this.lead) { this.attacks = false; return } const m = S.nearest(g, 16), wake = m && hyp(m.x - g.x, m.z - g.z) < 11 && Math.abs(m.y - this.y) < 4, all = g.filter((c) => c.s !== 'dead'); g.y = this.y
    if (this.s === 'sleep') { if (wake) { for (const c of all) c.go('sing'); g.t = -0.5; S.say('wakes', m, { foe: this }) } return } if (!m) { for (const c of all) c.go('sleep'); g.on = 0; return }
    g.t += dt; if (g.t > this.every) { g.t = 0; g.on = 0.4; g.n++; g.met = new Set(); g.over = 0; S.say('note', m, { foe: this, n: g.n, k: all.length, at: [g.x, this.y + 0.2, g.z] }) } this.blowN = g.n; this.attacks = g.on > 0
    if (g.on > 0) { const r0 = g.on; g.on += 7.5 * dt; if (g.on > 11) { g.on = 0; return } for (const p of S.people) { const d = hyp(p.x - g.x, p.z - g.z); if (g.met.has(p) || d < r0 - 0.3 || d > g.on + 0.3 || Math.abs(p.y - this.y) > 3) continue; g.met.add(p); if (p.y > this.y + 0.35 || p.s === 'down' || p.s === 'taken') { if (p.s === 'air') S.say('over', p, { at: [p.x, this.y, p.z] }); continue } if (p.s === 'roll' || p.inv > 0) continue; S.toss(p, [(p.x - g.x) / (d || 1), (p.z - g.z) / (d || 1)], 0.55, 5); S.nick(p); S.say('rung', p, { foe: this, at: [p.x, p.y + 1, p.z] }) } } }
}
