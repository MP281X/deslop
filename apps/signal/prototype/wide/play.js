// You in the big land: hands in, rules (move.js, fight/), and how it looks: the body, the cape as a wing, the beast, the doors that bring you back
import { U, V3, THREE, own } from './scene.js'
import { Hands } from '../hands/hands.js'
import { clamp, lerp, hyp, LAKE, POOL } from './land.js'
import { CANAL } from './roofs-land.js'
import { Steed } from './steed.js'
import { sit } from './ride.js'
import { spin, carry } from './folded-gates.js'
import { Solid } from './solid.js'
import { Move, H } from './move.js'
import { Fight } from './fight/index.js'
import { Talk } from './talk.js'
import { duo } from './pair.js'
import { Help } from './help.js'
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), near = (k, dt) => 1 - Math.exp(-k * dt), PI = Math.PI, soft = (t) => { t = clamp(t); return t * t * (3 - 2 * t) }
// a door that lies in the air: a bone frame, black inside
class Door {
  constructor() { this.o = own([0, -90, 0], { plain: (P) => { const B = [1, 0.96, 0.88], K = [0.09, 0.07, 0.13], R = [1, 0.30, 0.13]; for (const q of [-1, 1]) P.box(q * 0.78, 0, 0, 0.22, 0.2, 2.5, { tint: B, bevel: 0.03, air: 1 }).box(0, 0, q * 1.2, 1.78, 0.2, 0.22, { tint: B, bevel: 0.03, air: 1 }); P.box(0, 0.02, 0, 1.4, 0.05, 2.3, { tint: K, bare: 1, bevel: 0.01, air: 1 }).box(0.5, 0.09, 0.1, 0.09, 0.09, 0.26, { tint: R, bevel: 0.02, air: 1 }) } }, () => {}); this.o.G.visible = false; this.t = 9; this.life = 1 }
  open(x, y, z, yaw, life) { this.o.G.position.set(x, y, z); this.o.G.rotation.y = yaw; this.t = 0; this.life = life }
  draw(dt) { this.t += dt; const G = this.o.G, k = Math.min(soft(this.t / 0.14), soft((this.life - this.t) / 0.16)); G.visible = k > 0.01; if (G.visible) { G.scale.set(k, 1, 0.3 + 0.7 * k) } }
}
export class Play {
  constructor({ F, land, things, trees, canvas, still }) {
    Object.assign(this, { F, land, things, trees, canvas }); this.solid = new Solid(land, things, trees); this.move = new Move(this.solid, { water: (x, z) => this.water(x, z), winds: () => things.winds }); const m = (this.me = this.move.me), x = 60.4, z = 301; this.move.put(x, this.solid.floor(x, land.at(x, z) + 6, z, 0.2, 0, 20), z, PI); m.show = PI
    this.at = { x: m.x, y: m.y, z: m.z, vx: 0, vy: 0, vz: 0, yaw: PI, s: 'run', ground: true, wy: 0 }; this.old = { ...this.at }; this.acc = 0; this.t = 0; this.cut = 0; this.want = {}; this.doors = [new Door(), new Door()]; this.sky = /[?&]sky/.test(location.search); this.quake = 0; this.was = { x: 0, y: 0, z: 0, in: false }; this.move.onHit = this.over; this.steed = new Steed(this); this.move.steed = this.steed
    F.play('idle', 0, { dt: 1 / 60 }); this.base = { ...F.want }; this.fight = new Fight({ F, land, things, play: this }); this.talk = new Talk(this); this.help = new Help(this); this.all = [this.move]; if (!still) this.hands = new Hands(canvas, { acts: ['run', 'hit', 'dodge', 'hold', 'look', 'jump', 'beast'], keep: 'wide', rest: 1.6, cape: true, sense: (k) => this.needs(k), on: { key: (c) => { if (c === 'Enter') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()?.catch?.(() => {}) } } }); const old = document.querySelector('#ride'); if (old) old.style.display = 'none'
  }
  get shake() { return Math.min(1.5, this.quake + (this.fight.shake ?? 0)) }
  water(x, z) { const g = this.land.at(x, z); if (Math.abs(x + 520) < 95 && Math.abs(z + 430) < 95 && g < POOL) return POOL; if (x > CANAL.x0 && x < CANAL.x1 && z > CANAL.z0 && z < CANAL.z1) return CANAL.y; return g < LAKE && x > -630 && x < 330 && z < 240 ? LAKE : -99 }
  // run over: the fight says what it costs
  over = (dir, v) => { const m = this.me, k = [m.vx, m.vz, m.vy]; this.fight.S.strike(m, { by: null, dir, push: 1, up: k[2], heavy: true, sure: true, power: v > 12 ? 1 : 0.5 }); [m.vx, m.vz, m.vy] = k }
  go(s) { this.move.go(s) }
  // somewhere else at once (tp, start)
  put(x, y, z, yaw) { this.move.put(x, y, z, yaw); this.keep(); this.keep(); this.cut++; this.cutYaw = yaw }
  call() { if (this.t - (this.called ?? -9) < 0.3) return; this.called = this.t; this.move.call() }
  // out of the sky above a place; beside: a Move that falls already (whoever comes late, friends)
  // to: [x, z], where whoever only watches comes down
  drop(x, z, yaw = this.me.yaw, y = this.land.at(x, z) + 300, to = null) { this.move.drop(x, y, z, yaw); this.move.goal = to && [to[0], this.land.at(...to), to[1]]; this.fallen = new Set(); this.keep(); this.keep(); this.cut++; this.cutYaw = yaw }
  // friends fall beside you; who comes while you fall drops in from above
  gather() { if (this.move.dropping) (this.fight.mates ?? []).forEach((f, i) => { if (this.fallen.has(f)) return; this.fallen.add(f); const m = this.me, a = m.yaw + (i % 2 ? 1 : -1) * 1.9, r = 5 + 2.5 * (i >> 1); f.move.drop(m.x + Math.sin(a) * r, m.y + (m.t > 1 ? 30 : 4 + 3 * i), m.z + Math.cos(a) * r, m.yaw, this.move, i); f.cold = true }) }
  // two on one: a friend who stands near when you ride off swings up behind you, unless there is somebody to fight
  pillion(dt) {
    const m = this.me, L = this.fight.mates ?? [], back = L.find((f) => f.m.s === 'sit'); if (m.s !== 'ride') { this.rode = 0; return } this.rode = (this.rode ?? 0) + dt; if (back || this.rode < 0.35 || this.rode > 6) return
    if (this.fight.S.foes.some((f) => f.hp > 0 && hyp(f.x - m.x, f.z - m.z) < 14)) return; const f = L.find((q) => !q.m.busy && !q.m.rival && q.m.s !== 'down' && q.m.ground && !this.move.dropping && hyp(q.m.x - m.x, q.m.z - m.z) < 7 && Math.abs(q.m.y - m.y) < 2.5); if (f) sit(f.move, this.move)
  }
  // behind a rider: host is their Move
  sit(host) { sit(this.move, host) }
  puff(n, x, y, z, k = 0) { this.fight.drop(n, x, y, z, k) }
  // which lesson is of use just now: first how one moves, a blow only when there is something to hit, the rest while it is quiet
  needs(k) {
    const m = this.me, D = this.hands?.done, foot = m.s === 'run' && m.ground; if (!D) return false; if (k === 'run') return this.move.dropping ? 'steer' : 'ride sit door'.includes(m.s) ? false : true; if (!D.has('run')) return false
    if (k === 'hold') return this.move.dropping ? 'open' : m.s === 'glide' || m.s === 'air' && m.t > 0.55 && m.vy < 0; if (this.move.dropping || !foot) return false; const d = this.close ?? 99
    if (k === 'hit') return d < 6.5 || !!this.toHit; if (k === 'dodge') return D.has('hit') && d < 8 && this.fought > 2.5; if (d < 14) return false
    return this.ran > { look: 2, jump: 6, beast: 13 }[k] && (k !== 'beast' || D.has('jump'))
  }
  // what the lessons go by, and whom you hold: by the button, until it is pressed again, they are beaten or far away; a flick goes on to the next on that side. Nobody there: the lens comes round behind you
  minds(dt, I) {
    const m = this.me, S = this.fight.S, L = this.fight.S.foes.filter((f) => f.solid && !((f.hid ?? 0) > 0.5)), far = (f) => hyp(f.x - m.x, f.z - m.z), v = hyp(m.vx, m.vz); let d = 99; for (const f of L) if (!f.chase && Math.abs(f.y - m.y) < 3) d = Math.min(d, far(f)); this.close = d; this.fought = d < 8 ? (this.fought ?? 0) + dt : 0; if (m.s === 'run' && v > 3) this.ran = (this.ran ?? 0) + dt; if (this.move.dropping) this.ran = 0
    this.toHit = (S.props ?? []).some((p) => !p.open && !p.lit && far(p) < 2.6 && Math.abs(p.y - m.y) < 1.5) || (S.crew ?? []).some((p) => p !== m && p.s === 'down' && far(p) < 3.5)
    const at = (f) => wrap(Math.atan2(f.x - m.x, f.z - m.z) - (this.lens?.yaw ?? m.yaw)), ok = (f) => far(f) < (f.boss ? 46 : 24) && Math.abs(f.y - m.y) < 9, best = (R, A) => { let b = null, q = 1e9; for (const f of L) { if (!ok(f) || far(f) > R || Math.abs(at(f)) > A) continue; const c = far(f) / 9 + Math.abs(at(f)); if (c < q) { q = c; b = f } } return b }
    this.lockT = (this.lockT ?? 0) - dt; if (this.held && (!L.includes(this.held) || !ok(this.held))) this.held = L.includes(this.held) ? null : best(10, 2); if (I.lock && this.lockT <= 0) { this.lockT = 0.2; if (this.held) this.held = null; else if (!(this.held = best(46, 1.4))) this.lens?.home(m.yaw) }
    if (I.lockNext && this.held && this.lockT <= 0) { this.lockT = 0.2; let b = null, q = 1e9; for (const f of L) { const a = -I.lockNext * wrap(at(f) - at(this.held)); if (f !== this.held && ok(f) && a > 0.02 && a < q) { q = a; b = f } } if (b) { this.held = b; if (this.lens) this.lens.offY = this.lens.offP = 0 } } m.aims = this.held ?? null
  }
  // once the lens stands: the mark on whom you hold, and whoever stands right before the lens is left out of the picture (their shadow stays)
  seen(c) {
    if (U.uSee) U.uSee.value = this.lens?.see ?? 0; const h = this.held, E = c.position; if (h && this.hands && !this.hands.hidden) { const y = h.y + (h.shape?.size?.top ?? h.h) * 0.55, p = new THREE.Vector3(h.x, y, h.z).project(c), d = hyp(h.x - E.x, y - E.y, h.z - E.z); if (p.z < 1) this.hands.ink.put('lock', (p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight, clamp(innerHeight * 0.75 * (h.r + 0.5) / d, 15, 54), undefined, 0, 1, 0, '#d8210f') }
    { const l = this.lens?.boom ?? 9, off = l < (this.gone_ ? 1.3 : 0.95); if (off !== !!this.gone_) this.leave(this, off) } // no room at all: rather the wall than the back of your own head
    for (const f of this.fight.mates ?? []) { const q = f.m, o = f.F.skin?.mesh; if (!o) continue; const d = hyp(q.x - E.x, clamp(E.y, q.y, q.y + 1.8) - E.y, q.z - E.z), off = d < (f.gone_ ? 3.4 : 2.8); if (off !== !!f.gone_) this.leave(f, off) }
  }
  leave(f, off) { f.gone_ = off; const o = f.F.skin.mesh; for (const p of [o, ...o.children]) { if (off) { p.layers.disable(0); p.layers.disable(2) } else { p.layers.enable(0); if (p === o) p.layers.enable(2) } } }
  // ---- once a picture. I: what ../hands/ says, mx mz in the world; yaw: where the lens stands, seen from you
  step(dt, yaw, I) {
    const m = this.me, M = this.move, W = this.want; this.t += dt; if (I.beast) this.call(); this.minds(dt, I); I.beast = I.lock = false; I.lockNext = 0; // once, however many small steps this picture takes
    if (this.sky) { this.sky = false; this.drop(60, 330, PI) } this.gather(); this.quake = Math.max(0, this.quake - dt * 5); for (const k of ['hit', 'jump', 'dodge', 'lock', 'lockNext', 'dir']) W[k] = I[k] || W[k]; this.acc = Math.min(this.acc + dt, 0.12); if (this.lens) this.talk.step(dt, I, W); this.all = [M, ...(this.fight.mates ?? []).filter((f) => !f.m.rival && f.m.s !== 'down').map((f) => f.move)]; m.tall = this.F.k; for (const f of this.fight.mates ?? []) f.m.tall = f.F.k; for (const o of this.all) o.others = this.both; if (this.lens) this.help.step(dt)
    while (this.acc >= H) { this.acc -= H; this.keep(); const J = { ...I, ...W }; for (const k in W) W[k] = null; this.fight.step(H, yaw, J); this.things.step?.(this.t - this.acc + H); if (m.stop > 0) continue; J.yaw = yaw + PI; J.held = J.jumpHeld || J.rope; M.step(H, J); if (M.gate) yaw = this.went(I, yaw) }
    this.hear(); duo(this.all, dt); const a = this.at, o = this.old, k = this.acc / H; if (hyp(m.x - o.x, m.y - o.y, m.z - o.z) > 3) Object.assign(o, { x: m.x, y: m.y, z: m.z }); for (const q of ['x', 'y', 'z']) a[q] = lerp(o[q], m[q], k); for (const q of ['vx', 'vy', 'vz', 'yaw', 's', 'ground', 'lean', 'pitch', 'lift', 'along']) a[q] = m[q]; a.wy = M.wy ?? m.yaw
    this.steed.draw(M, a, m.stop > 0 ? 0 : dt); this.show(dt); this.pillion(dt); this.fight.draw(dt); for (const f of this.fight.mates ?? []) { f.was ??= { x: 0, y: 0, z: 0, in: false }; if (f.m.s === 'sit' && f.move.host?.steed) f.move.host.steed.rider(f.F, f.move.host.me, 1, (d, t, k) => this.pose.call(f, d, t, k), m.show, m.stop > 0 ? 0 : dt, f.was); else Object.assign(f.was, { x: f.m.x, y: f.m.y, z: f.m.z, in: false }) } for (const d of this.doors) d.draw(dt); { const k = this.shake; if (this.hands && k > (this.felt ?? 0) + 0.12) this.hands.rumble(Math.min(1, k * 0.6), Math.min(1, 0.2 + k * 0.5), 50 + k * 110); this.felt = k } if (this.hands) this.hands.sky = this.move.dropping; if (this.hands) this.hands.air = !m.ground && m.s !== 'climb' && m.s !== 'over' && m.s !== 'door'
  }
  // everybody who can lift you, bear you or take your hand (pair.js)
  both = () => this.all
  // through a door that leads elsewhere: everything that has a place or a direction goes along, in the same picture
  gates = true
  went(I, yaw) { const { a, s, t } = (this.gate = this.move.gate), q = this.steed.at; this.move.gate = null; [I.mx, I.mz] = spin(a, I.mx, I.mz); this.me.show += a; this.keep(); if (q) { [q.x, q.y, q.z] = carry(s, t, q.x, q.y, q.z); q.yaw += a } return yaw + a }
  keep() { const m = this.me, o = this.old; o.x = m.x; o.y = m.y; o.z = m.z }
  hear() {
    const m = this.me, M = this.move; this.heard = M.heard.slice(); for (const [what, k] of M.heard) {
      if (what === 'kick') this.push = this.t; if (what === 'splash') { this.puff(10 + 30 * k | 0, m.x, m.y + 1.1, m.z, 1) } else if (what === 'land') { const l = this.water(m.x, m.z); if (l > m.y + 0.1 && l < m.y + 1.1) this.puff(8 + 24 * k | 0, m.x, l + 0.05, m.z, 1); if (m.s === 'ride') { this.quake = Math.max(this.quake, 0.15 + k); if (l < m.y) this.puff(6 + 14 * k | 0, m.x, m.y + 0.1, m.z) } else if (k > 0.6) this.quake = Math.max(this.quake, (k - 0.5) * 1.6) } else if (what === 'bounce') { this.quake = Math.max(this.quake, 0.4); this.puff(10, m.x, m.y + 0.1, m.z) } else if (what === 'spur') { this.puff(12, m.x - Math.sin(m.yaw) * 1.2, m.y + 0.2, m.z - Math.cos(m.yaw) * 1.2, m.wet ? 1 : 0); this.quake = Math.max(this.quake, 0.25) } else if (what === 'mount' && k > 0) this.quake = Math.max(this.quake, 0.2 + 0.5 * k)
      else if (what === 'door' && !k) { const [x, y, z] = M.from; this.doors[0].open(x, y - 1.2, z, m.yaw, 0.6) } else if (what === 'door') { this.doors[1].open(m.x, m.y + 2.1, m.z, m.yaw, 0.9); this.keep(); this.cut++; this.cutYaw = m.yaw }
    } M.heard.length = 0
  }
  // ---- how it looks
  show(dt) {
    const m = this.me, M = this.move, a = this.at, F = this.F, s = m.s, v = hyp(m.vx, m.vz), D = m.stop > 0 ? 0 : dt, f = this.fight.pose(m); m.show += wrap(m.yaw - m.show) * near(s === 'ride' || s === 'sit' ? 60 : 22, dt); F.floor = m.ground && !m.wet && s !== 'ride' && s !== 'sit' && s !== 'atop' ? this.under : null; F.place(a.x, a.y, a.z, m.show); if (s !== 'ride' && s !== 'sit') Object.assign(this.was, { x: a.x, y: a.y, z: a.z, in: false })
    if (s === 'ride' || s === 'sit' && M.host?.steed) (s === 'ride' ? this.steed : M.host.steed).rider(F, s === 'ride' ? m : M.host.me, s === 'ride' ? 0 : 1, (d, t, k) => this.pose(d, t, k), m.show, D, this.was)
    else if (f) F.play(f[0], f[1], { ...f[2], dt: D })
    else if (m.duo && F.knows?.(m.duo.k)) F.play(m.duo.k, m.duo.t, { ...m.duo, vy: m.vy, v: m.duo.v ?? m.v, turn: m.lean, pitch: m.pitch, lift: m.lift, dt: D })
    else if (s === 'climb') F.play(m.spring > 0 ? 'leap' : 'climb', m.spring > 0 ? 0.42 - m.spring : m.t, { n: m.wall, up: m.up, side: m.side, vu: m.vu, vs: m.vs, hold: this.hold, dt: D })
    else if (s === 'over') F.play('over', m.t, { u: m.u, h: m.rise, edge: m.edge, n: m.wall, dt: D })
    else if (s === 'glide') F.play('glide', m.t, { v: m.v, turn: m.lean, pitch: m.pitch, lift: m.lift, hand: m.hand, dt: D })
    else if (s === 'fall') m.open > 0.4 ? F.play('glide', m.t, { v: 9, turn: m.lean, pitch: 0, lift: 1, dt: D }) : F.play('dive', 1 + m.t, { vy: m.vy, v, dt: D })
    else if (s === 'dive') F.play('dive', m.t, { vy: m.vy, v, dt: D })
    else if (s === 'slide') F.play('slide', m.t, { n: m.g, v, dt: D })
    else if (s === 'air' && this.t - (this.push ?? -9) < 0.2) F.play('kick', this.t - this.push, { dt: D })
    else if (s === 'air' || s === 'door') F.play('air', m.t, { vy: m.vy, v, dt: D })
    else if (m.wet) { F.play(v > 0.6 ? 'swim' : 'idle', this.t, { v, dt: D }); if (v > 1 && Math.random() < dt * 7) this.puff(1, a.x, a.y + 1.1, a.z, 1) }
    else if (s === 'roll') F.play('dodge', m.t, { end: 0.6, dt: D })
    else if (m.hard > 0.05) F.play('land', m.t, { hard: clamp(m.hard / 0.38), dt: D })
    else if (m.skid) F.play('skid', (this.turn += D), { dt: D })
    else if (v > 0.35) F.play('run', this.t, { speed: v, bears: m.bears, lean: [0.1 * v / 8 + clamp(m.along, -0.3, 1) * 0.25, -clamp(wrap(m.yaw - m.show) * 0.5, -0.2, 0.2)], dt: D })
    else F.play('idle', this.t, { says: m.says, bears: m.bears, dt: D })
    if (!m.skid) this.turn = 0
    // wading
    if (m.ground && !m.wet && v > 1.5 && Math.random() < dt * v * 3) { const l = this.water(a.x, a.z); if (l > a.y + 0.1 && l < a.y + 1.1) this.puff(1, a.x, l + 0.05, a.z, 1) }
    U.uMe.value.set(a.x, a.y, a.z); U.uGo.value += (clamp(v / 5) - U.uGo.value) * near(v > 1 ? 14 : 3.5, dt)
  }
  // the ground under one foot, and the nearest point of what is drawn for hands and feet
  under = (x, z, y) => { const f = this.solid.floor(x, y, z, 0.05, 0.45, 0.45); return f < -1e8 ? y : f }
  hold = (x, y, z) => { const S = this.solid, d = S.gap(x, y, z, 0.9); return d < 0.9 ? [x - S.nx * d, y - S.ny * d, z - S.nz * d, S.nx, S.ny, S.nz] : null }
  pose(d, dt, k = 16) { const F = this.F, W = Object.assign(F.want, this.base, d); for (const q in this.base) F.now[q] += (W[q] - F.now[q]) * near(k, dt); if (F.now.S > 3) F.now.S = 0; F.swing = false; F.build(dt, 'idle') }
}
