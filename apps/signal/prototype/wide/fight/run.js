// One run: out of the sky, up through a region, something to tell every minute, night on the way, the one who works up there. When he is beaten the shadows of two others stand on his stage: whichever you hit is the next, and the wind carries you there.
// After the second it carries you to the north, where a run ends by what each took on the whole way. Then the stage gives way and the next one begins.
// No picture and no clock of its own. It only sets things down and turns the day; what happens is up to the others
import { Way } from './way.js'
import { Thief, Stilts, Choir, Blot } from './small.js'
import { End } from './ending.js'
import { three, Chest, Call, Screen } from './finds.js'
import { NORTH } from './places.js'
import { Grey } from './grey.js'
import { sets } from './little.js'
import { clamp, hyp, near, gap, rng, fx, fz } from './math.js'
import { RUN } from '../dice.js'
import { sky } from '../year.js'
// events one would tell of. When none of them happened for a while, something comes along
export const LEGS = 2 // so many bosses before the end
const TALES = new Set(['called', 'jammed', 'trips', 'chest', 'takes', 'snatch', 'robbed', 'carried', 'freed', 'joins', 'leaves', 'beaten', 'squares', 'lamp', 'wakes', 'thief', 'buckle', 'dead', 'down', 'sees', 'leaps', 'begin', 'finish']), QUIET = 20
export class Run {
  // o: { regions: [{ name, way, stations, start, boss }], first: the name of the first one, only: always that one, boss: (region) => foe, drop: (m, i, start), near: (m, to), seed }
  constructor(S, o) { Object.assign(this, { S, o, n: 0, night: 0, dusk: 0, rain: 0, T: 0 }); S.run = this; this.bag = []; new Grey(S, o.regions); S.hears.push((e) => { if (TALES.has(e.t)) { this.told = (this.told ?? 0) + (this.quiet > 3 ? 1 : 0); this.longest = Math.max(this.longest, this.quiet); this.quiet = 0 } }); this.begins() }
  get you() { return this.S.people.filter((p) => !p.rival) }
  // whoever is furthest up the way
  get lead() { if (this.phase === 'fall') { this.far = 0; return null } const W = this.S.way; let b = null, q = -1; for (const p of this.you) { if (p.s === 'down' && this.you.length > 1) continue; const s = W.at(p); if (s > q) { q = s; b = p } } this.far = q; return b }
  // every region once before any comes again, and never the same twice in a row
  where(R) { const L = this.o.regions; if (this.o.only) return L.find((r) => r.name === this.o.only) ?? L[0]; if (!this.bag.length) { this.bag = L.filter((r) => !r.trial).map((r) => [R(), r]).sort((a, b) => a[0] - b[0]).map((q) => q[1]); if (this.bag.at(-1) === this.region && L.length > 1) this.bag.reverse() } return this.bag.pop() }
  // two of those who are still at work, never the one just beaten
  others() { const L = this.o.regions.filter((r) => !r.trial && r !== this.region && !this.beaten.includes(r.boss)).map((r) => [this.R(), r]).sort((a, b) => a[0] - b[0]); return L.slice(0, 2).map((q) => q[1]) }
  begins() { const S = this.S, o = this.o; S.grey.begins(); const R = (this.R = rng((o.seed ?? 1) * 7919 + this.n * 104729)); for (let i = 0; i < 3; i++) R(); S.end = null; S.all = false; this.T = 0; this.longest = 0; this.told = 0; this.leg = 0; this.beaten = []; this.wet = this.n % 3 === 1 ? 1 : 0; for (const p of S.people) Object.assign(p, { taken: 0, charms: [], bag: null, habits: [], want: 1, small: false, sunk: false, ink: 0 }); for (const p of S.people) { if (p !== this.kept) p.arm = 'blade'; if (p.rival) { Object.assign(p, { ally: false, nerve: 4, mood: 'seek', moodT: 0, daze: 0, wait: 0, next: S.time + 34 }); p.arm = p.name === 'magpie' ? 'hook' : 'spear' } } this.enters(this.where(R)); S.say('dawn', null, { n: this.n }) }
  // out of the sky into a region: at the beginning, and after the first of them with all one has
  enters(region) { const S = this.S, o = this.o, R = this.R; this.region = region; S.way = new Way(region.way); S.falls = 0; S.foes = []; this.phase = 'fall'; this.far = 0; this.t = 0; this.day = 0; this.quiet = 0; this.t0 = undefined; this.met = false; this.boss = o.boss(region); S.foes.push(this.boss)
    this.three = three(this.region.boss, R, o.had); o.kept?.(); S.props = S.props.filter((p) => p.kind === 'chest' && !p.laid || p.kind === 'lamp'); for (const p of S.props) { p.open = 0; p.lit = 0; p.k = 0; p.shake = 0 } if (S.finds) S.finds.wait = 6
    S.people.forEach((p, i) => { Object.assign(p, { size: 1, hp: 3, tossed: 0, inv: 1, gone: false, foe: null }); if (p.s === 'down') S.go(p, 'run'); o.drop(p, i, region.start) }); S.folk && (S.folk.quiet = 0)
    // what waits where: every place gets one of its kinds, no kind twice in a row
    let was = ''; this.stations = this.region.stations.map(([x, y, z, kinds]) => { const L = kinds.filter((k) => k !== was), k = (was = L[Math.floor(R() * L.length)]); return { x, y, z, k, s: S.way.at({ x, y, z }) } }).sort((a, b) => a.s - b.s); if (S.finds) for (const L of [[1, 0, 2], [4, 5, 3]]) L.some((i) => this.lays(this.stations[i])) }
  // he is beaten and the laughing over: the day comes back, and the shadows of two others stand on his floor
  calls() { const S = this.S, A = this.boss.stage, L = this.two ?? this.others(); this.phase = 'choice'; this.t = 0; S.foes = []; const you = this.lead ?? this.you[0], e = this.o.looks?.() ?? you.eye ?? you.yaw, c = Math.cos(A.yaw ?? 0), n = Math.sin(A.yaw ?? 0), keep = (x, z, m) => { const X = x - A.x, Z = z - A.z, u = clamp(X * c - Z * n, m - A.w / 2, A.w / 2 - m), v = clamp(X * n + Z * c, m - A.d / 2, A.d / 2 - m); return [A.x + u * c + v * n, A.z - u * n + v * c] }
    // before whoever is first, side by side, and turned to them. Where the stage ends, along its edge
    let a = e, best = -1; for (let i = 0; i < 12; i++) { const b = e + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.52, [x, z] = keep(you.x + fx(b) * 8, you.z + fz(b) * 8, 3.4), d = hyp(x - you.x, z - you.z) - i * 0.25; if (d > best) { best = d; a = b } }
    const [X, Z] = keep(you.x + fx(a) * 8, you.z + fz(a) * 8, 3.4); L.forEach((r, i) => { const u = i ? 3 : -3, [x, z] = keep(X + fz(a) * u, Z - fx(a) * u, 1.6); S.props.push(new Call(S, { x, y: S.land.floor(x, z, A.y + 1.5), z, yaw: Math.atan2(you.x - x, you.z - z), of: r.boss, region: r })) }); S.say('choice', null, { at: [A.x, A.y + 1, A.z] }) }
  // somebody has hit one of the shadows: it goes in shreds, and the wind takes everybody there
  goes(c) { if (this.chosen) return; this.chosen = c; this.t = 0; for (const o of this.S.props) if (o.kind === 'call') o.going = true }
  // the ending has a place of its own: over the ink on plates of bone, up on the white sheet
  north() { const S = this.S; this.phase = 'north'; this.t = 0; this.S.foes = []; this.region = NORTH; S.way = new Way(NORTH.way); this.stations = []; S.props = S.props.filter((p) => p.kind === 'chest' && !p.laid || p.kind === 'lamp'); S.people.forEach((p, i) => { Object.assign(p, { hp: 3, inv: 1, tossed: 0 }); if (p.s === 'down') S.go(p, 'run'); this.o.drop(p, i, NORTH.start) }); S.say('north', null, {}) }
  sheet(p) { const A = NORTH.stage; return Math.abs(p.x - A.x) < A.w / 2 + 3 && Math.abs(p.z - A.z) < A.d / 2 + 3 && p.y > A.y - 1.5 }
  ends() { const S = this.S, A = NORTH.stage; this.phase = 'end'; this.t = 0; for (const p of S.people) if (!p.gone && !this.sheet(p)) this.o.near(p, this.you.find((q) => this.sheet(q)) ?? this.you[0]); S.props.push(...(this.o.cover?.() ?? []).map((c) => new Screen(S, c))); this.end = new End(S, { ...A, w: 36, d: 36 }, [A.x, A.y + 1.2, A.z], { n: this.n, end: this.how, share: this.o.share, room: this.o.room, tears: this.o.tears, keep: this.o.keep, greedy: this.R() < 0.45 ? undefined : null }); this.how = undefined }
  // somebody comes later: with as much as the others have
  joins(p) { const S = this.S, L = this.you.filter((q) => q !== p), n = Math.round(L.reduce((s, q) => s + (q.charms?.length ?? 0), 0) / (L.length || 1)); p.charms = [...(this.three ?? [])].slice(0, n); p.taken = n; void S }
  // a chest beside a station, where there is room: whoever walks the way comes past two
  lays(q) { const S = this.S, F = S.land; if (!q) return; for (let i = 0; i < 24; i++) { const a = i * 2.4, r = 2.4 + (i >> 3) * 0.7, x = q.x + fx(a) * r, z = q.z + fz(a) * r, y = F.floor(x, z, q.y + 1); if (Math.abs(y - q.y) > 0.5) continue; let free = true; for (let j = 0; j < 8 && free; j++) { const b = j * 0.785, X = x + fx(b) * 0.95, Z = z + fz(b) * 0.95; free = !F.wall(X, Z, y + 0.3) && Math.abs(F.floor(X, Z, y + 0.6) - y) < 0.12 } if (!free || S.props.some((p) => gap(p, { x, z }) < 2)) continue; S.props.push(new Chest(S, { x, y, z, yaw: Math.atan2(q.x - x, q.z - z), laid: true })); return true } }
  // he has reached his stage: whatever was between the others and you waits until he is beaten
  gathers() { const S = this.S; for (const r of S.folk?.kin ?? []) { if (r.s === 'taken') continue; S.folk.joins(r, null, 'stage'); if (gap(r, this.boss) > 30) this.o.near(r, this.lead ?? this.you[0]) } }
  // straight to a later part, for whoever wants to look at it: 'chase', 'stage', 'end'
  skip(part, how) { const S = this.S, B = this.boss, A = B.stage, put = (x, y, z) => S.people.forEach((p, i) => { Object.assign(p, { x: x + (i % 3) * 1.4, y: S.land.floor(x, z, y + 1), z: z + (i >> 1) * 1.4, vx: 0, vy: 0, vz: 0, ground: true, inv: 1 }); if (p.mate) { p.mate.move.dropping = false; p.mate.cold = true } S.go(p, 'run') }); this.phase = 'way'; this.t = this.quiet = 0; this.hour = 1; if (part === 'chase') return put(224, 95.3, 290); put(A.x - 9, A.y, A.z); this.gathers(); B.x = A.x; B.y = A.y; B.z = A.z; B.go('idle'); B.idle = 1.3; S.crowd?.begins(B); if (part === 'end') { this.leg = LEGS - 1; B.hp = 0.01; B.dies(null, [0, 0]); this.how = how } }
  sets(k, x, y, z, yaw) { const S = this.S, f = (a, b) => S.land.floor(a, b, y + 1.5), n = this.you.length, put = (F, a, b, o) => S.foes.push(new F(S, { x: a, y: f(a, b), z: b, yaw, ...o })); if (k === 'blots') { const c = 3 + (n > 2 ? 2 : 0); for (let i = 0; i < c; i++) { const a = i / c * 6.283, X = x + fx(a) * 2.6, Z = z + fz(a) * 2.6; if (!S.land.wall(X, Z, y) && Math.abs(f(X, Z) - y) < 1.5) put(Blot, X, Z) } } else if (k === 'stilts') put(Stilts, x, z); else if (k === 'choir') Choir.set(S, x, f(x, z), z, yaw, 4); else if (k === 'thief') put(Thief, x, z, { bag: 'chest' })
    else if (k === 'carry') { const r = S.folk?.about().find((r) => r.s === 'run' && r.mood === 'seek' && (r.name === 'lark' || this.R() < 0.5)); put(Thief, x, z, { bag: r ?? 'chest' }) } }
  comes() { const S = this.S, W = S.way, L = this.lead, near_ = S.foes.some((f) => f.solid && !f.chase && gap(f, L) < 26); if (near_ || !L || L.s === 'down') return; const M = S.folk?.about().find((r) => r.name === 'magpie' && r.mood === 'seek' && gap(r, L) < 24), odd = Math.floor(this.R() * 3); if (M && odd === 0) { M.next = 0; this.quiet = QUIET - 9; return }
    const s = this.far + 16, [x, y, z] = W.point(s); if (s > W.long - 24) return; const k = ['carry', 'thief', 'choir', 'blots'][Math.floor(this.R() * 4)]; if (S.land.wall(x, z, y + 0.3)) return; this.sets(k, x, y, z, Math.atan2(L.x - x, L.z - z)); this.quiet = 4 }
  step(dt) {
    const S = this.S, B = this.boss; this.t += dt; this.T += dt; this.day += dt; const p = this.phase
    if (p === 'fall') { if (this.t > 1.5 && this.you.some((m) => m.ground && m.s === 'run')) { this.phase = 'way'; this.t = 0; this.quiet = 4; if (this.region.little) this.little = sets(S, { ...this.region.little, region: this.region.name }); S.say('arrive', null, {}) } }
    else if (p === 'way') { this.quiet += dt; if ((this.look = (this.look ?? 0) - dt) < 0) { this.look = 0.3; const L = this.lead; if (L) for (const q of this.stations) if (!q.on && Math.abs(q.s - this.far) < 30 && gap(q, L) < 27) { q.on = true; this.sets(q.k, q.x, q.y, q.z, Math.atan2(L.x - q.x, L.z - q.z)) } if (L && this.quiet > QUIET && B.s === 'works') this.comes() }
      if (B.s !== 'works' && !this.met) { this.met = true } if (!B.chase) { this.phase = 'stage'; this.t = 0; this.met = false; this.two = this.leg + 1 < LEGS ? this.others() : []; this.gathers() } }
    else if (p === 'stage') { if (B.s === 'dead' && this.t0 === undefined) this.t0 = 0; if (this.t0 !== undefined && (this.t0 += dt) > 1.5 && !(S.after?.busy && this.t0 < 9)) { this.t0 = undefined; this.fought = this.t; this.beaten.push(B.kind); /* whoever fell, oldest first */ if (++this.leg < LEGS) this.calls(); else this.north() } }
    else if (p === 'choice') { if (this.chosen ? this.t > 1.5 : false) { const r = this.chosen.region; this.chosen = null; this.enters(r); return } }
    else if (p === 'north') { const L = this.you.filter((q) => q.s !== 'down'), on = L.filter((q) => q.ground && this.sheet(q)).length; if (on) this.up_ = (this.up_ ?? 0) + dt; if (on && (on === L.length && this.up_ > 0.8 || this.up_ > 9)) { this.up_ = 0; this.ends() } }
    else if (p === 'end' && this.end.done) { this.kept = this.end.won; this.n++; for (const m of S.people) if (m.s === 'taken') S.go(m, 'air'); this.last = { T: this.T, how: this.end.how, longest: this.longest, told: this.told }; S.say('next', null, { run: this.last }); this.begins(); return }
    // the day: every five minutes it is night for a while; and it is night for whoever is well on the way up to him, until he is beaten or they have turned away for long
    if (p === 'way') { const L = this.far > S.way.long * 0.42 ? this.lead : null, q = L && S.way.point(this.far); this.climbs = L && hyp(q[0] - L.x, q[2] - L.z) < 25 ? 45 : (this.climbs ?? 0) - dt } else this.climbs = 0
    const dark = p === 'stage' || p === 'way' && (this.day % 300 > 185 || this.climbs > 0); const v = p === 'end' || p === 'choice' || p === 'north' ? -1 / 26 : p === 'fall' ? -1 : dark ? 1 / 26 : 0; this.hour = clamp((this.hour ?? 0) + v * dt); if (p === 'fall') this.hour = 0
    this.night = clamp((this.hour - 0.45) / 0.55); this.dusk = 1 - Math.abs(clamp(this.hour / 0.45, 0, 1) - 1) - this.night; this.rain = this.wet * clamp(1 - this.hour * 3); if (RUN.n) { const k = sky(this.hour); this.dusk = Math.max(this.dusk, k.red * (1 - this.night)); this.rain = Math.min(k.rain, 1 - this.dusk - this.night) } S.night = this.night > 0.6 }
}
void near; void hyp
