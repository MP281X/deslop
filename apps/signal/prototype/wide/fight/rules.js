// The fight as rules: people, blows, enemies, the ink that is their health. No picture, no clock of its own, the same on a phone and on the server.
//   const F = new Fight({ land: { floor(x, z, y), wall(x, z, y) }, seed })
//   F.join(me)                    me: { x, y, z, vx, vy, vz, yaw, s, t } as wide/play.js keeps it
//   F.act(me, dt, I, dir, stick)  before that person moves. me.busy: the fight owns state and speeds, moving only carries them
//   F.step(dt)                    once for all: enemies, blows, who pushes whom
//   F.ev                          what happened: { t, who, at, ...}. The picture and the sound read it and empty it
import { clamp, lerp, hyp, near, wrap, fx, fz, to, gap, rng, spot } from './math.js'
// every weapon's cuts: when each arrives, when it is over, from when on the next is in time. The hero is drawn from the same table
import { BLOWS } from '../../look/blows.js'
const arm = (m) => BLOWS[m.arm] ?? BLOWS.blade
export const LATE = 0.26, DULL = { at: 0.1, end: 0.42 } // so long after a cut the next still belongs to it; a cut out of time is dull and does nothing
export const ROLL = { end: 0.6, safe: [0.04, 0.42] }, PARRY = 0.17
export const HOP = { low: 8.4, high: 11.4, dive: 13, time: 0.16 } // thrown up by what you land on; higher if you press just then
export const LIVES = 3, DOWN = 3.2, SORE = 1.1, THROWN = 0.95, RISE = 0.5 // a heavy blow throws them off their feet: so long until they stand again
const WARM = 0.07 // each lamp that burns round his floor (crowd.js)
const FLY = new Set(['air', 'glide', 'dive'])
export const NICK = 0.25 // a shove from another person costs a quarter of a blow, and never the last
export class Fight {
  constructor(o) { this.o = o; this.land = o.land; this.R = rng(o.seed ?? 1); this.people = []; this.foes = []; this.places = []; this.props = []; this.hears = []; this.ev = []; this.time = 0; this.turns = 0; this.calm = 9; this.ids = 0 }
  // who stands together against the enemies: rivals only once they have joined
  // how many hands there are for his health: the computer's people go in only by two, so three of them are worth one of you
  get weight() { const L = this.crew, h = L.filter((p) => p.helper).length; return Math.max(1, L.length - h + Math.min(h, 3) * 0.3 + Math.max(0, h - 3) * 0.05) }
  // whoever has found much hits harder for it, and the longer the grey was left to grow the more ink he has
  force(m) { return this.help * (1 + WARM * (this.crowd?.lit ?? 0)) * (1 + 0.08 * Math.min(8, m?.taken ?? 0)) } get hard() { return this.grey?.hard ?? 1 }
  get crew() { return this.people.filter((p) => !p.rival || p.ally) }
  // everybody who may hit you just now, enemies and rivals
  get blows() { return this.folk ? [...this.foes, ...this.folk.signs] : this.foes }
  say(t, who, v = {}) { const e = { t, who, ...v }; this.ev.push(e); for (const f of this.hears) f(e) }
  join(m, o = {}) { Object.assign(m, { id: this.people.length, hp: LIVES, inv: 0, n: 0, rest: 9, real2: 9, stop: 0, press: null, pressed: 9, guard: 0, busy: false, pose: null, air: null, hops: 0, jumpAt: 9, r: 0.32, h: 1.75, person: true, ...o }); this.people.push(m); return m }
  // ---- what a person does with the three words
  go(m, s) { m.s = s; m.t = 0; m.done = false; m.busy = s === 'cut' || s === 'hurt' || s === 'down' || s === 'parry' || s === 'taken' || s === 'giant' }
  // whom a blow is meant for: near, before you or where you push. up: how far above or below still counts
  aim(m, dir, stick, R = 3.5, up = 1.7) { const A = m.aims, B = this.duo?.near(m); if (B?.solid && gap(m, B) < R + 0.8) return B; if (A?.solid && this.foes.includes(A) && gap(m, spot(A, m)) - A.r < R && Math.abs(A.y - m.y) < up + 1) return A; let best = null, q = 1e9; for (const f of this.foes) { if (!f.solid) continue; const F = spot(f, m), d = gap(m, F) - f.r, a = Math.abs(wrap(to(m, F) - (stick > 0.2 ? dir : m.yaw))); if (d > R || f.y > m.y + up || f.y + f.h < m.y - up || a > (d < 1.2 ? 2.8 : 1.5)) continue; const c = d + a * 1.4; if (c < q) { q = c; best = f } } if (!best && up < 2) for (const f of this.props) { const d = gap(m, f) - f.r; if (d < 1.9 && !f.open && !f.lit && Math.abs(f.y - m.y) < 1.4 && d < q) { q = d; best = f } } return best ?? this.body(m, dir, stick) }
  // another person: whoever lies there, a rival, and a friend only while no enemy is about
  body(m, dir, stick) { let best = null, q = 2.7; const alone = this.all || !this.foes.some((f) => f.solid && !f.chase && gap(m, f) < 12); for (const p of this.people) { if (p === m || p.s === 'taken' || p.s === 'giant' || p.gone) continue; const d = gap(m, p), other = p.rival && !p.ally || m.rival && !m.ally, a = Math.abs(wrap(to(m, p) - (stick > 0.2 ? dir : m.yaw))); if (d < q && a < (p.s === 'down' ? 2.4 : other || this.all ? 1.4 : alone ? 0.6 : 0) && Math.abs(p.y - m.y) < 1.6) { q = d; best = p } } return best }
  act(m, dt, I, dir, stick) {
    m.inv = Math.max(0, m.inv - dt); m.guard = Math.max(0, m.guard - dt); m.pressed += dt; m.jumpAt += dt; m.r = 0.32 * (m.size ?? 1); m.real2 += dt; m.rest += dt; m.pose = null; if (I.jump) m.jumpAt = 0
    if (I.hit) { m.press = 0.24; if (m.pressed > 0.32 && m.s !== 'down') m.guard = PARRY; m.pressed = 0 } else if (m.press !== null && (m.press -= dt) < 0) m.press = null
    if (I.dodge) m.slip = 0.26; else if (m.slip > 0) m.slip -= dt; if (m.busy && I.jump) m.leap = 0.2; else if (m.leap > 0) m.leap -= dt
    if (m.s === 'giant') { this.end.giant.drive(m, dt, I, dir, stick); I.hit = I.dodge = I.jump = false; return }
    if (m.stop > 0) { m.stop = Math.max(0, m.stop - dt); if (m.pressed === 0 && m.s === 'cut' && m.real2 < m.cut.beat - 0.03) m.mash = true; I.hit = I.dodge = I.jump = false; return } const s = m.s, fly = s === 'air' || s === 'dive'; I.hit = false
    if (s === 'cut') { this.cutting(m, dt, dir, stick); I.dodge = I.jump = false; if (m.s === 'cut' && m.t > m.cut.at + 0.03 || m.s === 'run') { if (m.slip > 0) { m.slip = 0; this.go(m, 'run'); I.dodge = true } else if (m.leap > 0) { m.leap = 0; this.go(m, 'run'); I.jump = true } } return }
    if (s === 'taken') { I.dodge = I.jump = false; m.vx = m.vz = m.vy = 0; m.pose = ['thrown', 0.3 + 0.12 * Math.sin(this.time * 9), { end: THROWN }]; return }
    if (s === 'hurt') { m.vx *= 1 - near(5, dt); m.vz *= 1 - near(5, dt); m.pose = m.long > 0.5 ? ['thrown', m.t, { end: m.long }] : ['hurt', m.t, { end: 0.34 }]; I.dodge = I.jump = false; if (m.t > m.long && m.ground !== false || m.t > m.long * 0.6 && m.slip > 0) { this.go(m, 'run'); if (m.slip > 0) { m.slip = 0; I.dodge = true } } return }
    if (s === 'parry') { m.vx *= 1 - near(12, dt); m.vz *= 1 - near(12, dt); m.pose = ['parry', m.t, { end: 0.24 }]; I.dodge = I.jump = false; if (m.t > 0.24 || m.t > 0.07 && (m.press !== null || m.slip > 0)) { this.go(m, 'run'); m.n = 2; m.rest = 0; if (m.slip > 0) { m.slip = 0; I.dodge = true } } if (m.busy) return }
    if (s === 'down') { m.vx *= 1 - near(6, dt); m.vz *= 1 - near(6, dt); m.pose = m.t > DOWN - RISE ? ['rise', m.t - DOWN + RISE, {}] : ['down', m.t, {}]; I.dodge = I.jump = false; if (m.t > DOWN && m.ground !== false) this.raise(m, null); return }
    if (m.air) { const a = m.air, AIR = arm(m).air; a.t += dt; m.pose = [a.n % 2 ? 'a1' : 'a2', a.t, { at: AIR.at, end: AIR.end }]; if (!a.done && a.t >= AIR.at) { a.done = true; this.lands(m, AIR, a.dull, true) } if (a.t > AIR.end) m.air = null }
    else if (m.tossed > 0) { m.tossed = m.s === 'air' ? m.tossed - dt : 0; m.pose = ['thrown', 0.62 - m.tossed, { end: THROWN }] } else if (m.flung > 0) { m.flung -= dt; if (m.s === 'air') { const end = m.well ? 0.45 : 0.35; m.pose = [m.well ? 'bounce2' : 'bounce', end - m.flung, { end }] } else m.flung = 0 } else if (m.stoned > 0) { m.stoned -= dt; if (m.s === 'run' && stick < 0.3 && m.press === null) m.pose = ['stone', 0.35 - m.stoned, {}]; else m.stoned = 0 } else if (m.rises > 0) { m.rises -= dt; if (m.s === 'run' && stick < 0.2 && m.press === null) m.pose = ['rise', RISE - m.rises, {}]; else m.rises = 0 }
    if (m.press === null || m.s === 'roll' || m.wet || !(m.s === 'run' || fly)) return
    if (fly) { if (m.air && m.air.t < 0.17) return void (m.air.mash = true); const f = this.aim(m, dir, stick, 2.6, 2.4); m.tgt = f; if (f) m.yaw = to(m, f); m.air = { t: 0, n: (m.air?.n ?? 0) + 1, done: false, dull: !!m.air?.mash }; m.press = null; this.say('swing', m, { n: 1, dull: m.air.dull }); return }
    this.cuts(m, dir, stick, false)
  }
  cuts(m, dir, stick, dull) { m.n = !dull && m.rest < LATE ? m.n % 3 + 1 : 1; m.real2 = 0; m.great = !dull && m.might > this.time; const A = arm(m); m.cut = dull ? { ...A.l1, ...DULL, beat: DULL.end, power: 0 } : m.great ? A.h : A['l' + m.n]; m.dull = dull; m.mash = false; m.press = null; m.air = null; this.go(m, 'cut'); const f = this.aim(m, dir, stick); m.yaw = f ? to(m, spot(f, m)) : stick > 0.2 ? dir : m.yaw; m.tgt = f; m.reach = f ? clamp(gap(m, spot(f, m)) - f.r - (m.cut.reach - 0.9), 0, 1.7) : 0.35; this.say('swing', m, { n: m.n, dull }) }
  cutting(m, dt, dir, stick) {
    const c = m.cut, early = m.real2 < c.beat; m.rest = 0; const v = m.t < c.at ? m.reach / c.at : 0; m.vx = fx(m.yaw) * v; m.vz = fz(m.yaw) * v; m.pose = [m.dull ? 'dull' : m.great ? 'h' : 'l' + m.n, m.t, { at: c.at, end: c.end }]
    if (!m.done && m.t >= c.at) { m.done = true; this.lands(m, c, m.dull, false) }
    // a second press before the first cut is through: the rhythm is gone, and with it the next cut
    if (m.pressed === 0 && m.real2 < c.beat - 0.03) m.mash = true; if (m.press !== null && early) { m.press = 0.24; return }
    if (m.t > c.end || m.press !== null && !m.mash && !early) { if (m.press !== null) this.cuts(m, dir, stick, m.mash); else this.go(m, 'run') }
  }
  // the blade gets there. Everything it can reach is touched, each enemy says itself what that means
  lands(m, c, dull, air) {
    const sent = air && !dull && m.sent; if (sent) { c = { ...c, power: 2.2, reach: c.reach + 0.5 }; m.sent = null } let any = 0; const d = [fx(m.yaw), fz(m.yaw)]; for (const f of [...this.foes, ...this.props, ...this.people]) { if (f === m || !f.solid && !f.person || f.y > m.y + (air ? 2.2 : 1.9) || f.y + f.h < m.y - (sent ? 2.8 : air ? 1.4 : 0.6)) continue; const F = spot(f, m), g = gap(m, F); if (g - f.r > c.reach || g > f.r + 0.5 && Math.abs(wrap(to(m, F) - m.yaw)) > c.arc) continue
      const at = [lerp(m.x, F.x, clamp(1 - f.r / (g || 1), 0.2, 0.9)), clamp(m.y + (c.power > 1 ? 0.9 : 1.1), f.y + 0.2, f.y + f.h), lerp(m.z, F.z, clamp(1 - f.r / (g || 1), 0.2, 0.9))]; if (f.person) { if (f.s === 'down') { this.raise(f, m); any = Math.max(any, 1) } else if (!dull && !air && this.duo?.throws(m, f, c, at)) any = 2; else if (f.mood === 'sit' && this.folk.up(f, m)) any = Math.max(any, 1); else if ((f === m.tgt || this.all) && !dull && this.shoves(m, f, c, at, air)) any = Math.max(any, 2); else if (f !== m.tgt && !dull && !air && !this.all && (!f.rival || f.ally) && (!m.rival || m.ally) && g < c.reach - 0.1 && Math.abs(wrap(to(m, F) - m.yaw)) < 0.5) this.grazes(m, f, c, at); continue }
      if (dull) { if (f.prop) continue; this.say('dull', m, { at, dir: d, foe: f }); m.stop = 0.03; any = 1; continue }
      const how = f.struck(m, { power: c.power, dir: d, at, air, n: m.n }); if (!how) continue; any = Math.max(any, how === 'hit' ? 2 : 1); if (how === 'hit') { m.did = true; const big = c.power > 1, away = (c.push ?? 0) - (c.pull ?? 0); if (away && !f.heavy && f.s !== 'dead') { const v = away > 0 ? 3 * away : 3.2 * Math.max(away, 1.1 - g); const w = away > 0 ? hyp(f.vx, f.vz) + v : v; f.vx = d[0] * w; f.vz = d[1] * w } f.stop = big ? 0.10 : 0.045; m.stop = Math.max(m.stop, big ? 0.085 : 0.035); this.say('hit', m, { foe: f, at, dir: d, n: m.n, big, air }) } else if (how === 'shut') { m.stop = 0.05; if (!air) { m.vx = -d[0] * 4; m.vz = -d[1] * 4 } this.say('shut', m, { foe: f, at, dir: d }) } }
    if (m.great) m.might = 0; if (!any) this.say('miss', m, { n: m.n }) }
  // ---- what is done to a person. b: { by, dir, push, up, power, sure: cannot be cut back }. Says what came of it
  strike(m, b) {
    const f = b.by; if (m.s === 'down' || m.s === 'taken' || m.s === 'giant' || m.gone) return ''
    if (m.s === 'roll' && m.t >= ROLL.safe[0] && m.t <= ROLL.safe[1]) { if (f && f.past !== m) { f.past = m; m.did = true; this.say('slip', m, { foe: f }); this.habit(m, 'roll') } return 'roll' }
    const face = f ? Math.abs(wrap(to(m, f) - m.yaw)) : 0; if (!b.sure && m.guard > 0 && (m.s === 'run' || m.s === 'cut' || m.s === 'air')) { m.guard = 0; m.did = true; if (f) m.yaw = to(m, f); if (m.s !== 'air') { this.go(m, 'parry'); m.vx = -b.dir[0] * 2.5; m.vz = -b.dir[1] * 2.5 } m.press = null; m.inv = 0.25; m.stop = 0.10; const at = f ? [lerp(m.x, f.x, 0.5), m.y + 1.1, lerp(m.z, f.z, 0.5)] : [m.x, m.y + 1, m.z]; this.say('parry', m, { foe: f, at, dir: b.dir }); this.habit(m, 'parry'); m.keen = this.time - (m.keenT ?? -99) < 14 ? (m.keen ?? 0) + 1 : 1; m.keenT = this.time; if (f && !this.crowd?.firm(f)) { f.parried?.(m, b); /* three in a row: the third opens him for longer */ if (m.keen % 3 === 0 && f.open > 0) { f.open += 0.7; if (f.most) f.most = Math.max(f.most, f.open); this.say('keen', m, { foe: f, at }) } } else if (f) this.say('firm', m, { foe: f, at }); return 'parry' } void face
    if (m.inv > 0) return ''
    m.hp -= b.power ?? 1; m.inv = SORE; m.air = null; m.press = null; m.guard = 0; m.stop = 0.08; m.vx = b.dir[0] * (b.push ?? 6); m.vz = b.dir[1] * (b.push ?? 6); m.long = b.heavy ? THROWN : 0.34; if (b.up) { m.vy = b.up; m.ground = false } m.yaw = Math.atan2(-b.dir[0], -b.dir[1]); m.hops = 0; const at = [m.x, m.y + 1.1, m.z]; if (m.hp <= 0) { m.hp = 0; this.go(m, 'down'); m.idle = !m.did && !this.end; m.did = false; if (!m.rival) this.falls = (this.falls ?? 0) + 1 / this.crew.length; this.say('down', m, { at, dir: b.dir, foe: f }) } else { this.go(m, 'hurt'); this.say('hurt', m, { at, dir: b.dir, foe: f }) } return 'hurt' }
  // how somebody got away the last times, newest last. The Doorman reads it
  habit(m, k) { const L = (m.habits ??= []); L.push(k); if (L.length > 5) L.shift() }
  // a friend helps them up, or they get up alone. If nobody was left standing the enemy has won something back; and whoever did nothing at all is carried out, to where it was quiet
  raise(m, by) { if (m.s !== 'down') return; const lost = !by && !this.end && !m.idle; const all = !by && this.crew.every((p) => p === m || p.s === 'down'), out = !by && m.idle; this.go(m, 'run'); m.hp = by ? 2 : LIVES; m.inv = 1.6; if (by) m.rises = RISE; if (!by) for (const f of this.foes) f.gains?.(all, m); if (out && m.safe) { this.say('out', m, { at: [m.x, m.y + 0.8, m.z], to: m.safe }); [m.x, m.y, m.z] = m.safe; m.vx = m.vy = m.vz = 0 } else { if (lost) this.costs(m); this.say('raise', m, { by, all }) } }
  // nobody came: your newest find stays where you fell, your enemy has some ink back, and you come down again from above
  costs(m) { const c = this.finds?.lets(m); this.crowd?.feeds(0.02); this.say('loses', m, { k: c?.k, at: [m.x, m.y + 0.8, m.z] }); const y = this.land.floor(m.x, m.z, m.y + 13); if (Math.abs(y - m.y) < 1) { m.y += 9; m.vx = m.vz = 0; m.vy = -2; m.ground = false; this.go(m, 'air') } }
  // ---- people and people. It never kills: it sends them flying, off a roof if they stand badly
  toss(q, d, k = 1, up = 5.8) { this.go(q, 'air'); q.vx = d[0] * 10 * k; q.vz = d[1] * 10 * k; q.vy = up; q.ground = false; q.air = null; q.press = null; q.tossed = 0.6; q.flung = 0; q.inv = Math.max(q.inv, 0.7) }
  nick(q) { q.nicked = (q.nicked ?? 0) + NICK; if (q.nicked >= 1) { q.nicked = 0; if (q.hp > 1) q.hp-- } }
  // a friend stood in the way of your blade: it costs them a little and moves them, and whoever rolls or parries is not there
  grazes(m, q, c, at) { if (q.inv > 0 || q.s === 'roll' || q.s === 'taken' || q.guard > 0 || this.time - (q.grazed ?? -9) < 0.9) return; q.grazed = this.time; const a = gap(m, q) > 0.1 ? to(m, q) : m.yaw, v = c.power > 1 ? 7 : 4; q.vx = fx(a) * v; q.vz = fz(a) * v; this.nick(q); m.stop = Math.max(m.stop, 0.04); this.say('grazed', q, { by: m, at, dir: [fx(a), fz(a)] }) }
  // m has cut into q's blow at the last moment
  clash(m, q, at) { const d = [fx(to(m, q)), fz(to(m, q))]; m.guard = 0; m.yaw = to(m, q); this.go(m, 'parry'); m.press = null; m.inv = 0.4; m.stop = 0.1; m.did = true; this.say('parry', m, { at, dir: d, by: q }); this.toss(q, d, 0.5, 4); q.daze = 1.4; this.folk?.reels(q, m) }
  shoves(m, q, c, at, air) {
    const g = gap(m, q) || 0.01, d = [(q.x - m.x) / g, (q.z - m.z) / g]; if (q.inv > 0 || q.s === 'taken') return false
    if (q.s === 'roll' && q.t >= ROLL.safe[0] && q.t <= ROLL.safe[1]) { this.say('slip', q, { by: m }); return false }
    if (q.guard > 0 && (q.s === 'run' || q.s === 'cut')) return this.clash(q, m, at), true; if (q.great && q.s === 'cut' && !q.done && q.cut.at - q.t < 0.2) return this.clash(m, q, at), true
    if (this.folk && !air && this.folk.closed(q, m)) { m.stop = 0.05; m.vx = -d[0] * 5; m.vz = -d[1] * 5; this.say('blocked', m, { q, at, dir: d }); this.folk.blocked(q, m); return true }
    const k = (c.power > 1 ? 1.15 : 0.8) + 0.12 * (c.push ?? 0); if (c.pull) { q.vx = -d[0] * 5; q.vz = -d[1] * 5; this.toss(q, [-d[0], -d[1]], Math.min(0.9, 0.35 * g), 5) } else this.toss(q, d, k); m.stop = 0.06; q.by = m; q.byT = this.time; if (!this.end) this.nick(q); this.say('shoved', m, { q, at, dir: d, big: c.power > 1 }); this.folk?.shoved(q, m); this.end?.robs(m, q, c.power > 1 ? 2 : 1); return true }
  // a blow of somebody who shows it: rivals, and whoever is the giant
  draws(m, q, tell = 0.62) { const A = arm(m).h; m.n = 3; m.great = true; m.might = 0; m.real2 = 0; m.cut = { ...A, at: tell, end: tell + 0.42, beat: tell + 0.42 }; m.dull = m.mash = false; m.press = null; m.air = null; this.go(m, 'cut'); m.yaw = to(m, q); m.tgt = q; m.reach = clamp(gap(m, q) - 1.5, 0, 1.4); m.blowN = (m.blowN ?? 0) + 1; this.say('draws', q, { r: m }) }
  // ---- once for all
  step(dt) {
    this.time += dt; this.calm += dt; this.busyFoes = this.foes.filter((f) => f.attacks).length
    for (const f of this.foes) { if (f.stop > 0) { f.stop -= dt; continue } f.t += dt; f.step(dt) }
    if ((this.look = (this.look ?? 0) - dt) < 0) { this.look = 0.4; for (const m of this.people) if (m.s === 'run' && m.ground !== false && !m.wet && !this.foes.some((f) => f.solid && !f.copy && gap(m, f) < 13)) m.safe = [m.x, m.y, m.z] }
    for (const m of this.people) { if (m.s === 'down' || m.stop > 0) continue; this.bounce(m); if (!FLY.has(m.s) && m.ground !== false) m.hops = 0 }
    this.finds?.step(dt); this.folk?.step(dt); this.crowd?.step(dt); this.duo?.step(); this.run?.step(dt); if (this.run) this.grey?.step(dt); this.end?.step(dt); this.after?.step(dt); this.apart(dt); if (this.foes.some((f) => f.gone)) this.foes = this.foes.filter((f) => !f.gone) }
  // whoever comes down on something is thrown up again, higher if they press just then
  bounce(m) { if (!FLY.has(m.s) || m.vy > -1) return; for (const f of this.foes) { if (!f.solid || f.firm) continue; const top = f.y + f.h, d = gap(m, spot(f, m)); if (d > f.r + 0.42 || m.y > top + 0.12 || m.y < top - 0.75) continue; const dive = m.s === 'dive', well = dive || m.jumpAt < HOP.time || m.pressed < HOP.time; m.y = top; m.vy = dive ? HOP.dive : well ? HOP.high : HOP.low; m.s = 'air'; m.t = 0; m.air = null; m.press = null; m.hops++; m.well = well; m.flung = well ? 0.45 : 0.35; m.jumpAt = m.pressed = 9; m.stop = well ? 0.05 : 0.025; this.say('bounce', m, { foe: f, well, n: m.hops, at: [m.x, top, m.z] }); if (!this.crowd?.firm(f)) f.trod?.(m, well); return } }
  // nobody stands in anybody. The lighter one gives way, whoever rolls shoves the small ones aside, whoever is run at goes to the side, and never into a wall
  apart(dt) { const L = this.land, all = [...this.people.filter((m) => m.s !== 'down' && m.s !== 'taken' && m.s !== 'giant'), ...this.foes.filter((f) => f.solid), ...this.props.filter((f) => f.heavy)], push = (o, x, z) => { const X = o.x + x, Z = o.z + z; if (!L.wall(X, Z, o.y)) { o.x = X; o.z = Z } else if (!L.wall(X, o.z, o.y)) o.x = X; else if (!L.wall(o.x, Z, o.y)) o.z = Z }
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j]; if (a.y > b.y + b.h - 0.1 || b.y > a.y + a.h - 0.1 || a.ghost || b.ghost) continue; if (a.prop && b.prop) continue; const A = spot(a, b), C = spot(b, a), X = C.x - A.x, Z = C.z - A.z, d = hyp(X, Z) || 0.01, R = a.r + b.r; if (d >= R) continue; if (b.dash && a.person) { const c = fz(b.yaw), s = fx(b.yaw), q = -(X * c - Z * s), k = (R - Math.abs(q)) * (q < 0 ? -1 : 1); push(a, c * k, -s * k); continue } const k = (R - d), wa = a.heavy ? 0 : b.heavy ? 1 : a.s === 'roll' && !b.person ? 0.12 : a.person && !b.person ? 0.35 : 0.5; push(a, -X / d * k * wa, -Z / d * k * wa); push(b, X / d * k * (1 - wa), Z / d * k * (1 - wa)) } void dt }
  // may this one attack now? One at a time, two from four people on, and a breath between
  turn(f) { const c = this.crew.length, n = 1 + (c > 3 ? 1 : 0) + (c > 5 ? 1 : 0); if (this.foes.filter((q) => q !== f && q.attacks && !q.second && !q.duels && !(q.boss && c > 2)).length >= n || this.time - this.turns < 0.45) return false; this.turns = this.time; return true }
  // whoever keeps falling gets a little more time to read him and hits a little harder. Nobody is told
  get ease() { return 1 + Math.min(0.36, 0.09 * (this.falls ?? 0)) } get help() { return 1 + Math.min(1.2, 0.2 * (this.falls ?? 0)) }
  nearest(f, R, yours) { let q = null, best = R; for (const m of this.people) { if (yours && m.rival && !m.ally) continue; if (m.s === 'down' || m.s === 'taken' || m.s === 'giant' || m.gone || Math.abs(m.y - f.y) > 6) continue; const d = gap(f, m) + (m.rival && !m.ally ? 3 : 0); if (d < best) { best = d; q = m } } return q }
}
// ---- every enemy: a body that falls, is pushed and stops at walls, and the ink round it
export class Foe {
  constructor(S, o) { this.S = S; Object.assign(this, { id: ++S.ids, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, r: 0.45, h: 0.85, s: 'wait', t: 0, stop: 0, hp: 6, full: 6, ground: true, solid: true, red: 0, ring: 0, attacks: false, sq: 0, sqv: 0 }, o); this.full = o.full ?? this.hp; this.home = [this.x, this.y, this.z] }
  go(s) { this.s = s; this.t = 0; this.done = false }
  // the ink: as wide as it is strong. rim: 0 … 1 how red
  get wide() { return this.s === 'dead' ? 0 : this.ringMin + this.ringMax * this.hp / this.full } ringMin = 1.35; ringMax = 1.9
  carry(dt, fall = 22) { const L = this.S.land, nx = this.x + this.vx * dt, nz = this.z + this.vz * dt, v = hyp(this.vx, this.vz) || 1, e = this.r * 0.9, ok = (x, z, dx, dz) => !L.wall(x + dx * e, z + dz * e, this.y) && (!this.ground || this.daring || L.floor(x + dx * e, z + dz * e, this.y) > this.y - 1.4); const dx = this.vx / v, dz = this.vz / v
    if (ok(nx, nz, dx, dz)) { this.x = nx; this.z = nz } else if (ok(nx, this.z, Math.sign(dx), 0)) { this.x = nx; this.vz *= -0.3; this.hitWall = true } else if (ok(this.x, nz, 0, Math.sign(dz))) { this.z = nz; this.vx *= -0.3; this.hitWall = true } else { this.vx *= -0.4; this.vz *= -0.4; this.hitWall = true }
    const g = L.floor(this.x, this.z, this.y); if (this.ground && g > this.y - 0.5 && this.vy <= 0) { this.y = lerp(this.y, g, near(26, dt)); this.vy = 0 } else { this.ground = false; this.vy -= fall * dt; this.y += this.vy * dt; if (this.y <= g && this.vy <= 0) { const hard = -this.vy; this.y = g; this.vy = 0; this.ground = true; this.sqv = -Math.min(9, 3 + hard * 0.6); this.touched?.(hard) } if (this.y < this.home[1] - 40) this.dies(null, [0, 0]) } }
  soft(dt) { this.sqv += (-this.sq * 170 - this.sqv * 9) * dt; this.sq = clamp(this.sq + this.sqv * dt, -0.45, 0.4) }
  dies(by, dir) { if (this.s === 'dead') return; this.attacks = false; this.hp = 0; this.solid = false; this.go('dead'); this.S.say('dead', by, { foe: this, dir, at: [this.x, this.y + this.h * 0.6, this.z] }); if (this.place) this.place.left-- }
  parried(m, b) { void b; void m } trod() {}
  // danger: the shape on the ground a blow will cover ({ ...shape, fill: 0 … 1, hot }). bare: how much is left of the moment in which it is open, 0 … 1
  get danger() { return null } get bare() { return 0 }
}
