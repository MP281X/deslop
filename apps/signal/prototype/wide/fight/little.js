// The small bosses, one for each region: beside the way, a spot of ink as wide as they are strong. Each has one idea that belongs to the place, and it is an answer the big one up there asks for later.
//   prompter  roofs: three in a row lift the blade, one throws a shadow. Hit that one. The Understudy's chorus asks the same
//   cairn     quarry: four stones on end. It falls like a tree where you stood; the red stone can be knocked out while it lies. The Mason's blocks ask the same
//   latch     folded city: shut from the front, its back is bare when its key sticks. heron  gardens: a false stab, then a true one that sticks. ballast  stacked city: shove it until it tips. signal  station: it drives on the beat, cut it as it passes
// Beaten they leave a chest and take the grey round them along for good (grey.js). Left alone they go back to sleep. Rules only
import { Foe } from './rules.js'
import { Chest } from './finds.js'
import { inside } from './shape.js'
import { clamp, lerp, hyp, near, wrap, fx, fz, to, gap, ease } from './math.js'
const more = (S) => 1 + 0.55 * (S.weight - 1)
class Little extends Foe {
  constructor(S, o) { super(S, { little: true, heavy: true, s: 'sleep', open: 0, most: 1, blowN: 0, hid: 0, ...o }); this.base = this.hp; this.met = new Set(); this.alone = 0 }
  get wide() { return this.s === 'dead' ? 0 : 1.4 + 5.4 * this.hp / this.full } get bare() { return this.open > 0 ? clamp(this.open / this.most) : 0 }
  opens(n) { this.open = this.most = n; this.worth = this.full * 0.2 / more(this.S); this.attacks = false; this.go('open') }
  // is there floor to stand on, near enough to where it lives?
  fits(x, z, r = 0.7) { const L = this.S.land, y = this.home[1]; if (hyp(x - this.home[0], z - this.home[2]) > 13) return false; for (const [a, b] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (L.wall(x + a, z + b, y + 0.3) || Math.abs(L.floor(x + a, z + b, y + 1) - y) > 0.55) return false; return true }
  // somebody is there: it wakes. Nobody for a while: it sleeps, and has all its ink again
  minds(dt) { const S = this.S; let m = null, d = 1e9; for (const p of S.people) { if (p.rival && !p.ally || p.gone || p.s === 'taken' || p.s === 'down' || Math.abs(p.y - this.y) > 7) continue; const q = hyp(p.x - this.home[0], p.z - this.home[2]) + (p === this.tgt ? -2 : 0) + (p === this.past_ ? 3 : 0); if (q < d) { d = q; m = p } }
    if (this.s === 'sleep') { if (m && d < 13) { const k = this.base * more(S); this.hp = this.full = k; this.tgt = m; this.alone = 0; this.wakes(); S.say('wakes', m, { foe: this }) } return false }
    this.alone = m && d < 26 ? 0 : this.alone + dt; if (this.alone > 7) { this.sleeps?.(); this.attacks = false; this.open = 0; this.hid = 0; this.tgt = null; [this.x, this.y, this.z] = this.home; this.hp = this.full; this.go('sleep'); return false } if (m) this.tgt = m; return !!this.tgt }
  // one blow for everybody it covers
  hits(D, o = {}) { const S = this.S; for (const p of S.people) { if (this.met.has(p) || p.s === 'down' || p.y > this.y + (o.up ?? 2.4) || p.y < this.y - 1.6 || !inside(D, p)) continue; this.met.add(p); const a = o.yaw ?? to(this, p), how = S.strike(p, { by: o.by ?? this, dir: [fx(a), fz(a)], push: 8, ...o }); if (how === 'parry') return p } return null }
  // one opening is worth a fifth of its ink at most, and less the more hands there are
  hurts(m, n, h) { const q = Math.min(n * this.S.force(m), Math.max(0, this.worth ?? 99)); this.worth -= q; this.hp -= q; if (this.hp <= 0.01) this.dies(m, h.dir); else if (this.worth <= 0) this.open = Math.min(this.open, 0.12); return 'hit' }
  dies(m, dir) { if (this.s === 'dead') return; this.sleeps?.(); this.open = 0; this.hid = 0; super.dies(m, dir); this.by = m }
  // the chest stands where it stood
  leaves() { const S = this.S; if (this.left || this.t < 0.9) return; this.left = true; const [x, y, z] = this.fits(this.x, this.z, 0.9) ? [this.x, this.y, this.z] : this.home, m = S.nearest(this, 40); S.props.push(new Chest(S, { x, y: S.land.floor(x, z, y + 1), z, yaw: m ? to({ x, z }, m) : 0, laid: true })); S.say('rises', m, { foe: this, at: [x, y + 0.4, z] }) }
}
// ---- the Prompter. After his own run he stumbles, so that nobody who only gets out of the way is stuck with him for ever. He whispers every line before it is spoken, and is never alone: two of paper stand beside him
const ROW = { tell: 2.7, quick: 2.1, gap: 0.5, dash: 0.3, speed: 27, warn: 0.62 }
export class Prompter extends Little {
  constructor(S, o) { super(S, { kind: 'prompter', r: 0.5, h: 2.3, hp: 38, k: 'row', ...o }); this.row = []; this.b = { many: 1, tell: ROW.tell } }
  wakes() { this.go('idle'); this.rest = 0.7 } sleeps() { for (const c of this.row) if (c !== this && c.s !== 'dead') c.tears(); this.row = [] }
  can() { return this.open > 0 }
  // three places side by side before whoever he means, where there is floor
  sets() { const S = this.S, T = this.tgt, e = T.eye ?? T.yaw, sun = S.sun ?? [-1, 0]; let best = null, q = 1e9; for (const r of [6.4, 5.2, 7.4]) for (const o of [0, 0.5, -0.5, 1, -1, 1.7, -1.7, 2.4, -2.4, 3.1]) { const a = e + o, c = [T.x + fx(a) * r, T.z + fz(a) * r], L = [-1, 0, 1].map((i) => [c[0] + fz(a) * i * 2.7, c[1] - fx(a) * i * 2.7]), n = L.filter(([x, z]) => !this.fits(x, z)).length, k = n * 5 + Math.abs(o) + Math.abs(r - 6.4) * 0.5 + Math.abs(fz(a) * sun[0] - fx(a) * sun[1]) * 1.5; if (k < q) { q = k; best = L } }
    this.places = best.map(([x, z]) => (this.fits(x, z) ? [x, z] : [lerp(this.home[0], x, 0.4), lerp(this.home[2], z, 0.4)])); this.half = this.hp < this.full * 0.55; const mine = Math.floor(S.R() * 3), tell = (this.half ? ROW.quick : ROW.tell) * S.ease, order = [0, 1, 2].sort(() => S.R() - 0.5); this.row = this.places.map((p, i) => (i === mine ? this : new Line(S, this))); this.row.forEach((b, i) => { b.slot = i; b.start = tell + order[i] * ROW.gap; b.went = false; [b.gx, b.gz] = this.places[i]; if (b !== this) { b.x = b.gx; b.z = b.gz; b.y = S.land.floor(b.x, b.z, this.home[1] + 1); b.hid = 1; b.yaw = to(b, T); S.foes.push(b) } }); this.b = { many: 1, tell }; this.k = 'row'; this.falls_ = S.R() < 0.5 ? -0.6 : 0.6; this.swaps = false; this.blowN++; this.met.clear(); this.past = null; this.attacks = true; this.go('tell'); S.say('tell', T, { foe: this, k: 'row' }) }
  eta(m) { return this.s !== 'tell' && this.s !== 'blow' ? 9 : this.b.many ? this.b.tell - this.t : runs.eta(this, m) }
  get danger() { return this.s === 'tell' || this.s === 'blow' ? runs.danger(this) : null }
  get shade() { return this.s === 'tell' && this.hid < 0.3 && !this.went ? { k: 'shadow', x: this.x, y: this.y, z: this.z, yaw: this.yaw + this.falls_, w: 0.7, a: 0, l: 3 } : null }
  struck(m, h) { if (this.open > 0) return this.hurts(m, h.power, h); if (this.s === 'tell' && !this.went && this.hid < 0.6) { this.S.say('found', m, { foe: this, at: [this.x, this.y + 0.6, this.z] }); this.sleeps(); this.opens(2.5); return this.hurts(m, 2, h) } return 'shut' }
  trod(m, well) { if (this.open > 0) this.hurts(m, well ? 2 : 1, { dir: [0, 0] }) }
  parried(m, b) { void b; this.sleeps(); this.opens(2.1); this.hurts(m, 2, { dir: [fx(to(m, this)), fz(to(m, this))] }) }
  // one of the paper ones was cut: he laughs, and all of them come at once
  fooled(m, c) { const S = this.S; S.say('fooled', m, { foe: c, at: [c.x, c.y + 1.2, c.z] }); if (this.s !== 'tell' || this.went) return; this.tgt = m; let i = 0; for (const b of this.row) if (b.s !== 'dead' && !b.went) b.start = Math.min(b.start, this.t + ROW.warn + 0.05 + i++ * 0.38) }
  step(dt) { const S = this.S; if (this.s === 'dead') { this.leaves(); if (this.t > 1.8) this.gone = true; return } this.vx *= 1 - near(9, dt); this.vz *= 1 - near(9, dt); this.red += ((this.attacks ? 0.6 : 0) - this.red) * near(8, dt); if (!this.minds(dt)) return; const T = this.tgt, s = this.s
    if (s === 'idle') { this.yaw += wrap(to(this, T) - this.yaw) * near(6, dt); this.hid = Math.max(0, this.hid - 3 * dt); if (this.t > this.rest) this.go('slips') }
    else if (s === 'slips') { this.hid = ease(clamp(this.t / 0.34)); if (this.t > 0.42) { this.sets(); [this.x, this.z] = [this.gx, this.gz]; this.y = S.land.floor(this.x, this.z, this.home[1] + 1) } }
    else if (s === 'tell') { const u = this.t, left = this.b.tell - u; if (this.half && !this.swaps && u > this.b.tell * 0.36) { this.swaps = true; const k = S.R() < 0.5 ? 1 : 2; for (const b of this.row) { b.slot = (b.slot + k) % 3; [b.gx, b.gz] = this.places[b.slot] } S.say('dash', T, { foe: this, at: [this.x, this.y + 1, this.z] }) } if (this.b.many && left < 0.25) { this.b = { tell: this.start }; this.k = 'runs'; this.blowN++ } runs.step(this, dt, T) }
    else if (s === 'open') { this.open -= dt; if (this.open <= 0) { this.rest = 0.15; this.go('idle') } } }
}
// what he and the two of paper have in common: stand, turn, and run through where you are, one after the other
const runs = {
  eta(b, m) { const l = b.start - b.t; return Math.max(0, l) + clamp(hyp(m.x - b.x, m.z - b.z) - 1.2, 0, 9) / ROW.speed },
  danger(b) { const l = b.start - b.t; if (l > ROW.warn || l < -ROW.dash || b.hid > 0.5) return null; return { k: 'lane', w: 0.8, a: 0.2, l: 9.4, x: b.went ? b.sx : b.x, y: b.y, z: b.went ? b.sz : b.z, yaw: b.yaw, fill: clamp(1 - l / ROW.warn), hot: l < 0.1 } },
  step(b, dt, T) { const S = b.S, l = b.start - b.t; b.hid = Math.max(0, b.hid - 2.8 * dt); if (l > 0) { if (T && l > 0.2) b.yaw += wrap(to(b, T) - b.yaw) * near(9, dt); const k = near(9, dt); b.x += (b.gx - b.x) * k; b.z += (b.gz - b.z) * k; return } if (!b.went) { b.went = true; b.sx = b.x; b.sz = b.z; b.met.clear(); S.say('dash', T, { foe: b, at: [b.x, b.y + 1, b.z] }) }
    if (l > -ROW.dash) { b.vx = fx(b.yaw) * ROW.speed; b.vz = fz(b.yaw) * ROW.speed; const x = b.x + b.vx * dt, z = b.z + b.vz * dt; if (!S.land.wall(x, z, b.y + 0.3) && Math.abs(S.land.floor(x, z, b.y + 1) - b.y) < 0.6) { b.x = x; b.z = z } b.hits({ k: 'disc', l: 1.15, x: b.x, z: b.z }, { yaw: b.yaw, power: b.copy ? 0 : 1 }) } else { b.vx = b.vz = 0; b.after() } } }
Prompter.prototype.after = function () { this.sleeps(); this.went = false; this.opens(1.3) }
class Line extends Little {
  constructor(S, of) { super(S, { kind: 'prompter', copy: true, paper: true, duels: true, little: false, r: 0.45, h: 2.3, hp: 1, s: 'tell', k: 'row' }); this.of = of; this.b = {}; this.blowN = 1; this.many = true; this.heavy = false }
  get wide() { return 0 } get danger() { return this.s === 'tell' ? runs.danger(this) : null } eta(m) { return runs.eta(this, m) }
  struck(m) { const of = this.of, w = this.went; this.tears(); if (!w) of.fooled(m, this); return 'hit' } trod(m) { this.struck(m) } parried(m) { void m; this.tears() }
  tears() { if (this.s === 'dead') return; this.S.say('torn', null, { foe: this, at: [this.x, this.y + 1.1, this.z] }); this.solid = false; this.attacks = false; this.go('dead') }
  hits(D, o) { const m = super.hits(D, o); for (const p of this.met) if (p.s === 'hurt' && p.t === 0) this.S.nick(p); return m }
  after() { this.tears() }
  step(dt) { if (this.s === 'dead') { if (this.t > 0.7) this.gone = true; return } const l = this.start - this.t; this.attacks = l < ROW.warn && l > -ROW.dash; runs.step(this, dt, this.of.tgt) }
}
// ---- the Cairn. Four stones on end, and the topmost is its head
const TALL = 1.2, LEAN = [0, 0.95, 0.95, 1.1, 1.3], FALL = 0.24
export class Cairn extends Little {
  constructor(S, o) { super(S, { kind: 'cairn', r: 0.78, h: 4 * TALL, n: 4, hp: 24, firm: true, tip: 0, ...o }); this.fresh() }
  // the ink is spread over the stones: three to knock out, and the head
  fresh() { this.n = 4; this.stones = [0, 1, 2, 3].map((i) => ({ i, x: this.x, y: this.y + (i + 0.5) * TALL, z: this.z, yaw: i * 0.4, tilt: 0, red: 0, out: 0, up: (i + 0.5) * TALL })); this.flown = []; this.ri = -1; this.mid = 0; this.long = 0; this.tip = 0; this.h = 4 * TALL }
  wakes() { this.fresh(); this.piece = this.full * 0.26; this.left_ = this.piece; this.go('idle'); this.pick() } sleeps() { this.long = this.mid = 0; if (this.s !== 'dead') this.tip = 0 }
  // which of them is loose this time: red. When only the head is left it is that
  pick() { this.ri = this.n < 2 ? 0 : this.n === 2 ? 0 : 1 + Math.floor(this.S.R() * (this.n - 2)) * (this.S.R() < 0.75 ? 1 : 0) - (this.S.R() < 0.2 ? 1 : 0); this.left_ = this.n < 2 ? this.hp : this.piece }
  get all() { return this.stones.filter((q) => !q.out) }
  can() { return this.open > 0 } eta() { return this.s === 'tell' ? this.b.tell - this.t + FALL * 0.8 : this.s === 'blow' ? Math.max(0, FALL * 0.8 - this.t) : 9 }
  get reach() { return this.n * TALL } get danger() { if (this.s !== 'tell' && this.s !== 'blow') return null; const T = this.b.tell + FALL, t = this.s === 'blow' ? this.b.tell + this.t : this.t, o = { x: this.x, y: this.y, z: this.z, yaw: this.yaw, fill: clamp(t / T), hot: t > this.b.tell - 0.05 }; return this.n < 2 ? { k: 'disc', l: 1.7, ...o, x: this.jx, z: this.jz } : { k: 'lane', w: 1, a: 0.3, l: this.reach + 0.3, ...o } }
  // where to stand to get at the loose one
  wins(m) { if (this.s !== 'open' || this.n < 2) return null; const u = (this.ri + 0.5) * TALL, X = fx(this.yaw), Z = fz(this.yaw), c = this.x + X * u, d = this.z + Z * u, s = (m.x - c) * Z - (m.z - d) * X > 0 ? 1.5 : -1.5; return { x: c + Z * s, y: this.y, z: d - X * s, stay: true } }
  struck(m, h) { if (this.open <= 0) return 'shut'; const S = this.S; if (this.n > 1) { if (this.ri < 0) return 'shut'; const u = (m.x - this.x) * fx(this.yaw) + (m.z - this.z) * fz(this.yaw); if (Math.abs(u - (this.ri + 0.5) * TALL) > 1.05 && (S.falls ?? 0) < 2) return 'shut' } if (this.n < 2) return this.hurts(m, h.power, h); const n = Math.min(h.power * S.force(m), this.worth); this.left_ -= n; this.worth -= n; this.hp -= n; if (this.left_ <= 0.01) this.loses(m, h); else if (this.worth <= 0) this.open = Math.min(this.open, 0.12); return 'hit' }
  // out it flies, the way it was hit, and the rest moves up
  loses(m, h) { const S = this.S, q = this.all[this.ri], a = Math.atan2(h.dir[0], h.dir[1]); Object.assign(q, { out: 1, red: 1, vx: fx(a) * 11, vz: fz(a) * 11, vy: 5.5, at: S.time }); this.flown.push(q); this.n--; this.hp = Math.max(1, Math.min(this.hp, this.full - this.piece * (4 - this.n))); S.say('knock', m, { foe: this, big: true, at: [q.x, this.y + 0.6, q.z], dir: h.dir }); this.long = this.mid = this.n * TALL / 2; this.ri = -1; this.open = Math.min(this.open, 0.35); this.loose = true }
  parried() {}
  dies(m, dir) { super.dies(m, dir); for (const q of this.all) Object.assign(q, { out: 1, vx: dir[0] * 7, vz: dir[1] * 7, vy: 6, at: this.S.time }); this.long = this.mid = 0 }
  step(dt) { const S = this.S; this.lays(dt); if (this.s === 'dead') { this.leaves(); if (this.t > 2.4) this.gone = true; return } this.red += ((this.attacks ? 1 : 0) - this.red) * near(8, dt); if (!this.minds(dt)) return; const T = this.tgt, s = this.s, d = gap(this, T), head = this.n < 2; this.h = head ? 1.1 : this.tip > 0.8 ? 1.15 : this.n * TALL
    if (s === 'idle') { this.tip = Math.max(0, this.tip - 3 * dt); this.yaw += clamp(wrap(to(this, T) - this.yaw), -3.4 * dt, 3.4 * dt); /* it shoves itself along, a jolt at a time */ const go = (this.t % 0.5) / 0.5, far = d - (head ? 3.4 : this.reach * 0.72), v = far > 0 ? (go < 0.45 ? 6.2 + (4 - this.n) : 0.2) : 0; this.vx += (fx(this.yaw) * v - this.vx) * near(14, dt); this.vz += (fz(this.yaw) * v - this.vz) * near(14, dt); if (hyp(this.x + this.vx * 0.2 - this.home[0], this.z + this.vz * 0.2 - this.home[2]) > 13 && hyp(T.x - this.home[0], T.z - this.home[2]) > 13) this.vx = this.vz = 0; this.carry(dt); if (this.t > 0.55 && (far < 0.6 || this.t > 2.6) && Math.abs(wrap(to(this, T) - this.yaw)) < 0.25) { this.b = { sure: true, aside: 1, tell: LEAN[this.n] * S.ease }; this.met.clear(); this.past = null; this.blowN++; this.attacks = true; this.jx = T.x; this.jz = T.z; this.go('tell'); S.say('tell', T, { foe: this, k: 'fall' }) } }
    else if (s === 'tell') { this.vx = this.vz = 0; const l = this.b.tell - this.t; if (l > 0.3) { this.yaw += clamp(wrap(to(this, T) - this.yaw), -2.6 * dt, 2.6 * dt); if (head) { const k = near(8, dt); this.jx += (T.x - this.jx) * k; this.jz += (T.z - this.jz) * k; const e = hyp(this.jx - this.x, this.jz - this.z), q = Math.min(1, 6 / (e || 1)); this.jx = this.x + (this.jx - this.x) * q; this.jz = this.z + (this.jz - this.z) * q } } this.tip = -0.13 * ease(clamp(this.t / (this.b.tell * 0.7))); if (l <= 0) { this.sx = this.x; this.sz = this.z; this.go('blow'); S.say('leap', T, { foe: this }) } }
    else if (s === 'blow') { const u = clamp(this.t / FALL); if (head) { const x = lerp(this.sx, this.jx, u), z = lerp(this.sz, this.jz, u); if (!S.land.wall(x, z, this.y + 0.3)) { this.x = x; this.z = z } this.up_ = Math.sin(u * Math.PI) * 1.6 } else this.tip = lerp(-0.13, Math.PI / 2, u * u); if (u >= 1) { const D = { ...this.danger }; this.up_ = 0; this.attacks = false; if (!head) this.long = this.mid = this.n * TALL / 2; this.hits(D, { sure: true, heavy: true, up: 4, yaw: head ? undefined : this.yaw }); const q = head ? 0 : this.reach * 0.6; S.say('slam', null, { foe: this, at: [this.x + fx(this.yaw) * q, this.y + 0.1, this.z + fz(this.yaw) * q] }); this.loose = false; this.opens(head ? 1.7 : 2.6); /* alone one gets a stone out in one go */ this.worth *= 1.4 } }
    else if (s === 'open') { this.open -= dt; if (this.open <= 0) { this.open = 0; this.long = this.mid = 0; this.go('rises'); this.from = this.tip; S.say('creaks', T, { foe: this }) } }
    else if (s === 'rises') { this.tip = lerp(this.from, 0, ease(clamp(this.t / 0.6))); if (this.t > 0.7) { this.go('idle'); if (this.ri < 0) this.pick() } } }
  // where every stone is. Those knocked out fly, roll out and sink
  lays(dt) { const L = this.all, S = this.S, X = fx(this.yaw), Z = fz(this.yaw), c = Math.cos(this.tip), s = Math.sin(this.tip), low = 0.5 * Math.abs(s); L.forEach((q, i) => { const w = (i + 0.5) * TALL; q.up += (w - q.up) * near(9, dt); q.x = this.x + X * s * q.up; q.z = this.z + Z * s * q.up; q.y = this.y + (this.up_ ?? 0) + c * q.up + low; q.tilt = this.tip; q.face = this.yaw; q.yaw += (((L.length - 1 - i) * 0.12 * Math.sin(S.time * 0.9 + i * 2)) - q.yaw) * near(3, dt); q.head = i === L.length - 1; q.red += ((i === this.ri && this.s !== 'sleep' ? 1 : 0) - q.red) * near(6, dt) }); for (const q of this.flown.concat(this.s === 'dead' ? this.stones : [])) if (q.vy !== undefined && q.step !== S.time) { q.step = S.time; q.vy -= 22 * dt; q.x += q.vx * dt; q.z += q.vz * dt; q.y += q.vy * dt; q.tilt += q.vy ? 5 * dt * (q.rest ? 0 : 1) : 0; const g = S.land.floor(q.x, q.z, q.y + 0.5) + 0.5; if (q.y < g && S.time - q.at < 1.6) { q.y = g; q.vy = q.vy < -3 ? -q.vy * 0.35 : 0; q.vx *= 0.55; q.vz *= 0.55; q.rest = Math.abs(q.vy) < 1 } if (S.time - q.at > 1.6) { q.y -= 1.4 * dt * (1 + S.time - q.at); q.vy = 0 } if (S.time - q.at > 3) q.gone = true } }
}
// what the next four have in common: they turn to somebody, show a blow, do it, and lie open for it
class Plain extends Little {
  constructor(S, o) { super(S, { k: '', ...o }); this.b = {} }
  can() { return this.open > 0 } wakes() { this.go('idle'); this.rest = 0.8 } sleeps() { this.vx = this.vz = 0 }
  eta() { return this.s === 'tell' ? this.b.tell - this.t + 0.04 : this.s === 'blow' ? 0.02 : 9 }
  tells(k, b) { this.k = k; this.b = b; this.met.clear(); this.past = null; this.blowN++; this.attacks = true; this.go('tell'); this.S.say('tell', this.tgt, { foe: this, k }) }
  turns(a, k, dt) { this.yaw += clamp(wrap(a - this.yaw), -k * dt, k * dt) } slows(k, dt) { this.vx *= 1 - near(k, dt); this.vz *= 1 - near(k, dt) }
  walks(a, v, dt) { const k = near(8, dt); this.vx += (fx(a) * v - this.vx) * k; this.vz += (fz(a) * v - this.vz) * k; if (hyp(this.x + this.vx * 0.3 - this.home[0], this.z + this.vz * 0.3 - this.home[2]) > 13) { this.vx *= 0.8; this.vz *= 0.8 } this.carry(dt) }
  // straight on, this fast, over whoever stands there. Says what stopped it: 'wall', somebody who cut it back, or nothing
  rushes(v, dt, r, o = {}) { const x = this.x + fx(this.yaw) * v * dt, z = this.z + fz(this.yaw) * v * dt, L = this.S.land, e = this.r; if (L.wall(x + fx(this.yaw) * e, z + fz(this.yaw) * e, this.y + 0.3) || Math.abs(L.floor(x, z, this.y + 1) - this.y) > 0.6 || hyp(x - this.home[0], z - this.home[2]) > Math.max(13.5, hyp(this.x - this.home[0], this.z - this.home[2]))) return 'wall'; this.x = x; this.z = z; this.vx = fx(this.yaw) * v; this.vz = fz(this.yaw) * v; return this.hits({ k: 'disc', l: r, x, z }, { yaw: this.yaw, ...o }) }
  struck(m, h) { return this.open > 0 ? this.hurts(m, h.power, h) : 'shut' } trod(m, well) { if (this.open > 0) this.hurts(m, well ? 2 : 1, { dir: [0, 0] }) }
  step(dt) { this.red += ((this.attacks ? 1 : 0) - this.red) * near(8, dt); if (this.s === 'dead') { this.leaves(); if (this.t > 1.8) this.gone = true; return } if (!this.minds(dt)) return; const T = this.tgt; if (this.s === 'open') { this.slows(9, dt); this.lies?.(dt); this.open -= dt; if (this.open <= 0) { this.open = 0; this.rest = 0.5; this.up?.(); this.go('idle') } } else this[this.s](dt, T, gap(this, T), to(this, T)) }
}
// ---- the Latch, folded city: a lock behind a door leaf. From the front it is shut for good. It runs at you with the leaf before it, and its key goes into the ground: then its back is bare. The Doorman's back is the same
export class Latch extends Plain {
  constructor(S, o) { super(S, { kind: 'latch', r: 0.62, h: 2.4, hp: 32, ...o }) }
  wakes() { super.wakes(); this.runs = 0 } get half() { return this.hp < this.full * 0.55 }
  behind(m) { return this.flat || Math.abs(wrap(to(this, m) - this.yaw)) > 1.2 }
  wins(m) { if (this.open <= 0 || this.flat) return null; const s = Math.sin(to(this, m) - this.yaw) < 0 ? -1 : 1, b = Math.abs(wrap(to(this, m) - this.yaw)) > 1.1; return { x: this.x - fx(this.yaw) * (b ? 1.5 : 0.2) + (b ? 0 : fz(this.yaw) * s * 1.9), y: this.y, z: this.z - fz(this.yaw) * (b ? 1.5 : 0.2) - (b ? 0 : fx(this.yaw) * s * 1.9), stay: true } }
  get danger() { return this.s === 'tell' || this.s === 'blow' ? { k: 'lane', w: 0.95, a: 0.3, l: this.len, x: this.s === 'blow' ? this.sx : this.x, y: this.y, z: this.s === 'blow' ? this.sz : this.z, yaw: this.yaw, fill: this.s === 'blow' ? 1 : clamp(this.t / this.b.tell), hot: this.s === 'blow' || this.b.tell - this.t < 0.1 } : null }
  struck(m, h) { if (this.open > 0 && this.behind(m)) return this.hurts(m, h.power, h); if (this.s === 'idle') { m.vx -= fx(this.yaw) * -3; m.vz -= fz(this.yaw) * -3 } return 'shut' }
  // cut back in the middle of its run it falls over, leaf and all
  parried(m) { this.flat = true; this.runs = 0; this.opens(2); this.hurts(m, 2, { dir: [-fx(this.yaw), -fz(this.yaw)] }) } up() { this.flat = false }
  idle(dt, T, d, a) { this.flat = false; this.turns(a, 3.2, dt); this.walks(a, d > 8 ? 2.6 : d < 3.5 ? -1.6 : 0, dt); if (this.t > this.rest && Math.abs(wrap(a - this.yaw)) < 0.3 && d < 13) { this.runs = this.half ? 2 : 1; this.takes(d, 1.05) } }
  takes(d, tell) { this.runs--; this.len = clamp(d + 2.4, 4, 11); this.tells('run', { tell: tell * this.S.ease, aside: 1 }) }
  tell(dt, T, d, a) { this.slows(9, dt); const l = this.b.tell - this.t; if (l > 0.22) { this.turns(a, 4, dt); this.len = clamp(d + 2.4, 4, 11) } if (l <= 0) { this.sx = this.x; this.sz = this.z; this.go('blow'); this.S.say('dash', T, { foe: this, at: [this.x, this.y + 1, this.z] }) } }
  blow(dt, T, d) { const q = this.rushes(17, dt, 1.25); if (this.s !== 'blow') return; if (q === 'wall' || hyp(this.x - this.sx, this.z - this.sz) > this.len - 0.6 || this.t > 1) { this.attacks = false; if (this.runs > 0) { this.yaw = to(this, T); this.takes(gap(this, T), 0.62); return } this.S.say('nailed', T, { foe: this, at: [this.x + fx(this.yaw) * 0.8, this.y + 0.2, this.z + fz(this.yaw) * 0.8] }); /* whoever keeps falling: it trips over its own leaf */ this.flat = (this.S.falls ?? 0) >= 2; this.opens(2.8) } void d }
}
// ---- the Heron, gardens: it stands quite still. The first stab stops short, the next one does not, and its beak stays in the ground. The Stray opens the same way, when its bow is in
export class Heron extends Plain {
  constructor(S, o) { super(S, { kind: 'heron', r: 0.6, h: 4.4, hp: 26, firm: true, beak: 0, ...o }) }
  wakes() { super.wakes(); this.false_ = 1; this.n = 0 } sleeps() { super.sleeps(); this.long = this.mid = 0; if (this.s !== 'dead') this.beak = 0 } up() { this.long = this.mid = 0; this.false_ = this.hp < this.full * 0.6 ? Math.floor(this.S.R() * 3) : 1 }
  get danger() { return this.s === 'tell' || this.s === 'blow' ? { k: 'disc', l: 1.35, x: this.px, y: this.y, z: this.pz, yaw: 0, fill: clamp(this.t / this.b.tell), hot: !this.feint && (this.s === 'blow' || this.b.tell - this.t < 0.14) } : null }
  idle(dt, T, d, a) { this.beak += (0 - this.beak) * near(8, dt); this.turns(a, 2.6, dt); this.walks(a, d > 5.2 ? 2.4 : 0, dt); if (this.t > this.rest && d < 6.4 && Math.abs(wrap(a - this.yaw)) < 0.4) this.stabs(this.false_ > 0, T) }
  stabs(feint, T) { this.feint = feint; this.px = T.x; this.pz = T.z; this.tells(feint ? 'feint' : 'stab', { tell: (feint ? 0.95 : 0.62) * this.S.ease, sure: false, aside: 0 }) }
  eta() { return this.feint ? 9 : super.eta() + 0.09 }
  tell(dt, T, d, a) { this.slows(9, dt); const l = this.b.tell - this.t; if (l > 0.24) { this.turns(a, 4, dt); const k = near(12, dt), q = Math.min(1, 6.2 / (d || 1)); this.px += (this.x + (T.x - this.x) * q - this.px) * k; this.pz += (this.z + (T.z - this.z) * q - this.pz) * k } this.beak += ((l > 0.16 ? -0.35 * clamp(this.t / 0.4) : 0) - this.beak) * near(12, dt); if (l <= 0) { this.go('blow'); this.S.say(this.feint ? 'swing_' : 'leap', T, { foe: this }) } }
  blow(dt, T) { const u = clamp(this.t / 0.13), S = this.S; this.yaw = Math.atan2(this.px - this.x, this.pz - this.z); this.beak = lerp(-0.35, this.feint ? 0.62 : 1, u); if (u < 1) return; this.attacks = false; if (this.feint) { if (this.t > 0.3) { this.false_--; this.stabs(this.false_ > 0, T) } return } const D = { ...this.danger }; this.hits(D, { yaw: undefined }); if (this.s !== 'blow') return; S.say('slam', T, { foe: this, small: true, at: [this.px, this.y + 0.1, this.pz] }); this.sticks(2.5) }
  // neck and beak lie before you
  sticks(n) { const l = hyp(this.px - this.x, this.pz - this.z); this.long = l / 2; this.mid = l / 2; this.beak = 1; this.opens(n) }
  parried(m) { this.sticks(2.2); this.hurts(m, 2, { dir: [fx(this.yaw), fz(this.yaw)] }) }
  dies(m, dir) { super.dies(m, dir); this.long = this.mid = 0 }
}
// ---- the Ballast, stacked city: an iron weight on two small feet. Nothing cuts it, but every blow shoves it back and tips it, and one after the other they lay it on its back. Plumb hangs on a weight that wants to be shoved too
export class Ballast extends Plain {
  constructor(S, o) { super(S, { kind: 'ballast', r: 0.95, h: 2.4, hp: 26, tilt: 0, roll: 0, ...o }) }
  wakes() { super.wakes(); this.tilt = 0; this.sure = false } can() { return this.open > 0 || this.s === 'idle' && !this.sure }
  get danger() { return this.s === 'tell' || this.s === 'blow' ? { k: 'lane', w: 1.1, a: 0.4, l: this.len, x: this.s === 'blow' ? this.sx : this.x, y: this.y, z: this.s === 'blow' ? this.sz : this.z, yaw: this.yaw, fill: this.s === 'blow' ? 1 : clamp(this.t / this.b.tell), hot: this.s === 'blow' || this.b.tell - this.t < 0.1 } : null }
  struck(m, h) { if (this.open > 0) return this.hurts(m, h.power, h); if (this.sure || this.s !== 'idle' && !(this.s === 'tell' && this.b.tell - this.t > 0.4)) return 'shut'; const v = 2.6 + 1.6 * h.power, S = this.S; this.vx = h.dir[0] * v; this.vz = h.dir[1] * v; this.tilt += (0.12 + 0.1 * h.power) / (1 + 0.7 * (S.weight - 1)); S.say('knock', m, { foe: this, big: h.power > 1, at: h.at ?? [this.x, this.y + 1.2, this.z], dir: h.dir }); this.pushed = S.time; this.wayX = h.dir; if (this.tilt >= 1) this.over(m); else if (this.s === 'tell') { this.go('idle'); this.attacks = false; this.rest = 0.7 } return 'prop' }
  over(m) { this.attacks = false; this.tilt = 1; this.S.say('flat', m, { foe: this }); this.opens(3) }
  // on its feet again it stands firm until it has rolled once
  up() { this.tilt = 0; this.sure = true }
  parried(m, b) { void b; this.vx = -fx(this.yaw) * 6; this.vz = -fz(this.yaw) * 6; this.over(m) }
  // shoved into a wall, or as far as its ink goes, it falls over at once
  idle(dt, T, d, a) { this.tilt = Math.max(0, this.tilt - 0.22 * dt); this.turns(a, 2.4, dt); const lately = this.S.time - (this.pushed ?? -9) < 0.35; if (lately) { this.hitWall = false; this.slows(3, dt); this.carry(dt); if (this.hitWall || hyp(this.x - this.home[0], this.z - this.home[2]) > 12.5) { this.over(null); return } } else this.walks(a, d > 6 ? 2 : 0, dt); if (this.t > this.rest + (lately ? 0.2 : 0) && (this.t > 2.4 || d > 5 || this.t > 1.5 && !lately) && Math.abs(wrap(a - this.yaw)) < 0.3) { this.len = clamp(d + 3.5, 5, 12); this.tells('roll', { tell: 1.0 * this.S.ease, aside: 1 }) } }
  tell(dt, T, d, a) { this.slows(6, dt); this.carry(dt); const l = this.b.tell - this.t; if (l > 0.25) { this.turns(a, 3.4, dt); this.len = clamp(d + 3.5, 5, 12) } if (l <= 0) { this.sx = this.x; this.sz = this.z; this.go('blow'); this.S.say('dash', T, { foe: this, at: [this.x, this.y + 1, this.z] }) } }
  blow(dt, T) { const v = 13.5, q = this.rushes(v, dt, 1.4, { heavy: true, up: 4 }); if (this.s !== 'blow') return; this.roll += v * dt / 0.95; const wall = q === 'wall'; if (wall || hyp(this.x - this.sx, this.z - this.sz) > this.len || this.t > 1.4) { this.attacks = this.sure = false; this.roll = 0; if (wall) { this.S.say('slam', T, { foe: this, at: [this.x, this.y + 0.1, this.z] }); this.over(null) } else { this.rest = 0.6; this.go('idle') } } }
}
// ---- the Signal, station: a post on a handcar, and it keeps time. The arm drops on the fourth beat and it drives. Cut it as it goes by, or cut it back, and it cannot brake: it tips over. All the Conductor does falls on the beat as well
export class Signal extends Plain {
  constructor(S, o) { super(S, { kind: 'signal', r: 0.75, h: 3.4, hp: 26, arm: 0, ...o }) }
  wakes() { super.wakes(); this.gone_ = 0 } get now() { return this.S.clock ?? this.S.time } beat0(dt) { const t = this.now; return Math.floor(t) !== Math.floor(t - dt * 1.01) }
  get danger() { return this.s === 'tell' && this.n > 0 || this.s === 'blow' ? { k: 'lane', w: 1, a: 0.2, l: this.len, x: this.s === 'blow' ? this.sx : this.x, y: this.y, z: this.s === 'blow' ? this.sz : this.z, yaw: this.yaw, fill: this.s === 'blow' ? 1 : clamp(this.t / this.b.tell), hot: this.s === 'blow' || this.b.tell - this.t < 0.12 } : null }
  can() { return this.open > 0 || this.s === 'blow' }
  struck(m, h) { if (this.open > 0) return this.hurts(m, h.power, h); if (this.s === 'blow') { this.tips(m); return this.hurts(m, 1, h) } return 'shut' }
  tips(m) { this.attacks = false; this.gone_ = 0; this.S.say('buckle', m, { foe: this, at: [this.x, this.y + 0.4, this.z] }); this.opens(2.6) } parried(m) { this.tips(m); this.hurts(m, 2, { dir: [-fx(this.yaw), -fz(this.yaw)] }) }
  idle(dt, T, d, a) { this.arm += (0 - this.arm) * near(8, dt); this.slows(9, dt); this.turns(a, 3.4, dt); if (this.t > this.rest && this.beat0(dt)) { this.n = 1; this.len = clamp(d + 5, 7, 13); this.tells('drive', { tell: (this.gone_ || this.hp < this.full ? 2 : 3) + ((this.S.falls ?? 0) > 1 ? 1 : 0), aside: 1 }); this.S.say('note', T, { foe: this, n: 1, k: 1, at: [this.x, this.y + 3, this.z] }) } }
  tell(dt, T, d, a) { const l = this.b.tell - this.t; if (l > 0.45) { this.turns(a, 3.4, dt); this.len = clamp(d + 5, 7, 13) } this.arm += (Math.min(1, this.n * 0.34) - this.arm) * near(16, dt); if (l > 0.3 && this.beat0(dt)) { this.n++; this.S.say('note', T, { foe: this, n: this.n, k: 1, at: [this.x, this.y + 3, this.z] }) } if (l <= 0) { this.sx = this.x; this.sz = this.z; this.gone_++; this.go('blow'); this.S.say('dash', T, { foe: this, at: [this.x, this.y + 1, this.z] }) } }
  blow(dt, T) { this.arm = Math.max(-0.4, this.arm - 9 * dt); const q = this.rushes(19, dt, 1.2, { heavy: true, up: 3 }); if (this.s !== 'blow') return; if (q === 'wall' || hyp(this.x - this.sx, this.z - this.sz) > this.len) { this.attacks = false; if (q === 'wall' || this.gone_ > 2) this.tips(T); else { this.rest = 0.3; this.go('idle') } } }
}
export const LITTLE = { prompter: Prompter, cairn: Cairn, latch: Latch, heron: Heron, ballast: Ballast, signal: Signal }
// where it stands: the first of its places with floor all round, in every version of the land; none good: the best of them
export function sets(S, q) { let best = null, k = -1; for (const [x, y, z] of q.at) { const Y = S.land.floor(x, z, y + 2); let n = Math.abs(Y - y) < 3 ? 1 : -9; for (let i = 0; i < 24; i++) { const a = i * 0.7854, r = 2.5 + 2.5 * (i >> 3); if (!S.land.wall(x + fx(a) * r, z + fz(a) * r, Y + 0.3) && Math.abs(S.land.floor(x + fx(a) * r, z + fz(a) * r, Y + 1) - Y) < 0.5) n++ } if (n > k) { k = n; best = [x, Y, z] } if (n === 25) break } if (k < 14) return null; const f = new LITTLE[q.kind](S, { x: best[0], y: best[1], z: best[2], region: q.region }); S.foes.push(f); return f }
