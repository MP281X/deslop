// What a boss does besides, when there are many of you. Not more health: more at once, so that eight have eight things to do. Rules only
//   seconds  a second blow, and a third and fourth, each at somebody he is not looking at. It throws you off your feet and costs a quarter of a blow. The Understudy sends a copy that fights, the others what belongs to their place
//   carriers small ones that rise from his ink. Let alone they hop back to him and he has some of it again
//   wicks    from five people on: cold lamps round his floor. A few blows light one, it burns for a while, his small ones hop there and put it out, and he runs it over. While they burn everybody hits harder; when all of them burn at once their light goes through him. So there is always something to do away from him
//   proof    thrown back once he stands firm for a while: nobody holds him still by hitting in turns (rules.js asks firm())
import { Foe } from './rules.js'
import { Blot } from './small.js'
import { Prop } from './finds.js'
import { TURNS } from './acts.js'
import { inside } from './shape.js'
import { clamp, hyp, near, fx, fz, to, gap, spot, wrap } from './math.js'
// what falls or runs. run: it comes along the lane, so many metres a second, and is jumped
const BY = {
  doorman: { from: 'door', tell: 1.25, w: 0.95, run: 26 }, stray: { from: 'edge', tell: 1.35, w: 1.35, run: 17, up: 0.6 }, plumb: { tell: 1.35, l: 2.1 }, conductor: { tell: 2, l: 2.2, beat: 1 }, mason: { tell: 1.35, l: 2.3 } }
