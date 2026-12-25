// The Conductor, whose clock the whole station follows. Every blow of hers lands on a beat. Her dress is iron: cut it and it rings.
// What wins: her own trains. One crosses the hall every eight beats, on a track the boards and her baton tell a bar ahead. She never looks round. Draw her onto it, or throw her blow back and she steps there herself: struck, she turns over white and hangs low
// In the second half she is a wheel: she rolls at you, and whoever stands behind a track lets her roll into the train
import { Foe } from './rules.js'
import { clamp, lerp, hyp, near, wrap, fx, fz, to, gap } from './math.js'
import { inside } from './shape.js'
import { TURNS } from './acts.js'
import { BLOWS as DRAWN, LONG } from '../foes/conductor.held.js'
import { CARS, CAR, LINES, MID, RUNS, next, place as car } from '../station-beat.js'
import * as HALL from '../station-beat.js'
const MORE = { call: { at: 0.2, calls: 1 }, lash: { at: 0.08 }, fan: { at: 0.1 }, stomp: { at: 0.14, heavy: 1, short: 1.5 }, roll: { at: 0.04, heavy: 1, aside: 1, short: 1.9 }, drop: { at: 0.18, heavy: 1, aside: 1 }, whip: { at: 0.06 } }
export const BLOWS = Object.fromEntries(Object.entries(DRAWN).map(([k, b]) => [k, { ...b, ...MORE[k] }]))
const ACTS = [[['lash'], ['lash', 'fan'], ['lash', 'lash', 'stomp'], ['fan', 'lash']], [['roll'], ['whip', 'roll'], ['drop', 'whip'], ['whip', 'drop', 'roll']], [['roll', 'whip'], ['drop', 'roll'], ['whip', 'whip', 'drop'], ['roll', 'roll']]]
const strong = (n) => Math.round(56 * (1 + 0.6 * (n - 1))), LIT = 0.42, OPEN = 3.4
// the tracks through the hall, seen from above: the trains of line 1, 2 and 3 with where they cross the middle
const TRACKS = [1, 2, 3].map((r) => { const p = LINES[r].at(MID[r], {}), q = LINES[r].at(MID[r] + 2, {}); return { r, x: p.x, z: p.z, yaw: Math.atan2(q.x - p.x, q.z - p.z) } }), RIDE = CARS.filter((c) => c.run > 0 && RUNS[c.run]).map((c) => ({ ...c }))
// in her second act a train stops across the stage: three wagons with gaps between them, a wall for her and cover for everybody else (station-beat.js: turns, DECKS, staying)
const STRIP = -221.3, decks = () => HALL.DECKS ?? []
export class Conductor extends Foe {
  // place: { stage: { x, y, z, r }, podium: { x, y, z, yaw } where she is at work, before anybody comes }
  constructor(S, place, o = {}) { const P = place.podium ?? place.stage; super(S, { kind: 'conductor', r: 1.6, h: 5.2, heavy: true, firm: true, boss: true, hp: strong(S.weight) * S.hard, x: P.x, y: P.y, z: P.z, yaw: P.yaw ?? 0, ...o }); Object.assign(this, { at: place, stage: { ...place.stage, w: place.stage.r * 2, d: place.stage.r * 2 }, act: 0, side: 1, move: 'lash', k: 'lash', b: BLOWS.lash, string: [], i: 0, open: 0, most: OPEN, met: new Set(), bags: {}, blowN: 0, idle: 1, v: 0, pushed: 0 }); this.go('beat'); this.halls(0) }
  // the hall is told which act it is
  halls(n) { HALL.turns?.(n, this.now) }
  // a wagon that stands there
  bars(x, z, r = 1) { return this.act > 0 && decks().some((q, i) => { const o = HALL.staying(i, this.now); return o.on && Math.abs(x - (o.x ?? q.x)) < q.u + r && Math.abs(z - q.z) < q.v + r }) }
  // the train is due and she stands where it comes
  get due() { return this.act === 1 && decks().length > 0 && !HALL.staying(1, this.now).on && Math.abs(this.z - STRIP) < 4 }
  get face() { return Math.min(2, this.act + 1) } get worn() { return 1 - this.hp / this.full } get chase() { return this.s === 'beat' || this.s === 'waits' }
  get bare() { return this.open > 0 ? clamp(this.open / this.most) : 0 } can() { return this.open > 0 }
  get wide() { return this.s === 'dead' || this.chase ? 0 : lerp(5.5, this.stage.r * 0.7, clamp(this.hp / this.full)) }
  get attacks() { return this.s === 'blow' && this.k !== 'call' && this.t < this.b.tell + this.b.dur } set attacks(v) { void v }
  // the hall's clock. Whoever plays together hears the same
  get now() { return this.S.clock ?? this.S.time }
  eta() { return this.s === 'blow' ? this.b.tell + this.b.at - this.t : 9 }
  get danger() { const b = this.b, T = b.shape; if (this.s !== 'blow' || !T || this.t > b.tell + b.dur) return null; const d = T.ahead ?? 0, A = this.k === 'roll' && this.from ? this.from : this; return { k: T.k, w: T.w, a: T.a ?? 0, l: T.l, x: A.x + fx(this.yaw) * d, y: this.stage.y, z: A.z + fz(this.yaw) * d, yaw: this.yaw, fill: clamp(this.t / (b.tell + b.at)), hot: this.t > b.tell + b.at - 0.1 } }
  // which train comes next through the hall, and in how many seconds
  coming() { let best = null; for (const T of TRACKS) { const n = next(T.r, MID[T.r], this.now); if (!best || n < best.n) best = { T, n } } return best }
  on(p) { return hyp(p.x - this.stage.x, p.z - this.stage.z) < this.stage.r + 4 && Math.abs(p.y - this.stage.y) < 8 }
  pick() { let q = null, best = 1e9; for (const p of this.S.people) { if (p.s === 'down' || p.s === 'taken' || !this.on(p)) continue; const d = gap(this, p) + (p === this.tgt ? 4 : 0) + (p.sore > this.S.time ? 7 : 0); if (d < best) { best = d; q = p } } return q }
  // across the track from her, until it is time to get off it
  wins(m) { if (this.chase || this.open > 0 || this.s === 'dead' || this.s === 'turn' || this.s === 'sees') return null; const C = this.coming(), K = this.cover(); if (K && !(C?.n < 4.5)) return K; if (!C || C.n > 6.5 || C.n < 0.05) return null; const T = C.T, X = fz(T.yaw), Z = -fx(T.yaw), side = (this.x - T.x) * X + (this.z - T.z) * Z, s = Math.sign(side) || 1, u = clamp((this.x - T.x) * fx(T.yaw) + (this.z - T.z) * fz(T.yaw), -14, 14), w = -s * (this.face === 2 ? 7 : 4.6); return Math.abs(side) < 1.6 && this.face === 1 ? null : { x: T.x + fx(T.yaw) * u + X * w, z: T.z + fz(T.yaw) * u + Z * w } }
  // while wagons stand there: behind the one between you and her, so that the wheel rolls into it
  cover() { if (this.act !== 1) return null; let b = null, q = 1e9; decks().forEach((c, i) => { const o = HALL.staying(i, this.now); if (!o.on) return; const x = o.x ?? c.x, d = Math.abs(x - this.x); if (d < q) { q = d; b = x } }); if (b === null) return null; const s = this.z < STRIP ? 1 : -1; return { x: clamp(this.x, b - 4, b + 4), z: STRIP + s * 4.6 } }
  step(dt) { const S = this.S, s = this.s, T = this.tgt; let red = 0; this.vx = this.vz = 0; this.v = 0; if (s === 'dead') { this.red *= 1 - near(4, dt); return } if (this.open > 0) this.open -= dt; const d = T ? gap(this, T) : 99, a = T ? to(this, T) : this.yaw
    // somebody is down in the hall: she comes to the middle of her floor, her back to them, and stands like a painting
    if (s === 'beat') { this.solid = false; const A = this.stage, q = S.people.find((p) => p.s !== 'down' && !(p.rival && !p.ally) && p.y < A.y + 6 && gap(p, A) < 75); if (q) { this.high = this.y - A.y; this.from = { x: this.x, z: this.z, yaw: this.yaw }; this.back = to(q, A); this.go('waits'); return } }
    if (s === 'waits') { const A = this.stage, k = clamp(this.t / 0.7), F = this.from; this.x = lerp(F.x, A.x, k); this.z = lerp(F.z, A.z, k); this.yaw = F.yaw + wrap(this.back - F.yaw) * k; this.y = A.y + this.high * (1 - k * k); if (k >= 1 && !this.solid) { this.solid = true; S.say('slam', null, { foe: this, k: 'lands', at: [A.x, A.y + 0.1, A.z] }) } const near_ = S.people.some((p) => p.s !== 'down' && gap(p, A) < 95); this.lone = near_ ? 0 : (this.lone ?? 0) + dt; if (this.lone > 6) { const P = this.at.podium ?? A; Object.assign(this, { x: P.x, y: P.y, z: P.z, yaw: P.yaw ?? 0, lone: 0, solid: false }); this.go('beat'); return } if (k < 1) return }
    if (s === 'beat' || s === 'waits') { const m = S.people.find((p) => p.s !== 'down' && !(p.rival && !p.ally) && this.on(p) && gap(p, this.stage) < 20); if (m) { this.tgt = m; this.full = this.hp = strong(S.weight) * S.hard; this.high = this.y - this.stage.y; if (s === 'beat') { const w = to(this.stage, m) + Math.PI, r = Math.min(8, this.stage.r - 8); this.x = this.stage.x + fx(w) * r; this.z = this.stage.z + fz(w) * r; this.yaw = to(this, m) } S.say('sees', m, { foe: this }); this.go('sees') } }
    else if (s === 'sees') { const k = clamp(this.t / 0.7); this.y = this.stage.y + this.high * (1 - k * k); if (T) this.turn(a, 2.6, dt); if (k >= 1 && !this.solid) { this.solid = true; S.say('slam', T, { foe: this, k: 'lands', at: [this.x, this.stage.y + 0.1, this.z] }) } if (this.t > LONG.sees + 0.5) { S.say('begin', T, { foe: this }); this.caught = S.time; this.rests(0.2) } }
    else if (s === 'idle') { if (!T || !this.on(T) || T.s === 'down') this.tgt = this.pick(); if (!this.tgt) this.t = Math.min(this.t, 0.3); else if (this.due && this.act === 1) return this.away(); else { this.turn(a, 2.2, dt); this.goes(d - (this.face === 2 ? 7.5 : 3.6), a, this.face === 2 ? 3.4 : 3.0, dt); const C = this.coming(); if (C && C.n < 4.3 && C.n > 2.6 && this.called !== C.T.r && this.begun && this.beat0(dt)) { this.called = C.T.r; this.line = C.T; this.string = ['call']; this.i = 0; this.begin() } else if (this.t > this.idle && (d < 12 || this.t > this.idle + 1.5) && this.beat0(dt)) this.starts() } }
    else if (s === 'leaps') { const J = this.jump, k = clamp(this.t / J.time); this.x = lerp(J.a[0], J.b[0], k); this.z = lerp(J.a[2], J.b[2], k); this.y = this.stage.y + 4 * J.high * k * (1 - k); this.yaw += clamp(wrap(a - this.yaw), -5 * dt, 5 * dt); if (k >= 1) { this.y = this.stage.y; S.say('slam', T, { foe: this, k: 'lands', at: [this.x, this.y + 0.1, this.z] }); this.go('idle'); this.idle = 0.5 } }
    else if (s === 'blow') red = this.blows(dt, T, a, d)
    else if (s === 'stuck') { if (this.open <= 0) { this.open = 0; this.rests(0.7) } }
    else if (s === 'hurt') { if (this.pushed) { const q = Math.sign(this.pushed) * Math.min(Math.abs(this.pushed), 7 * dt); this.pushed -= q; this.shifts(-fx(this.yaw) * q, -fz(this.yaw) * q) } if (this.t > 0.7) this.rests(0.3) }
    else if (s === 'turn' && this.t > LONG.turn) { S.say('act', null, { foe: this, n: this.act }); this.rests(0.5) }
    if (s !== 'beat' && s !== 'waits' && s !== 'sees' && s !== 'leaps') { this.y = this.stage.y; this.looks = (this.looks ?? 0) - dt; if (this.looks <= 0 && s !== 'stuck' && s !== 'turn') { this.looks = 1 / 30; this.train() } }
    this.red += (red - this.red) * near(16, dt) }
  // a new beat begins just now
  beat0(dt) { const t = this.now; return Math.floor(t) !== Math.floor(t - dt * 1.01) }
  // is there a car where she stands
  train() { for (const c of RIDE) { car(c, this.now); if (!c.on || Math.abs(c.y - this.stage.y) > 3) continue; const X = this.x - c.x, Z = this.z - c.z, u = X * fx(c.yaw) + Z * fz(c.yaw), w = X * fz(c.yaw) - Z * fx(c.yaw); if (Math.abs(u) > CAR.long / 2 + 0.8 || Math.abs(w) > CAR.half + 1.0) continue; this.run_over(c, Math.sign(w) || 1); return } }
  run_over(c, k) { const S = this.S, X = fz(c.yaw) * k, Z = -fx(c.yaw) * k; this.shifts(X * 4.2 + fx(c.yaw) * 2.5, Z * 4.2 + fz(c.yaw) * 2.5); this.string = []; this.called = null; S.say('rammed', this.tgt, { foe: this, at: [this.x, this.y + 2.5, this.z] }); this.hits_ = (this.hits_ ?? 0) + 1; this.lies(OPEN + Math.min(0.6, 0.15 * (S.falls ?? 0))); this.hurts(this.tgt, 6, { dir: [X, Z] }) }
  lies(n) { this.caught = this.S.time; this.go('stuck'); this.open = this.most = n; this.S.say('stuck', this.tgt, { foe: this }); this.S.say('kneel', this.tgt, { foe: this }) }
  turn(a, k, dt) { this.yaw += clamp(wrap(a - this.yaw), -k * dt, k * dt) }
  shifts(X, Z) { const A = this.stage, x = this.x + X, z = this.z + Z, r = hyp(x - A.x, z - A.z), q = Math.min(1, (A.r - 3) / (r || 1)), X_ = A.x + (x - A.x) * q, Z_ = A.z + (z - A.z) * q; if (this.bars(X_, Z_) && !this.bars(this.x, this.z)) { this.barred = this.S.time; if (!this.bars(X_, this.z)) this.x = X_; else if (!this.bars(this.x, Z_)) this.z = Z_; return } this.x = X_; this.z = Z_ }
  goes(far, a, v, dt) { if (far < 0.5 && far > -1.6) return; const w = Math.min(v, Math.abs(far) * 1.6) * Math.sign(far); this.v = Math.abs(w); this.shifts(fx(a) * w * dt, fz(a) * w * dt); this.vx = fx(a) * w; this.vz = fz(a) * w }
  // she is where the boards say a train will not be, on the other side of the hall
  away() { const S = this.S, A = this.stage; let b = null, q = -1e9; for (let i = 0; i < 10; i++) { const w = S.R() * 6.283, r = A.r * (0.35 + 0.35 * S.R()), x = A.x + fx(w) * r, z = A.z + fz(w) * r, d = hyp(x - this.x, z - this.z), v = (this.act === 1 && decks().length && Math.abs(z - STRIP) < 4 || this.bars(x, z) ? -30 : 0) + Math.min(d, 15) + 0.6 * Math.min(9, ...S.people.filter((p) => p.s !== 'down').map((p) => hyp(p.x - x, p.z - z))); if (v > q) { q = v; b = [x, z] } } this.moved_ = S.time; const d = hyp(b[0] - this.x, b[1] - this.z); this.jump = { away: true, a: [this.x, this.y, this.z], b: [b[0], A.y, b[1]], time: clamp(d / 15, 0.6, 1), high: 2.5 + d * 0.1 }; for (const p of S.people) if (p.s !== 'down' && p.s !== 'taken' && gap(this, p) < this.r + 2.4 && Math.abs(p.y - this.y) < 2) S.toss(p, [fx(to(this, p)), fz(to(this, p))], 0.42, 4.2); this.go('leaps'); S.say('leaps', this.tgt, { foe: this, away: true }) }
  rests(idle) { this.moved_ ??= this.S.time; if (!this.chase && this.S.time - this.moved_ > 11.5) return this.away(); this.go('idle'); this.idle = idle ?? [0.8, 0.6, 0.45][this.act] * (0.8 + 0.4 * this.S.R()) / (1 + 0.1 * (this.S.crew.length - 1)) }
  starts() { const S = this.S, n = this.act; this.begun = true; if (S.o.only) this.string = S.o.only.split('+'); else { const L = ACTS[n], Q = (this.bags[n] ??= L.map((_, i) => i).reverse()); if (!Q.length) Q.push(...L.map((_, i) => i).sort(() => S.R() - 0.5)); this.string = L[Q.pop()].slice() } this.i = 0; this.begin() }
  // a sign lasts whole beats. For whoever keeps falling it is one beat longer
  begin() { const S = this.S, T = this.tgt, k = (this.k = this.move = this.string[this.i]), b = BLOWS[k]; this.b = { ...b, tell: b.tell + (b.tell < 2 && (S.falls ?? 0) >= 2 ? 1 : 0) }; this.met.clear(); this.lit = this.went = this.fell = false; this.from = null; this.blowN++; this.side = k === 'call' && this.line ? (Math.abs(Math.sin(to(this, this.line) - this.yaw)) < 0.4 ? 0 : Math.sin(to(this, this.line) - this.yaw) > 0 ? 1 : -1) : 1; this.go('blow'); S.say('tell', T, { foe: this, k }) }
  blows(dt, T, a, d) { const S = this.S, b = this.b, t = this.t, left = b.tell - t; if (left < LIT && !this.lit && b.shape) { this.lit = true; S.say('lit', T, { foe: this, k: this.k }) }
    if (left > 0.3 && T && this.k !== 'call') { this.turn(a, this.k === 'lash' || this.k === 'roll' ? 2.6 : 1.4, dt); if (this.k === 'lash' || this.k === 'stomp') this.goes(d - 3.4, a, 2.4, dt) }
    if (t >= b.tell && !this.went) { this.went = true; this.from = { x: this.x, z: this.z }; S.say(this.k === 'call' ? 'calls' : 'blow', T, { foe: this, k: this.k, at: [this.x, this.y + 3, this.z] }) }
    if (b.go && t > b.tell && t < b.tell + b.dur) { const x = this.x, z = this.z; this.shifts(fx(this.yaw) * b.go / b.dur * dt, fz(this.yaw) * b.go / b.dur * dt); this.v = hyp(this.x - x, this.z - z) / dt; /* a wheel that rolls into a wagon falls over, like one a train has caught, but not for so long */ if (this.barred === S.time && this.k === 'roll') { S.say('rammed', T, { foe: this, at: [this.x, this.y + 1.5, this.z] }); this.string = []; this.lies(2.2); return 0 } }
    if (b.turns && t > b.tell + b.dur) this.turn(a, b.turns, dt)
    if (t >= b.tell + b.at && !this.fell) { this.fell = true; if (b.heavy && !b.go) { const D = this.danger; S.say('slam', T, { foe: this, k: this.k, at: [D.x, D.y + 0.1, D.z] }) } }
    if (b.shape && t >= b.tell + b.at && t < b.tell + b.dur) this.lands()
    if (t > b.tell + b.dur + (b.stuck ? 0.3 : 0.34) && (b.stuck || this.beat0(dt) || t > b.tell + b.dur + 1.2)) { if (b.stuck) this.lies(b.short + Math.min(0.8, 0.2 * (S.falls ?? 0))); else if (++this.i < this.string.length && S.people.some((p) => p.s !== 'down')) { this.tgt = this.pick() ?? T; this.begin() } else this.rests() } return this.s !== 'blow' || t > b.tell + b.dur || !b.shape ? 0 : left < LIT ? 1 : 0.35 * clamp(t / 0.4) }
  lands() { const S = this.S, b = this.b, D = this.danger; if (!D) return; for (const p of S.people) { if (this.met.has(p) || p.s === 'down' || p.y > this.stage.y + (b.up ?? 3.2) || p.y < this.stage.y - 1.5) continue; if (this.k === 'roll' ? gap(this, p) > this.r + 1.2 : !inside(D, p)) continue
      const q = to(this, p), f = this.k === 'roll' ? this.yaw + (Math.sin(q - this.yaw) < 0 ? -1 : 1) * 1.1 : q, how = S.strike(p, { by: this, dir: [fx(f), fz(f)], push: b.heavy ? 11 : 8, up: b.heavy ? 5 : 2, heavy: b.heavy, power: 1 }); if (!how) continue; this.met.add(p); if (how === 'hurt') p.sore = S.time + 4; if (how === 'parry') return } }
  // ---- what is done to it
  struck(m, h) { if (this.open <= 0 || this.s === 'turn') return 'shut'; this.hurts(m, h.power, h); return 'hit' }
  hurts(m, n, h) { const S = this.S; this.hp -= n * S.force(m); this.sqv = -4; if (TURNS[this.act] !== undefined && this.hp <= this.full * TURNS[this.act]) { this.hp = this.full * TURNS[this.act]; for (const p of S.people) if (p.s !== 'down' && p.hp < 3) { p.hp = 3; S.say('mended', p) } this.open = 0; this.string = []; if (m) m.stop = 0.14; this.stop = 0.14; S.say('finish', m, { foe: this, at: h.at ?? [this.x, this.y + 1.8, this.z], dir: h.dir }); this.act++; this.halls(this.act); this.go('turn'); return } if (this.hp <= 0) this.dies(m, h.dir) }
  // thrown back, she goes some steps backwards. A wheel that is thrown back falls over
  // whoever has the step lets her run into nothing: she stumbles on, and if a track lies there, onto it
  trips() { if (this.s !== 'blow' || this.face === 2 || this.tripped > this.S.time) return; this.tripped = this.S.time + 3; this.string = []; this.pushed = -3.4; this.go('hurt'); this.S.say('trips', this.tgt, { foe: this, at: [this.x, this.y, this.z] }) }
  parried(m) { this.string = []; /* long since a train caught her: a blow thrown back brings her to her knees as well */ if (this.face === 2 || this.S.time - (this.caught ??= this.S.time) > 22) { this.caught = this.S.time; this.lies(1.7); return } this.pushed = this.S.finds?.has(m, 'ram') ? 5.4 : 3.6; this.go('hurt') }
  gains(all) { if (!all || this.chase || this.s === 'dead' || this.s === 'turn') return; const top = this.full * (TURNS[this.act - 1] ?? 1), f = this.S.falls ?? 0; this.hp = lerp(this.hp, top, f > 5 ? 0 : 0.35 / (1 + f * 0.5)) }
  dies(by, dir) { super.dies(by, dir); this.open = 0; this.halls(0) }
}
