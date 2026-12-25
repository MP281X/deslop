// What stands about: chests, what jumps out of them, cold lamps, and at night the shades. Rules only. One rule for all: walking past does nothing, a hit opens, takes or lights it.
// A charm changes what you do already, it never needs a button: after your heavy cut, your parry, your landing, your roll, on a wall. Three at most, the newest pushes the oldest out
// Every place has one of its own, which helps most against whoever waits at its end, and two that differ from run to run. A chest holds one or several, for as many as you are. Whoever hits a thing has it, nobody else: you decide who
// What you take makes you stronger, and blacker, for all to see (taken). At the end it is counted (ending.js)
import { Foe } from './rules.js'
import { clamp, hyp, near, wrap, fx, fz, to, gap } from './math.js'
export const CHARMS = ['echo', 'sun', 'weight', 'step', 'nail', 'ram', 'claw'], SLOTS = 3, GLOW = 8.5, BLACK = 0.07 // so much blacker by each, up to two fifths
// whose place, whose end: the parry against the duellist, the nail against doors, the weight on the boat's deck, the ram against her own weight, the claw for whoever has to be climbed, the step to let her stumble before her trains
export const OWN = { understudy: 'sun', doorman: 'nail', stray: 'weight', plumb: 'ram', mason: 'claw', conductor: 'step' }
// the three of this run: its own and two others, never three that were had before. had: list of 'a b c', the caller keeps it
export function three(boss, R, had = []) { const own = OWN[boss] ?? CHARMS[Math.floor(R() * CHARMS.length)], L = CHARMS.filter((k) => k !== own), all = L.flatMap((a, i) => L.slice(i + 1).map((b) => [a, b])), key = (q) => [own, ...q].sort().join(' '); let free = all.filter((q) => !had.includes(key(q))); if (!free.length) { for (const q of all) had.splice(had.indexOf(key(q)), 1); free = all } const q = free[Math.floor(R() * free.length)]; had.push(key(q)); return [own, ...(R() < 0.5 ? q : [q[1], q[0]])] }
// echo: your heavy cut comes again by itself. sun: cut something back and all around you are blinded. weight: you come down like a stone. step: roll out from under a blow and your next cut is a heavy one, and she who struck stumbles on. nail: your heavy cut nails small ones to the spot, and whoever wants to leave finds the door stuck. ram: what you push goes much further. claw: you climb faster, and nothing shakes you off
// so many things lie in a chest for so many people
export const holds = (n) => Math.min(4, 1 + Math.floor(n / 2.5))
export const ARMS = ['spear', 'hammer', 'hook', 'shield', 'umbrella']
export class Prop { constructor(S, o) { this.S = S; Object.assign(this, { yaw: 0, r: 0.5, h: 0.8, t: 0, prop: true, solid: true, heavy: true, firm: true, s: '' }, o) } struck() { return 'prop' } step(dt) { this.t += dt } }
export class Chest extends Prop {
  constructor(S, o) { super(S, { kind: 'chest', r: 0.62, h: 0.75, open: 0, shake: 0, ...o }) }
  struck(m) { if (this.open) return ''; this.shake = 1; if (this.night && !this.S.night) { this.S.say('locked', m, { at: [this.x, this.y + 0.6, this.z] }); return 'prop' } this.opens(m); return 'prop' }
  opens(m) { const S = this.S; this.open = 0.001; const L = this.arm ? [this.arm] : this.in ?? S.finds.some(holds(S.crew.length)); L.forEach((k, i) => { const a = to(this, m) + (i - (L.length - 1) / 2) * 0.9; S.props.push(new Charm(S, { k, x: this.x, y: this.y + 0.8, z: this.z, vx: fx(a) * 2.1, vz: fz(a) * 2.1, vy: 7.5 })) }); for (const p of S.people) if (gap(this, p) < 6 && p.s !== 'down') p.hp = 3; S.say('chest', m, { at: [this.x, this.y + 0.7, this.z] }) }
  step(dt) { this.t += dt; this.shake = Math.max(0, this.shake - dt * 4); if (this.open) this.open = Math.min(1, this.open + dt * 3.4) }
}
// it lies there turning until somebody hits it
export class Charm extends Prop {
  constructor(S, o) { super(S, { kind: 'charm', r: 0.4, h: 1.2, heavy: false, ...o }) }
  step(dt) { this.t += dt; if (!this.rest) { this.vy -= 20 * dt; this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt; const g = this.S.land.floor(this.x, this.z, this.y + 0.4); if (this.vy < 0 && this.y <= g) { this.y = g; this.rest = true } } }
  struck(m) { if (this.t < 0.45 || this.gone) return ''; if (m.rival && !m.ally) { if (m.bag) return ''; this.gone = true; m.bag = this.k; m.taken = (m.taken ?? 0) + 1; this.S.say('snatch', m, { at: [this.x, this.y + 0.8, this.z] }); this.S.folk.flees(m, m.mate?.mind?.lead ?? this.S.people[0]); return 'prop' } if (!CHARMS.includes(this.k)) { const old = m.arm ?? 'blade'; m.arm = this.k; this.gone = true; if (!this.had) m.taken = (m.taken ?? 0) + 1; const a = m.yaw + 2.2; this.S.props.push(new Charm(this.S, { k: old, had: true, x: m.x, y: m.y + 1, z: m.z, vx: fx(a) * 2.4, vz: fz(a) * 2.4, vy: 5 })); this.S.say('takes', m, { k: this.k, arm: true, at: [this.x, this.y + 0.8, this.z] }); return 'prop' } const L = (m.charms ??= []); if (L.includes(this.k)) { this.S.say('locked', m, { at: [this.x, this.y + 0.8, this.z] }); return 'prop' } this.gone = true; L.push(this.k); m.taken = (m.taken ?? 0) + 1; if (L.length > SLOTS) this.S.finds.lets(m, L[0]); this.S.say('takes', m, { k: this.k, at: [this.x, this.y + 0.8, this.z] }); return 'prop' }
}
// a lamp somebody has to light. Its light is a safe place at night: it mends, and no shade comes near
export class Lamp extends Prop {
  constructor(S, o) { super(S, { kind: 'lamp', r: 0.22, h: 2.4, lit: 0, k: 0, ...o }) }
  struck(m) { if (this.lit) return ''; this.k = Math.max(this.k, 0.15); this.S.say('smoulders', m, { at: [this.x, this.y + 1.8, this.z] }); return 'prop' }
  step(dt) { this.t += dt; const S = this.S; if (this.lit) { if (S.night || S.run) for (const p of S.people) if (gap(p, this) < GLOW && p.s !== 'down' && p.hp < 3 && S.calm > 1.5) { p.warm = (p.warm ?? 0) + dt; if (p.warm > 2.2) { p.warm = 0; p.hp++; S.say('mended', p) } } return } if (!this.k) return; const n = S.people.filter((p) => p.s !== 'down' && gap(p, this) < 3.4 && Math.abs(p.y - this.y) < 3).length; this.k += n ? dt / (n > 1 ? 1.2 : 2.6) : -dt / 3; if (this.k <= 0) this.k = 0; else if (this.k >= 1) { this.lit = 1; S.say('lamp', null, { foe: this, at: [this.x, this.y + 2, this.z] }) } }
}
// the shadow of one who is still at work. Hit it, and he is the next. fade: 0 whole, 1 gone in shreds
export class Call extends Prop {
  constructor(S, o) { super(S, { kind: 'call', r: 1.4, h: 3, fade: 1, ...o }) }
  struck(m) { if (this.going || this.t < 0.8) return ''; this.S.say('called', m, { k: this.of, at: [this.x, this.y + 1.4, this.z] }); this.S.run.goes(this); return 'prop' }
  step(dt) { this.t += dt; this.fade = this.going ? Math.min(1, this.fade + dt / 1.1) : Math.max(0, this.fade - dt / 1.1) }
}
// a paper screen in the north. c: { x, y, z, yaw, w, h, hp, struck([x, z]), broken }
export class Screen extends Prop {
  constructor(S, c) { super(S, { kind: 'screen', c, x: c.x, y: c.y, z: c.z, yaw: c.yaw + Math.PI / 2, long: c.w / 2 - 0.4, r: 0.4, h: c.h }) }
  struck(m, h) { if (this.c.broken) return ''; this.c.struck(h?.dir ?? [fx(m.yaw), fz(m.yaw)]); this.solid = !this.c.broken; this.S.say('screen', m, { at: [this.x, this.y + 1.2, this.z], broken: this.c.broken }); return 'prop' }
}
// it creeps while nobody looks, stands while you face it, and one hit ends it
export class Shade extends Foe {
  constructor(S, o) { super(S, { kind: 'shade', r: 0.36, h: 2.0, hp: 1, s: 'rise', seen: 0, ...o }) }
  get wide() { return 0 }
  get danger() { return this.s === 'claw' && this.t < 0.95 ? { k: 'wedge', w: 1.0, a: 0, l: 2.4, x: this.x, y: this.y, z: this.z, yaw: this.yaw, fill: clamp(this.t / 0.75), hot: this.t > 0.68 } : null }
  eta() { return this.s === 'claw' ? 0.75 - this.t : 9 }
  step(dt) { const S = this.S; this.attacks = this.s === 'claw' && this.t < 0.9; this.red = this.attacks ? 1 : 0; if (this.s === 'dead' || this.s === 'sink') { this.solid = false; if (this.t > 0.6) this.gone = true; return } if (this.s === 'rise') { if (this.t > 1) this.go('hunt'); return } if (!S.night || S.finds.bright(this)) { this.dies(null, [0, 0]); return }
    let q = null, d = 34; for (const p of S.people) { if (p.s === 'down' || Math.abs(p.y - this.y) > 5 || S.finds.bright(p)) continue; const e = gap(p, this); if (e < d) { d = e; q = p } } if (!q) { this.lost = (this.lost ?? 0) + dt; if (this.lost > 3) this.go('sink'); return } this.lost = 0; const a = to(this, q); if (this.s !== 'claw') this.yaw += clamp(wrap(a - this.yaw), -5 * dt, 5 * dt)
    if (this.s === 'claw') { if (this.t > 0.75 && !this.done) { this.done = true; for (const p of S.people) { const g = gap(this, p); if (g < 2.5 && Math.abs(wrap(to(this, p) - this.yaw)) < 1.1 && Math.abs(p.y - this.y) < 1.4) S.strike(p, { by: this, dir: [fx(a), fz(a)], push: 8 }) } } if (this.t > 1.6) { this.go('hunt'); this.rest = 1.2 } return }
    const seen = Math.abs(wrap(to(q, this) - (q.eye ?? q.yaw))) < 0.62; this.still = seen; this.seen = seen ? this.seen + dt : Math.max(0, this.seen - dt * 2); this.rest = Math.max(0, (this.rest ?? 0) - dt); if (this.seen > 6 && d > 4) { this.go('sink'); return } if (d < 2 && !this.rest) { this.go('claw'); S.say('tell', q, { foe: this }); return }
    const v = seen || d < 1.5 ? 0 : d > 9 ? 6.2 : 4.2, k = near(seen ? 20 : 7, dt); this.vx += (fx(a) * v - this.vx) * k; this.vz += (fz(a) * v - this.vz) * k; this.carry(dt) }
  struck(m, h) { this.dies(m, h.dir); return 'hit' } parried(m, b) { this.dies(m, [-b.dir[0], -b.dir[1]]) } trod(m) { this.dies(m, [0, 0]) }
}
export class Finds {
  constructor(S, { chests = [], lamps = [], glows = [] } = {}) { this.S = S; S.finds = this; S.night = false; this.glows = glows; this.lamps = lamps.map((o) => new Lamp(S, o)); S.props.push(...chests.map((o) => new Chest(S, o)), ...this.lamps); this.later = []; this.wait = 6; S.hears.push((e) => this.hear(e)) }
  // glows: the lamps of the land that burn at night by themselves
  bright(o) { return this.S.grey?.free.some((f) => hyp(f.x - o.x, f.z - o.z) < f.r && Math.abs(f.y - o.y) < 8) || this.lamps.some((l) => l.lit && gap(l, o) < GLOW && Math.abs(l.y - o.y) < 5) || this.glows.some((l) => Math.abs(l[0] - o.x) < 6 && hyp(l[0] - o.x, l[2] - o.z) < 6 && l[1] > o.y - 1 && l[1] < o.y + 7) }
  // what a thief lets go of
  // what comes out next: of this run's three the first that somebody still lacks and that does not lie about; after them a weapon
  next() { const S = this.S, lies = new Set(S.props.filter((p) => p.kind === 'charm' && !p.gone).map((p) => p.k)), L = S.run ? S.run.three ?? [] : CHARMS; return L.find((k) => !lies.has(k) && S.crew.some((p) => !p.charms?.includes(k))) ?? ARMS[Math.floor(S.R() * ARMS.length)] }
  // several at once, each another
  some(n) { const S = this.S, L = []; for (let i = 0; i < n; i++) { const lies = S.props.length, k = this.next(); if (!L.includes(k)) L.push(k); S.props.push({ kind: 'charm', k, ghost_: true }); void lies } S.props = S.props.filter((p) => !p.ghost_); return L }
  // it falls from somebody and lies there for whoever wants it: with it goes what it had made of them
  lets(m, k = m.charms?.at(-1)) { const S = this.S; if (!k) return null; m.charms = m.charms.filter((c) => c !== k); m.taken = Math.max(0, (m.taken ?? 0) - 1); const a = (m.yaw ?? 0) + 2.4, c = new Charm(S, { k, x: m.x, y: m.y + 0.9, z: m.z, vx: fx(a) * 1.8, vz: fz(a) * 1.8, vy: 5 }); S.props.push(c); return c }
  spill(o, m) { const S = this.S, k = this.next(); this.toss(k, o, m ? to(o, m) : o.yaw); for (const p of S.people) if (gap(o, p) < 6 && p.s !== 'down') p.hp = 3; S.say('chest', m, { at: [o.x, o.y + 1.2, o.z] }) }
  toss(k, o, yaw) { this.S.props.push(new Charm(this.S, { k, x: o.x, y: o.y + 1, z: o.z, vx: fx(yaw) * 2.4, vz: fz(yaw) * 2.4, vy: 6 })) }
  has(m, k) { return !!m?.charms?.includes(k) }
  round(m, R, f) { for (const q of [...this.S.foes]) if (q.solid && gap(m, q) < R + q.r && Math.abs(q.y - m.y) < 2.5) f(q) }
  hear(e) { const S = this.S, m = e.who; if (!m) return
    if (e.t === 'hit' && e.big && !e.again && this.has(m, 'echo')) this.later.push({ t: 0.34, f: () => { const d = [fx(m.yaw), fz(m.yaw)]; S.say('again', m, { at: [m.x + d[0] * 1.1, m.y + 1, m.z + d[1] * 1.1] }); this.round(m, 2.5, (q) => { const at = [q.x, q.y + Math.min(1, q.h * 0.6), q.z]; if (q.struck(m, { power: 2, dir: d, at, n: 3 }) === 'hit') { q.stop = 0.07; S.say('hit', m, { foe: q, at, dir: d, n: 3, big: true, again: true }) } }) } })
    if (e.t === 'parry' && this.has(m, 'sun')) { S.say('sun', m, { at: [m.x, m.y + 1, m.z] }); this.round(m, 6.5, (q) => { if (q.kind === 'shade') q.dies(m, [0, 0]); else if (q.kind === 'blot' && q.s !== 'dead') q.parried(m, { dir: [fx(to(q, m)), fz(to(q, m))] }); else if (q.boss) q.open = Math.max(q.open ?? 0, 0) + 0.45 }) }
    if (e.t === 'hit' && e.big && this.has(m, 'nail') && e.foe) { const q = e.foe; if (q.boss) q.nailed = S.time; else if (!q.heavy && q.s !== 'dead' && q.kind) { q.stop = Math.max(q.stop ?? 0, 1.1); S.say('nailed', m, { foe: q, at: [q.x, q.y, q.z] }) } }
    if (e.t === 'slip' && this.has(m, 'step')) { m.might = S.time + 1.4; e.foe?.trips?.(m) } }
  // whoever carries the weight and falls far enough hits everything where they land
  falls(m) { const air = m.s === 'air' || m.s === 'dive' || m.s === 'glide'; if (air) m.top = Math.max(m.top ?? -1e9, m.y); else { const h = (m.top ?? -1e9) - m.y; m.top = -1e9; if (h > 2.2 && h < 200 && (m.s === 'run' || m.s === 'roll') && this.has(m, 'weight')) { const R = clamp(1.8 + h * 0.25, 2, 5), S = this.S; m.stoned = 0.35; S.say('stone', m, { at: [m.x, m.y + 0.05, m.z], R }); this.round(m, R, (q) => { const d = gap(m, q) || 1, dir = [(q.x - m.x) / d, (q.z - m.z) / d], at = [q.x, q.y + 0.6, q.z]; q.weighs?.(m); if (q.struck(m, { power: 2, dir, at, n: 3 }) === 'hit') S.say('hit', m, { foe: q, at, dir, n: 3, big: true, again: true }) }) } } }
  step(dt) { const S = this.S; for (const p of S.props) p.step(dt); if (S.props.some((p) => p.gone)) S.props = S.props.filter((p) => !p.gone); for (const l of this.later) if ((l.t -= dt) <= 0) l.f(); if (this.later.length) this.later = this.later.filter((l) => l.t > 0); for (const m of S.people) { this.falls(m); m.grip = this.has(m, 'claw') ? 1.4 : 1 /* how fast one climbs: move.js reads it */ }
    const grey = S.run ? S.grey : null; if (!S.night && !(grey && S.people.some((p) => grey.at(p)))) { this.wait = 6; return } if ((this.wait -= dt) > 0) return; this.wait = S.way ? 7 : 3.4; if (S.end || S.foes.some((f) => f.boss && !f.chase) || S.foes.filter((f) => f.kind === 'shade').length >= Math.min(4, 1 + Math.ceil(S.people.length / 2))) return
    const L = S.people.filter((p) => p.s === 'run' && p.ground !== false && !p.wet && !this.bright(p) && (S.night || grey.at(p))), p = L[Math.floor(S.R() * L.length)]; if (!p) return; for (let i = 0; i < 8; i++) { const a = (p.eye ?? p.yaw) + Math.PI + (S.R() - 0.5) * 2.4, r = 9 + S.R() * 6, x = p.x + fx(a) * r, z = p.z + fz(a) * r, y = S.land.floor(x, z, p.y + 2); if (Math.abs(y - p.y) > 2.4 || S.land.wall(x, z, y) || this.bright({ x, y, z })) continue; const f = new Shade(S, { x, y, z, yaw: a + Math.PI }); S.foes.push(f); S.say('rises', p, { foe: f, at: [x, y, z] }); return } }
}