export const seconds = (n) => (n < 2 ? 0 : Math.min(4, Math.ceil((n - 1) / 2))), carriers = (n) => (n < 3 ? 0 : Math.min(4, Math.round(n * 0.45)))
const ACTS = new Set(['swing', 'slip', 'parry', 'bounce', 'takes'])
const FEEDS = 0.035, IDLE = new Set(['sees', 'turn', 'rise', 'slip', 'drift', 'works', 'beat', 'sleep', 'dead', 'swim'])
export class Second extends Foe {
  constructor(S, C, i) { super(S, { kind: 'second', solid: false, ghost: true, second: true, r: 0.3, h: 0.2, hp: 1, s: 'rest' }); this.C = C; this.i = i; this.wait = 2.5 + i * 1.3; this.met = new Set(); this.blowN = 0 }
  get wide() { return 0 } get attacks() { return this.s === 'blow' && this.t < this.b.tell + this.b.dur } set attacks(v) { void v }
  eta(m) { const b = this.b; if (this.s !== 'blow') return 9; return b.tell - this.t + (b.run && m ? clamp(((m.x - this.x) * fx(this.yaw) + (m.z - this.z) * fz(this.yaw)) / b.run, 0, b.dur) : 0.04) }
  get danger() { const b = this.b; if (!this.attacks || b.wait > this.t) return null; const o = { x: this.x, y: this.y, z: this.z, yaw: this.yaw, fill: clamp(this.t / b.tell), hot: this.t > b.tell - 0.1 }; return b.run ? { k: 'lane', w: b.w, a: 0, l: this.l, ...o } : { k: 'disc', l: b.l, ...o } }
  // the one he is not looking at and whom it has been longest since
  whom() { const { S, C } = this; let q = null, best = 1e9; for (const p of S.people) { if (p.s === 'down' || p.s === 'taken' || p.gone || !C.here(p) || !C.near(p) || C.seconds.some((o) => o !== this && o.s === 'blow' && o.tgt === p)) continue; const c = (p.meant ?? -99) + (p === C.of.tgt ? 7 : 0) + (p.sore > S.time ? 6 : 0) + S.R(); if (c < best) { best = c; q = p } } return q }
  step(dt) { const { S, C } = this, B = C.of; if (!B) { this.gone = true; return } if (this.s === 'rest') { if (this.t < this.wait || IDLE.has(B.s)) return; const K = BY[B.kind], p = this.whom(); if (!p) return; if (K.beat) { const c = S.clock ?? S.time; if (c % 1 > 0.05) return }
      p.meant = S.time; this.tgt = p; this.b = { sure: true, aside: K.up ? 0 : 1, up: K.up, w: K.w, l: K.l, run: K.run, tell: K.tell * (K.beat ? 1 : S.ease), dur: 0.12 }; this.met.clear(); this.fell = false; this.blowN++; this.go('blow'); if (K.run) this.begins(K, p); this.aims(1); S.say('stirs', p, { foe: this }); return }
    const b = this.b, t = this.t; if (t < b.tell - 0.55) this.aims(Math.min(1, dt * 12)); if (t < b.tell) return
    if (!this.fell) { this.fell = true; S.say('drops', this.tgt, { foe: this, of: B.kind, at: [this.x, this.y + 0.1, this.z], l: b.l ?? 1.4 }) }
    const D = this.danger, f0 = b.run * (t - b.tell); if (D) for (const p of S.people) { if (this.met.has(p) || p.s === 'down' || p.y > this.y + (b.up ?? 2.6) || p.y < this.y - 1.6 || !inside(D, p)) continue; if (b.run) { const v = (p.x - this.x) * fx(this.yaw) + (p.z - this.z) * fz(this.yaw); if (Math.abs(v - f0) > 1.1) continue } const a = b.run ? this.yaw : gap(this, p) > 0.2 ? to(this, p) : 0; this.met.add(p); if (p.s === 'taken' || p.inv > 0 || p.s === 'roll') { if (p.s === 'roll') S.say('slip', p, { foe: this }); continue } S.toss(p, [fx(a), fz(a)], 0.6, 5); S.nick(p); S.say('rung', p, { foe: this, at: [p.x, p.y + 1, p.z] }) }
    if (t > b.tell + b.dur) { this.go('rest'); this.wait = 1.5 + S.R() * 1.4 } }
  // where it comes from: one of his doors, or the rim of the floor
  begins(K, p) { const { S, C } = this, B = C.of, A = B.stage; if (K.from === 'door') { const L = B.doors.map((d, i) => [gap(d, p) + S.R() * 14, d, i]).sort((a, b) => a[0] - b[0]), [, d, i] = L[0]; this.x = d.x; this.z = d.z; (B.extra ??= [0, 0, 0])[i % 3] = S.time + this.b.tell + 0.7 } else { const a = S.R() * 6.283; this.x = A.x + fx(a) * (A.r - 0.5); this.z = A.z + fz(a) * (A.r - 0.5) } this.y = A.y; this.yaw = to(this, p) }
  aims(k) { const b = this.b, p = this.tgt; if (b.run) { this.yaw += wrap(to(this, p) - this.yaw) * k; this.l = Math.min(gap(this, p) + 7, 2 * this.C.of.stage.r); b.dur = this.l / b.run; return } const X = p.x + p.vx * 0.2, Z = p.z + p.vz * 0.2; this.x += (X - this.x) * k; this.z += (Z - this.z) * k; this.y = this.S.land.floor(this.x, this.z, p.y + 0.6) }
  struck() { return '' } trod() {}
}
export const HELD = 3.2
export const wicks = (n) => (n < 5 ? 0 : n < 7 ? 3 : 4), BURNS = 15, FLARE = 0.05
export class Wick extends Prop {
  constructor(S, C, o) { super(S, { kind: 'wick', r: 0.24, h: 2.4, lit: 0, k: 0, burn: 0, tip: 0, ...o }); this.C = C }
  struck(m, h) { if (this.lit || this.tip > 0.1) return ''; this.k += h.power > 1 ? 0.6 : 0.35; const at = [this.x, this.y + 1.8, this.z]; if (this.k < 1) { this.S.say('smoulders', m, { at }); return 'prop' } this.lit = this.k = 1; this.burn = BURNS; m.lately = this.S.time; this.C.kindled(m, this); return 'prop' }
  out(how) { this.lit = this.k = this.burn = 0; if (how) this.S.say('snuffed', null, { at: [this.x, this.y + 1.9, this.z], how }) }
  step(dt) { this.t += dt; const S = this.S, B = this.C.of; this.y = S.land.floor(this.x, this.z, this.y + 0.8); if (!B) return; const by = B.s !== 'dead' && gap(this, spot(B, this)) < B.r + 0.35 && !(B.hid > 0.5) && Math.abs(B.y - this.y) < 2; if (by && this.tip < 0.5) { if (this.lit) this.out('trod'); this.down = 2.5 } if (this.down > 0) this.down -= dt; this.tip += ((this.down > 0 ? 1 : 0) - this.tip) * near(this.down > 0 ? 16 : 4, dt); if (this.lit) { this.burn -= dt; if (this.burn < 0) this.out('burnt') } else if (this.k) this.k = Math.max(0, this.k - 0.05 * dt) }
}
// ---- the chain that belongs to all: every blow, bounce, parry unlike the last one, by anybody. A heavy cut into an open boss cashes it in as one big number
const LINKS = { hit: (e) => 'c' + (e.air ? 'a' : e.n) + (e.again ? 'x' : ''), bounce: () => 'b', parry: () => 'p', knock: () => 'k', torn: () => 't', dead: () => 'd', slip: () => 's', stone: () => 'w' }, HOLD = HELD, MOST = 24
export class Crowd {
  constructor(S) { this.S = S; S.crowd = this; this.of = null; this.seconds = []; S.hears.push((e) => { if (e.t === 'begin' && e.foe?.boss) this.begins(e.foe); else if (e.t === 'dead' && e.foe === this.of) this.ends(); if (e.who?.person && ACTS.has(e.t)) e.who.lately = S.time; if (e.t === 'raise' && e.by?.person) e.by.lately = S.time; this.links(e) }); this.n = 0; this.last = ''; this.till = 0 }
  begins(B) { this.ends(); this.of = B; this.t = 0; this.since = this.S.time; this.wait = 7; this.fresh = 0; this.act = -1; this.seconds = []; this.duels = B.duel ? [] : null }
  ends() { const S = this.S; this.in = null; this.wicks = []; S.props = S.props.filter((p) => p.kind !== 'wick'); for (const o of this.seconds) o.gone = true; for (const f of S.foes) if (f.brings) f.dies(null, [0, 0]); this.duels?.forEach((c) => c.tears()); this.seconds = []; this.of = null }
  links(e) { const S = this.S, m = e.who, f = LINKS[e.t]; if (!f || !m?.person || m.rival && !m.ally || e.burst || S.end || e.t === 'dead' && e.foe?.boss) return; const k = f(e) + m.id; if (S.time > this.till) { this.n = 0; this.last = ''; this.by = [] } if (k === this.last) { this.till = Math.max(this.till, S.time + 1.2); return } this.last = k; this.n = Math.min(MOST, this.n + 1); this.till = S.time + HOLD; (this.by ??= []); if (!this.by.includes(m.id)) this.by.push(m.id)
    if (e.t === 'hit' && e.big && !e.again && e.foe?.boss && this.n >= 7) this.cash = { m, foe: e.foe, at: e.at, dir: e.dir } }
  // one blow for all that was linked
  bursts() { const S = this.S, { m, foe, at, dir } = this.cash, n = this.n, by = this.by; this.cash = null; this.n = 0; this.last = ''; this.till = 0; this.by = []; if (foe.s === 'dead') return; const how = foe.struck(m, { power: 0.17 * n, dir, at, n: 3, burst: true }); if (how === 'hit') S.say('burst', m, { n, by, foe, at, dir }) }
  // ---- the lamps round his floor
  sets(n) { const S = this.S, B = this.of, A = B.stage, L = this.wicks, a0 = S.R() * 6.283, c = Math.cos(A.yaw ?? 0), s = Math.sin(A.yaw ?? 0), W = (A.w ?? A.r * 2) / 2, D = (A.d ?? A.r * 2) / 2; for (let i = 0; i < n; i++) for (let j = 0; j < 14; j++) { const a = a0 + i / n * 6.283 + (j % 2 ? 1 : -1) * Math.ceil(j / 2) * 0.17, m = 2.6 + (j > 7 ? 1.6 : 0), u = fx(a) * (W - m), v = fz(a) * (D - m), x = A.x + u * c + v * s, z = A.z - u * s + v * c, y = S.land.floor(x, z, A.y + 1); if (Math.abs(y - A.y) > 0.8 || S.land.wall(x, z, y + 0.3) || L.some((q) => hyp(q.x - x, q.z - z) < 5)) continue; const w = new Wick(S, this, { x, y, z, yaw: to({ x, z }, A) }); L.push(w); S.props.push(w); break } }
  get lit() { return this.wicks?.filter((w) => w.lit).length ?? 0 }
  kindled(m, w) { const S = this.S, n = this.lit, all = n === this.wicks.length; S.say('kindled', m, { foe: w, n, at: [w.x, w.y + 2, w.z] }); if (!all) return; const B = this.of; for (const q of this.wicks) q.burn = Math.min(q.burn, 0.6); const q = B.stone ? 'left' : 'hp', full = B.stone ?? B.full; B[q] = Math.max(Math.min(B[q], full * ((TURNS[B.act] ?? 0) + 0.012)), B[q] - full * FLARE); S.say('flare', m, { foe: B, at: [B.x, B.y + B.h * 0.6, B.z], from: this.wicks.map((q) => [q.x, q.y + 2.2, q.z]) }) }
  // so much of his ink he has again, never more than this part of the fight began with
  feeds(k) { const B = this.of; if (!B || B.s === 'dead' || !this.top) return; const q = B.stone ? 'left' : 'hp'; B[q] = Math.max(B[q], Math.min(this.top, B[q] + (B.stone ?? B.full) * k)) }
  // who takes part. Somebody who has put the phone away does not count, and nothing is sent at them
  here(p) { return this.S.time - Math.max(p.lately ?? -99, this.since) < 15 }
  near(p) { const B = this.of, A = B.stage; return B.on ? B.on(p) : hyp(p.x - A.x, p.z - A.z) < A.r }
  // the computer's people do not stand in a ring round him: two at most are within his reach, you counted. The others have something else to do (minds.js)
  may(m) { if (!this.of || !m.helper) return true; if (!this.in || this.S.time > (this.asked ?? 0)) { this.asked = this.S.time + 0.4; const B = this.of, L = this.S.people.filter((p) => p.s !== 'down' && p.s !== 'taken' && !p.gone), you = L.filter((p) => !p.helper && gap(p, B) < B.r + 6).length, n = Math.max(1, 2 - you), d = (p) => gap(p, B) + (this.in?.has(p) ? -3 : 0) + Math.max(0, (p.turned ?? -99) + 5 - this.S.time) * 2; const was = this.in; this.in = new Set(L.filter((p) => p.helper).sort((a, b) => d(a) - d(b)).slice(0, n)); if (was) for (const p of was) if (!this.in.has(p)) p.turned = this.S.time } return this.in.has(m) }
  // he has just been thrown back: may he be again?
  firm(f) { const n = this.S.crew.length; if (n < 3 || !f.boss) return false; if (this.S.time < (f.proof ?? 0)) return true; f.proof = this.S.time + 3 + 0.6 * n; return false }
  step(dt) { if (this.cash) this.bursts(); const S = this.S, B = this.of; if (!B) return; if (!S.foes.includes(B)) return this.ends(); const n = S.crew.filter((p) => this.here(p)).length; this.t += dt; if (B.act !== this.act) { this.act = B.act; this.top = B.stone ?? B.hp }
    // one may leave him. Then his ink grows again
    this.away = S.people.some((p) => p.s !== 'down' && this.near(p)) ? 0 : (this.away ?? 0) + dt; if (this.away > 4 && !S.crew.some((p) => p.s === 'down')) this.feeds(0.02 * dt)
    if (IDLE.has(B.s)) return; const want = seconds(n)
    if (this.duels) { this.duels = this.duels.filter((c) => c.s !== 'dead'); if (this.duels.length < want && (this.fresh -= dt) < 0) { this.fresh = 5 / want; const c = B.duel(this.duels); if (c) this.duels.push(c) } } else while (this.seconds.length < want) { const o = new Second(S, this, this.seconds.length); this.seconds.push(o); S.foes.push(o) }
    const L = S.foes.filter((f) => f.brings && f.s !== 'dead'); if ((this.wait -= dt) < 0 && L.length < carriers(n)) { this.wait = L.length + 1 < carriers(n) ? 1.2 : 9; this.rises() }
    for (const b of L) if (b.s !== 'hurt' && b.s !== 'dazed' && b.ground && b.life > 3 && this.home(b)) { b.gone = b.fed = true; b.solid = false; this.feeds(FEEDS); S.say('feeds', null, { foe: B, at: [b.x, b.y + 0.4, b.z] }) } else b.life = (b.life ?? 0) + dt
    const N = wicks(S.crew.length); if (N && !this.wicks?.length && this.t > 4) this.sets(N); if (this.wicks) for (const b of L) { const w = this.wicks.filter((q) => q.lit).sort((p, q) => gap(p, b) - gap(q, b))[0]; b.brings = w ?? B; if (w && b.ground && gap(w, b) < 1.1 && b.s !== 'hurt' && b.s !== 'dazed') { w.out('blot'); b.life = 0 } } }
  home(b) { const B = this.of; if (b.brings !== B) return false; if (B.local && B.rim) return B.local(b.x, b.z)[1] < 2; return gap(b, spot(B, b)) < B.r + 1.3 }
  // out of his ink, away from everybody, on his floor
  rises() { const S = this.S, B = this.of, A = B.stage; let best = null, q = -1; for (let i = 0; i < 14; i++) { const a = S.R() * 6.283, r = 4 + S.R() * 0.5 * Math.min(A.w, A.d), o = { x: A.x + fx(a) * r, z: A.z + fz(a) * r }; o.y = S.land.floor(o.x, o.z, A.y + 1); if (Math.abs(o.y - A.y) > 1 || S.land.wall(o.x, o.z, o.y) || !(B.on?.(o, -1) ?? true) || B.rim && B.local(o.x, o.z)[1] < 8) continue; const d = Math.min(9, ...S.people.map((p) => gap(p, o))) + Math.min(6, gap(o, B)) * 0.6; if (d > q) { q = d; best = o } } if (!best) return; const b = new Blot(S, { ...best, brings: B, hp: 4 }); b.home = [best.x, best.y, best.z]; S.foes.push(b); S.say('rises', null, { foe: b, at: [b.x, b.y, b.z] }) }
}
