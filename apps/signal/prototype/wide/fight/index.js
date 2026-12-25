// The fight in the big land: rules.js decides, this shows it. play.js calls step() for every small step of time and draw() once a picture
import { U, own } from '../scene.js'
import { Sound } from './sound.js'
import { Fight as Rules } from './rules.js'
import { Blot } from './small.js'
import { Drops, Marks } from './marks.js'
import { Ground } from './ground.js'
import { Understudy } from './understudy.js'
import { Stray } from './stray.js'
import { Doorman } from './doorman.js'
import { After, asks } from './after.js'
import { Show } from '../moment-show.js'
import { mood as moodOf, placeOf, high, Wild } from './moods.js'
import { body } from './doorman.body.js'
import { Plumb } from './plumb.js'
import { body as hangs, trial, lighter } from './plumb.body.js'
import { Mason } from './mason.js'
import { body as stands, solid } from './mason.body.js'
import { Conductor } from './conductor.js'
import { Crowd } from './crowd.js'
import { Trail } from './trail.js'
import { ready, FIGURES } from '../foes/index.js'
import { Stones, speaks, SMALL, TOYS, Toy } from './little.show.js'
import { Mind } from './minds.js'
import { Mate } from './mates.js'
import { Signs } from './signs.js'
import { Finds, BLACK } from './finds.js'
import { Duo } from './duo.js'
import { Stuff, ChestFigure } from './stuff.js'
import { Folk } from './people.js'
import { Run } from './run.js'
import { Called } from './called.js'
import { TheatreShow, DoorsShow } from './theatre.show.js'
import { Way } from './way.js'
import { ROOFS, REGIONS } from './places.js'
import { day } from './day.js'
import { RUN } from '../dice.js'
import { Hole } from './hole.js'
import { clamp, hyp, near, gap, fx, fz } from './math.js'
const LAKE = [32, 464], WAKE = 34, SLEEP = 60, STREET = [{ x: 62, z: 279, R: 5.5, n: 1 }, { x: 61, z: 258, R: 7, n: 3 }, { x: 60, z: 238, R: 7, n: 3 }]
// what stands about in the street until the regions bring their own: [x, z, yaw, at night only, the weapon in it, else a charm], and posts whose lamp is out
const CHESTS = [[70, 262.5, -1.57], [66.8, 250, -1.57, false, 'spear'], [83, 233, 0, true, 'hook']], COLD = [[57.5, 262, 0], [58, 238, 0.6], [80, 264, 2.6]]
// those whose place stands in a region that is built after the first picture
// who stands in for a figure that is still being made
const STANDS = { prompter: 'understudy' }
const LATER = { doorman: Doorman, stray: Stray, plumb: Plumb, mason: Mason, conductor: Conductor }
export class Fight {
  Blot = Blot
  constructor({ F, land, things, play }) {
    const Q = new URLSearchParams(location.search);
    // a whole run from the sky to the end, unless somebody asks for one place, one hour or one fight
    this.story = Q.get('run') !== '0' && !!things.understudy && !['at', 'sky', 'boss', 'still', 'dev', 'ink'].some((k) => Q.has(k)); Object.assign(this, { F, ground: land, things, play }); const floor = (x, z, y) => { const g = things.floor(x, z, y), s = things.slab; if (!s || Math.abs(x - 198) > 21 || Math.abs(z + 484) > 21) return g; const h = s.at(x, z); return h <= y + 1.5 && h > g ? h : g }; const S = (this.S = new Rules({ land: { floor: (x, z, y) => Math.max(floor(x, z, y), this.S?.set?.floor(x, z, y) ?? -1e9), wall: (x, z, y) => things.wall(x, z, y) }, seed: 7 })); S.after = new After(S); new Crowd(S); new Duo(S); S.winds = things.winds; this.me = S.join(play.me, { real: true }); this.drops = new Drops(); this.marks = new Marks(); this.floor = new Ground({ floor }, (x, z) => play.water(x, z)); this.sound = new Sound(); this.shake = 0; this.forced = []; this.lock = null; this.signs = new Signs(); this.trail = new Trail(); this.rival = { boss: true, x: 0, y: 0, z: 0 }; this.mates = []; this.cast = []; this.got = {}; // the big ones, and their paper copies
    const y0 = things.floor(61.5, 250, 999), at = Q.has('boss') ? { works: [61.5, things.floor(61.5, 240, 999), 240], flight: [], stage: { x: 61.5, y: y0, z: 252, w: 11, d: 28, yaw: 0 } } : things.understudy; this.at = at; const who = Q.get('boss'); if (who === 'stray' && Q.get('at') === '32,481') { const [x, z] = LAKE; this.boss = new Stray(S, { x, z, y: things.floor(x, z, 999), r: 21 }); S.foes.push(this.boss) } else if (who in LATER) this.wants = who; else if (at && !this.story) { this.boss = new Understudy(S, at); S.foes.push(this.boss); /* no run, one hour only: the way up is still the same */ if (!Q.has('boss') && !Q.has('at')) S.way = new Way(REGIONS[0].way) } this.t = 0; const auto = Q.get('play'); if (auto) this.auto = new Mind(S, this.me, auto, 3); for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, () => this.sound.wake(), { passive: true })
    // places full of ink: from afar one spot, near you it falls apart into the ink round each of them
    for (const q of this.story ? [] : Q.has('boss') ? STREET.slice(0, 1) : STREET) things.spots.push({ ...q, y: things.floor(q.x, q.z, 999) }); this.places = S.places = things.spots.filter((s) => !s.boss); for (const s of things.spots) { s.r = s.R; s.left = s.n ?? 0; s.red = 0 } this.friends = Math.min(7, +(Q.get('friends') ?? 0))
    // chests of the land with a yaw are mine to draw; those without still stand in its walls
    const put = ([x, z, yaw, night, arm]) => ({ x, z, y: things.floor(x, z, 999), yaw, night, arm }); this.finds = new Finds(S, { chests: [...[...CHESTS, ...(this.story ? REGIONS.flatMap((r) => r.chests) : [])].map(put), ...things.chests.filter((c) => c.length > 3).map(([x, y, z, yaw, night, arm]) => ({ x, y, z, yaw, night, arm }))], lamps: [...COLD, ...(this.story ? REGIONS.flatMap((r) => r.lamps) : [])].map(put), glows: things.lamps }); this.stuff = new Stuff(this.finds, things, F); this.folk = new Folk(S) }
  // everybody is there: the run begins
  begins() { const S = this.S, P = this.play, ASK = new URLSearchParams(location.search); for (let i = 0; i < 2; i++) { const f = new Mate(S, P, this.friends + 1 + i, 'friend', i); this.mates.push(f); if (f.F.stroke) this.early(f.F.stroke) }
    let had = []; try { had = JSON.parse(localStorage.getItem('ride-finds') ?? '[]') } catch { /* none kept */ } this.run = new Run(S, { had, grey: +(ASK.get('grey') ?? 0), kept: () => { try { localStorage.setItem('ride-finds', JSON.stringify(had)) } catch { /* private window */ } }, regions: REGIONS.filter((r) => this.things[r.boss]), only: ASK.get('place') ?? (ASK.get('part') ? 'roofs' : null), seed: RUN.n || +(ASK.get('seed') ?? Date.now() % 1000), boss: (r) => (this.boss = r.boss === 'understudy' ? new Understudy(S, this.at) : this.comes(r.boss)), near: (m, to) => m.mate?.near(to), looks: () => P.lens?.seen, cover: () => this.things.north?.cover, share: (p) => this.painted(p), ...(this.things.north ? { room: () => this.things.north.room?.() ?? null, tears: () => { const N = this.things.north; N.rips = (k, at) => { this.sound.play(k === 'tear' ? 'cut' : 'creak', k === 'tear' ? 1.3 : 0.8); if (k === 'tear') { this.sound.play('whoosh', 1); if (at && hyp(at[0] - this.me.x, at[2] - this.me.z) < 16) this.shake = Math.max(this.shake ?? 0, 0.8) } }; N.duel?.(this.run.n + 1) }, keep: (x, z, m) => this.things.north.keep?.(x, z, m) } : {}), drop: (m, i, o) => { const lead = P.me; if (m === lead) { P.drop(o.x, o.z, o.yaw, undefined, o.to); m.show = m.yaw; P.lens?.set(o.yaw + Math.PI, 0.3) } else if (m.rival) { const [x, y, z] = S.way.point(m.name === 'lark' ? 52 : 68); m.mate.move.put(x, this.S.land.floor(x, z, y + 1), z, -o.yaw); m.mate.cold = true } if (this.stuff) for (const [, f] of this.stuff.of) f.dark?.(this.things) } }); const Q = new URLSearchParams(location.search); if (Q.has('part')) { P.move.dropping = false; this.run.skip(Q.get('part'), Q.get('end') ?? undefined); P.keep(); P.keep(); P.cut++ } }
  // what is not yet to be seen is drawn once, empty or far away, while nothing happens: else the chip would learn it in the middle of a blow
  early(...L) { for (const o of L) o.traverse((q) => { this.forced.push([q, q.visible, q.frustumCulled]); q.visible = true; q.frustumCulled = false }) }
  // nobody can see it: a few dots high, or behind the lens and too far off for its shadow. Then nothing of it goes to the chip
  unseen(f) { const L = this.play.lens; if (!L || L.x === undefined) return false; const X = f.x - L.x, Z = f.z - L.z, d = hyp(X, Z); return d > 60 && (Math.max(f.h, f.r * 2) < d * 0.012 || (X * fx(L.yaw) + Z * fz(L.yaw)) < d * 0.2) }
  // figures from ../foes/: fetched as soon as anybody is on the way to one, made while nothing happens, kept and used again. A paper copy is an echo of the Understudy, for next to nothing
  shows(t, dt) {
    const S = this.S, m = this.me, L = this.cast; for (const f of S.foes) { if (f.kind === 'cairn' && !FIGURES.cairn) { this.stones ??= new Stones(); this.stones.of = f; this.stones.G.visible = !this.unseen(f); this.stones.show(f); continue } if (TOYS[f.kind] && !FIGURES[f.kind]) { const c = ((this.toys ??= {})[f.kind] ??= new Toy(f.kind)); c.of = f; c.G.visible = !this.unseen(f); if (c.G.visible) c.show(f, t, dt); continue } const k = FIGURES[f.kind] ? f.kind : STANDS[f.kind]; if (!k) continue; const got = (this.got[k] ??= (ready(k).then(() => (this.got[k] = 2)), 1)); if (got < 2) continue
      let c = L.find((c) => c.f === f); if (!c) { const of = f.copy && L.find((c) => c.f === f.of); if (f.copy && !of) continue; c = L.find((c) => !c.f && c.k === k && c.of === (of || undefined)); if (!c) { c = { k, of: of || undefined, G: of ? of.G.echo() : new FIGURES[k](this.F) }; if (of) c.G.noShadow?.(true); L.push(c); this.early(c.G.G, ...(c.G.strokes ?? []).map((s) => s.mesh)) } c.f = f; c.G.cold = true; f.shape = c.G }
      // a copy that comes between the lens and you goes down into the floor until it is out of the way: nobody looks into its back
      if (f.copy && this.play.lens) { const L = this.play.lens, d = hyp(f.x - L.x, f.z - L.z); f.low = clamp((f.low ?? 0) + (d < 4.6 && d < gap(this.me, L) - 0.2 ? 5 : -4) * dt) }
      const gone = f.hid > 0.98 || f.low > 0.98 || f.s === 'gone' || this.unseen(f); c.G.G.visible = !gone; if (gone) { c.G.cold = true; continue } const y = f.y; f.y = y - Math.max(f.hid ?? 0, f.low ?? 0) * 3.6; f.v = hyp(f.vx, f.vz); f.id2 = f.blowN; const small = k !== f.kind && !f.copy; try { c.G.show(small ? speaks(f, f.v) : k === 'doorman' ? body(f, f.stop > 0 ? 0 : dt, t) : k === 'plumb' ? hangs(f, dt, t, (x, z) => this.S.land.floor(x, z, f.stage.y + 1)) : k === 'mason' ? stands(f, t, S.land.floor) : k === 'conductor' ? Object.assign((f.body ??= {}), { x: f.x, y: f.y, z: f.z, yaw: f.yaw, s: f.s === 'leaps' || f.s === 'waits' ? 'idle' : f.s === 'idle' && f.v > 0.4 ? 'walk' : f.s, t: f.s === 'stuck' ? 3 * clamp(f.t / Math.max(0.1, f.t + f.open)) : f.t, face: f.face, side: f.side, move: f.move, blowN: f.blowN, v: f.v, stop: f.stop, b: f.b, beat: f.now }) : f, t, dt); if (k === 'plumb') lighter(c.G, f); else if (k === 'mason') { if (c.G.off) c.G.off.eye = f.lid && f.out === 2 ? Math.max(-1, (c.G.off.eye ?? 0) - dt * 9) : c.G.off.eye; solid(c.G, this.things, f.stop > 0 ? 0 : dt); if (c.G.steps !== c.steps) { c.steps = c.G.steps; const d = hyp(f.x - this.me.x, f.z - this.me.z); if (d < 45) { this.sound.play('slam', 0.4 * clamp(1.2 - d / 45)); this.shake = Math.max(this.shake ?? 0, 0.5 * clamp(1.1 - d / 30)) } } } if (small) { c.G.G.scale.setScalar(SMALL); c.G.G.position.set(f.x * (1 - SMALL), f.y * (1 - SMALL), f.z * (1 - SMALL)) } } finally { f.y = y } if (f.size && f.great) { const g = c.G.G, q = f.size; g.scale.setScalar(q); g.position.set(f.x * (1 - q), f.y * (1 - q), f.z * (1 - q)) } else if (c.big) { c.G.G.scale.setScalar(1); c.G.G.position.set(0, 0, 0) } c.big = !!f.great
      // what the thief carries over its head
      if (k === 'thief') { const b = c.box ??= new ChestFigure(false); if (!c.boxed) { c.boxed = true; this.early(b.G) } b.G.visible = f.bag === 'chest' && f.s !== 'dead'; if (b.G.visible) { b.G.matrixAutoUpdate = false; b.G.matrix.copy(c.G.hold); b.G.matrixWorldNeedsUpdate = true } } }
    for (const k in this.toys) { const c = this.toys[k]; if (c.of && !S.foes.includes(c.of)) { c.of = null; c.G.visible = false } } if (this.stones?.of && !S.foes.includes(this.stones.of)) { this.stones.of = null; this.stones.hide() }
    for (const c of L) if (c.f && !S.foes.includes(c.f)) { if (c.G.G.scale.x !== 1) { c.G.G.scale.setScalar(1); c.G.G.position.set(0, 0, 0) } c.f = null; c.G.G.visible = false; if (c.box) c.box.G.visible = false } }
  // his theatre: made as soon as he is on his way there, kept for the next time
  // Plumb's slab hangs on a beam like a scale. In her second act it leans to one side for good, in her third it rocks: her weight slides elsewhere each time
  leans(dt) { const B = this.boss, L = this.things.slab, b = L?.box; if (!b || B?.kind !== 'plumb' || !B.act || B.s === 'dead' || B.s === 'works') return; const q = B.act === 1 ? 1 : Math.sin(this.S.time * 0.8); L.hit(q > 0 ? 1e4 : -1e4, (b.z0 + b.z1) / 2, 1.3 * dt * Math.abs(q)) }
  theatre_(dt) { this.leans(dt); /* the light shows the way up; who is nearly there would only be blinded by it */ if (this.run?.phase === 'north' && hyp(this.me.x - this.run.region.stage.x, this.me.z - this.run.region.stage.z) < 48) this.things.north?.call?.(false); const B = this.boss, T = B?.set; if (T?.lifts[0]?.s || this.leaves_) { if (!this.leaves_ && !(B.s === 'works' && gap(B, this.me) > 200)) { this.leaves_ = new DoorsShow(this.things); this.early(...this.leaves_.all) } this.leaves_?.show(T?.lifts[0]?.s ? T : null) } if (T?.lifts[0]?.s) return; if (!T) { if (this.house?.k > 0 || this.house?.fall > 0) this.house.show(null, [], this.me, dt); return } if (!this.house) { if (B.s === 'works' && gap(B, this.me) > 200) return; this.house = new TheatreShow(T, this.things, this.at?.lamps); this.early(...this.house.all) } this.house.of = T; this.house.show(B, this.S.people, this.me, dt) }
  // how much of the floor in the north is theirs
  painted(p) { const c = (p === this.me ? this.F : p.mate?.F)?.loud; return c && this.things.north?.share().find((q) => q.c.every((v, i) => Math.abs(v - c[i]) < 0.02))?.k || 0 }
  // the great one behind the sheet: up when it is decided, its eyes on whoever has the most, and down again with the next day
  north(e) { const N = this.things.north; if (!N) return; if (e === 'decide') { N.wake(); N.call?.(false) } else if (e === 'next' || e === 'north') { N.sleep(); N.call?.(e === 'north') } else if (this.S.end?.how) { let b = null; for (const p of this.S.end.P) if (!b || (p.ink ?? 0) > (b.ink ?? 0)) b = p; N.look(b) } }
  // splashes for anybody. k 0 ink, 1 water
  drop(n, x, y, z, k = 0, to = [0, 0], power = 1) { this.drops.throw(n, x, y, z, this.S.land.floor(x, z, y + 0.3), k, to, power) }
  // a boss and its place. The leaf of a door is solid until the rules open it, whether a picture shows it or not
  comes(k) { const T = this.things, w = T[k]; for (const d of w.doors ?? []) { const X = d.x - Math.sin(d.yaw) * 0.2, Z = d.z - Math.cos(d.yaw) * 0.2; d.box ??= T.boxes.find((b) => Math.abs((b.x0 + b.x1) / 2 - X) < 0.05 && Math.abs((b.z0 + b.z1) / 2 - Z) < 0.05 && b.hi > d.y + 2 && b.lo < d.y + 1) } return new LATER[k](this.S, w) }
  step(dt, yaw, I) { const S = this.S, m = this.me; S.clock = this.play.t - this.play.acc; if (this.wants === 'plumb' && this.t > 0.2) this.things.plumb ??= trial(this.things, own); if (this.wants === 'mason') this.things.mason ??= { x: -385, z: -270, r: 16, y: this.S.land.floor(-385, -270, 999) }; const w = this.wants && this.things[this.wants]; if (w) { this.boss = this.comes(this.wants); S.foes.push(this.boss); this.wants = null; const A = this.boss.stage; if (Math.abs(m.y - A.y) > 8 || gap(m, A) > 40) this.play.put(gap(m, A) > 40 ? A.x : m.x, A.y, gap(m, A) > 40 ? A.z + 4 : m.z, Math.atan2(A.x - m.x, A.z - m.z)) } if (this.auto) { const q = asks(S, this.auto, m, this.auto.think(dt)); q.look = I.look; I = Object.assign(I, q) } else m.eye = yaw + Math.PI; if (I.lock) this.held = null; const stick = Math.min(1, hyp(I.mx, I.mz)), dir = stick > 0.1 ? Math.atan2(I.mx, I.mz) : m.yaw; S.act(m, dt, I, dir, stick); for (const f of this.mates) f.step(S, dt); S.step(dt); if (S.ev.length) this.heard() }
  // how to stand while the fight has you, or null
  pose(m) { return m.pose }
  heard() { for (const e of this.S.ev) this.on(e); this.S.ev.length = 0 }
  on(e) {
    const m = this.me, near_ = e.who === m, at = e.at, d = e.dir ?? [0, 0], X = at ?? (e.foe ? [e.foe.x, e.foe.y + 0.5, e.foe.z] : e.who ? [e.who.x, e.who.y + 1, e.who.z] : [m.x, m.y, m.z]), far = clamp(1.25 - hyp(X[0] - m.x, X[2] - m.z) / 26), side = Math.sin(Math.atan2(X[0] - m.x, X[2] - m.z) - (this.play.lens?.yaw ?? 0)) * -clamp(hyp(X[0] - m.x, X[2] - m.z) / 7) * 0.7, s = (n, k = 1) => this.sound.play(n, k * far, side), quake = (k) => { this.shake = Math.max(this.shake, k * far) }, fl = this.S.land.floor(X[0], X[2], X[1] + 0.3)
    if (e.t === 'act' && e.foe?.at) this.things[e.foe.kind]?.act?.(e.n); else if (e.t === 'dead' && e.foe?.boss && !e.foe.copy) this.things[e.foe.kind]?.act?.(0)
    if (e.t === 'decide' || e.t === 'next' || e.t === 'north') this.north(e.t)
    if (e.t === 'swing') s('swing', e.dull ? 0.3 : 0.7 + e.n * 0.12)
    else if (e.t === 'hit') { const side = e.n === 1 ? 1 : -1, t = e.big ? d : [d[0] * 0.5 + d[1] * side, d[1] * 0.5 - d[0] * side]; this.drops.throw(e.big ? 44 : 20, ...X, fl, 0, t, e.big ? 1.6 : 1.15); this.marks.put(e.big ? 1 : 0, ...X, e.big ? 1.35 : 0.8); s(e.big ? 'chop' : 'cut', e.big ? 1 : 0.8 + (e.n - 1) * 0.15); if (near_) quake(e.big ? 1 : 0.45) }
    else if (e.t === 'dull') { this.marks.put(5, ...X, 0.45); s('plate', 0.35) }
    else if (e.t === 'shut') { this.marks.put(2, ...X, 0.6); s('clang', 0.7); if (near_) quake(0.5) }
    else if (e.t === 'parry') { this.marks.put(3, ...X, 1.7); this.drops.throw(26, ...X, fl, 0, [-d[0], -d[1]], 1.5); s('perfect', 1); quake(1.1) }
    else if (e.t === 'slip') s('dodge', 1)
    // the clot leaves, is sent on, falls to the ground; somebody is thrown
    else if (e.t === 'passes') { s('swing', 1.1); if (near_) s('spring', 0.7) }
    else if (e.t === 'passed') { this.marks.put(3, ...X, 1.9); this.drops.throw(18, ...X, fl, 2, d, 2.2); s('perfect', 0.9); quake(near_ || e.by === m ? 1 : 0.5) }
    else if (e.t === 'lapses') this.drops.throw(16, ...X, fl, 2, [0, 0], 0.9)
    else if (e.t === 'sent') { this.marks.put(6, X[0], fl + 0.05, X[2], 1.6); this.drops.throw(10, ...X, fl, 0, d, 1.4); s('shove', 0.8); s('hop', 1); if (near_ || e.by === m) quake(0.6) }
    else if (e.t === 'bounce') { this.marks.put(6, X[0], X[1] + 0.05, X[2], e.well ? 1.5 : 1.0); this.drops.throw(e.well ? 26 : 12, ...X, fl, 0, [0, 0], 1.1); s('hop', e.well ? 1 : 0.6) }
    else if (e.t === 'tell') s({ shade: 'whisper', stilts: 'creak', giant: 'horn' }[e.foe?.kind] ?? (e.foe?.great ? 'horn' : 'tell'), e.who === m ? 1 : 0.7)
    else if (e.t === 'stirs') s('tell', e.who === m ? 0.9 : 0.25)
    else if (e.t === 'drops') { this.marks.put(4, ...X, e.l * 0.8); this.drops.throw(18, ...X, fl, 0, e.of === 'doorman' || e.of === 'stray' ? [fx(e.foe.yaw), fz(e.foe.yaw)] : [0, 0], 1.5); s(e.of === 'stray' ? 'water_' : e.of === 'conductor' ? 'clang' : 'stone', 0.7); if (hyp(X[0] - m.x, X[2] - m.z) < 5) quake(0.5) }
    else if (e.t === 'feeds') { const B = e.foe; this.drops.throw(26, ...X, fl, 0, [B.x - X[0], B.z - X[2]].map((v) => v / (hyp(B.x - X[0], B.z - X[2]) || 1)), 1.6); s('gulp', 0.8) }
    else if (e.t === 'firm') s('clang', 0.4)
    else if (e.t === 'choice') { s('whoosh', 1); s('giggle', 0.7) }
    else if (e.t === 'called') { this.drops.throw(90, ...X, fl, 0, d, 2.2, 1.4); this.marks.put(1, ...X, 2.4); s('finish', 0.9); s('whoosh', 1.2); quake(1) }
    else if (e.t === 'screen') { this.marks.put(0, ...X, 1); s(e.broken ? 'wood' : 'cut', 0.9) }
    else if (e.t === 'north') s('horn', 0.8)
    else if (e.t === 'loses') { this.drops.throw(30, ...X, fl, 0, [0, 0], 1.6); s('undone', 1); s('gulp', 0.7) }
    else if (e.t === 'burst') { this.signs.burst(e, this.play.lens); this.drops.throw(40 + 4 * e.n, ...X, fl, 0, d, 2.2, 1.4); this.marks.put(1, ...X, 1.6 + e.n * 0.08); s('finish', 1); s('raised', 0.8); quake(1.4) }
    else if (e.t === 'set') { if (e.n) { s('horn', 1); s(e.n === 1 ? 'stone' : 'whoosh', 1.2); s('slam', 0.8); quake(1.2) } }
    else if (e.t === 'washed') { this.drops.throw(16, ...X, fl, 0, [0, 0], 1.1); s('gulp', near_ ? 0.8 : 0.3) }
    else if (e.t === 'grazed') { this.marks.put(0, ...X, 0.6); s('cut', 0.5) }
    else if (e.t === 'keen') { this.marks.put(3, ...X, 2.6); s('perfect', 1); s('raised', 1) }
    else if (e.t === 'reads') s('whisper', 0.8)
    else if (e.t === 'lit') s('lit', e.who === m ? 1 : 0.7)
    else if (e.t === 'clears') { this.marks.put(3, ...X, 3.4); s('raised', 1); s('learned', 0.8) }
    else if (e.t === 'dash') { s('swing', 1.1); if (e.foe?.kind === 'doorman') this.drops.throw(40, ...X, fl, 0, [0, 0], 1.6, 1.2) }
    else if (e.t === 'door') { s('wood', 1); s('creak', 0.8) }
    else if (e.t === 'home') s('wood', 0.7)
    else if (e.t === 'knock') { this.marks.put(2, ...X, e.big ? 1.3 : 0.8); s('stone', e.big ? 1 : 0.6); s('clang', e.big ? 0.8 : 0.5); if (near_) quake(e.big ? 0.9 : 0.4) }
    else if (e.t === 'calls') { s('horn', 1); s('whoosh', 0.8) }
    else if (e.t === 'rammed') { s('slam', 1); s('clang', 1); this.drops.throw(70, ...X, fl, 0, [0, 0], 2.4); quake(1) }
    else if (e.t === 'lid') { this.marks.put(2, ...X, 1.6); s('slam', 0.7); s('stone', 1); if (near_) quake(0.8) }
    else if (e.t === 'looks') s('stone', 0.7)
    else if (e.t === 'clings') s('undone', 0.5)
    else if (e.t === 'jammed') { this.marks.put(2, ...X, 1.4); s('wood', 1.2); s('clang', 0.8); if (near_) quake(0.6) }
    else if (e.t === 'nailed') { this.marks.put(1, ...X, 0.8); s('wood', 0.7) }
    else if (e.t === 'trips') { s('whoosh', 0.8); s('clang', 0.5) }
    else if (e.t === 'shaken') { s('whoosh', near_ ? 1 : 0.5); if (near_) quake(0.8) }
    else if (e.t === 'drags') { s('whoosh', 1); s('creak', 1) }
    else if (e.t === 'through') { this.drops.throw(30, ...X, fl, 0, [0, 0], 1.4); s('whoosh', 1); s('perfect', 0.7); if (near_) { m.show = m.yaw; this.play.lens?.set(m.yaw + Math.PI, 0.2); this.play.cut++ } }
    else if (e.t === 'leaps' && e.foe?.jump && e.foe.chase) { this.trail.leaps(e.foe.jump); s('jump', 1.1); s('cape', 0.9) }
    else if (e.t === 'lands') { this.marks.put(4, ...X, 1.6); s('tile_', 1.2) }
    else if (e.t === 'slam') { if (e.foe?.kind === 'plumb') this.things.slab?.hit(X[0], X[2], 0.8); this.marks.put(4, X[0], X[1], X[2], 2.6); this.drops.throw(34, ...X, fl, 0, [0, 0], 1.7); s('slam', 1); if (hyp(X[0] - m.x, X[2] - m.z) < 12) quake(1) }
    else if (e.t === 'finish') { this.marks.put(1, ...X, 2.6); this.drops.throw(70, ...X, fl, 0, d, 2.1, 1.3); s('finish', 1); quake(1.4) }
    else if (e.t === 'found') { this.marks.put(1, X[0], X[1] + 1.4, X[2], 1.6); s('perfect', 0.7) }
    else if (e.t === 'fooled' || e.t === 'torn') { this.drops.throw(30, ...X, fl, 0, [0, 0], 1.6, 0.8); s('cut', 0.6) }
    else if (e.t === 'kneel') { s('slam', 1); this.drops.throw(60, ...X, fl, 0, [0, 0], 2.2); quake(1) }
    else if (e.t === 'mended') { if (near_) s('learned', 0.6) }
    else if (e.t === 'out') { this.drops.throw(40, ...X, fl, 0, [0, 0], 1.6, 1.2) }
    else if (e.t === 'leap') s('swing', 0.5)
    else if (e.t === 'chest') { this.marks.put(1, ...X, 1.5); s('wood', 1); s('raised', 0.9); if (near_) quake(0.5) }
    else if (e.t === 'locked') { this.marks.put(2, ...X, 0.5); s('wood', 0.6); s('clang', 0.25) }
    else if (e.t === 'takes') { this.marks.put(3, ...X, 1.3); s('undone', 0.9); s('raised', 0.6) }
    else if (e.t === 'smoulders') { this.marks.put(5, ...X, 0.6); s('fizz', 0.8) }
    else if (e.t === 'kindled') { this.marks.put(3, ...X, 1.5 + 0.4 * e.n); this.sound.step = e.n; s('link', 0.9); s('raised', 0.6); s('fizz', 0.4) }
    else if (e.t === 'snuffed') { this.drops.throw(12, ...X, fl, 0, [0, 0], 0.9); s('gulp', 0.5) }
    else if (e.t === 'flare') { for (const q of e.from) this.marks.put(3, ...q, 2.6); this.marks.put(3, ...X, 6); this.drops.throw(70, ...X, fl, 0, [0, 0], 2.2, 1.3); s('finish', 1); s('squares', 1); quake(1.2) }
    else if (e.t === 'lamp') { this.marks.put(3, ...X, 2.2); s('raised', 1.1); s('fizz', 0.5) }
    else if (e.t === 'again') { (near_ ? this.F : e.who?.mate?.F)?.again?.(); this.marks.put(1, ...X, 1.7); s('swing', 1.1) }
    else if (e.t === 'sun') { this.marks.put(3, ...X, 5.5); s('parry', 0.9) }
    else if (e.t === 'stone') { this.marks.put(4, ...X, e.R); this.drops.throw(30, ...X, fl, 0, [0, 0], 1.5); s('stone', 1.2); s('slam', 0.8); quake(1.1) }
    else if (e.t === 'rises') { this.drops.throw(16, ...X, fl, 0, [0, 0], 0.9); s('roar', 0.35) }
    else if (e.t === 'flat') { const f = e.foe; this.marks.put(4, f.x, f.y + 0.04, f.z, 1.3); this.drops.throw(18, f.x, f.y + 0.05, f.z, f.y, 0, [0, 0], 1); s('slam', 0.4); if (gap(f, m) < 6) quake(0.35) }
    else if (e.t === 'bowl') { this.drops.throw(30, ...X, fl, 0, d, 1.4); s('chop', 0.8) }
    else if (e.t === 'hurt') { this.drops.throw(22, ...X, fl, 2, d, 1.1, 0.7); this.marks.put(0, ...X, 0.9); if (near_) { s('hurt', 1); this.F.hit('chest', d, 1.2) } quake(1) }
    else if (e.t === 'down') { this.drops.throw(40, ...X, fl, 2, d, 1.4, 0.8); s('hurt', 1.1); s('slam', 0.6); quake(1.3) }
    else if (e.t === 'shoved' || e.t === 'robs') { if (near_ || e.q === m) { this.blow = near_ ? e.q : e.who; this.blowT = this.t } this.marks.put(1, ...X, e.big ? 1.5 : 1.0); this.drops.throw(e.t === 'robs' ? 24 : 12, ...X, fl, 0, d, 1.4); s('shove', 0.9); if (near_ || e.q === m) quake(0.7) }
    else if (e.t === 'blocked') { this.marks.put(2, ...X, 0.7); s('clang', 0.9); if (near_) quake(0.4) }
    else if (e.t === 'draws') s('tell', e.who === m ? 0.9 : 0.4)
    else if (e.t === 'squares') s('squares', 0.9)
    else if (e.t === 'thief' || e.t === 'snatch' || e.t === 'carried') s('giggle', 0.9)
    else if (e.t === 'arrive') { s('land', 1.2); s('learned', 0.7) }
    else if (e.t === 'over') s('clean', 0.6)
    else if (e.t === 'drinks') s('gulp', 1)
    else if (e.t === 'beaten') { this.drops.throw(26, ...X, fl, 0, [0, 0], 1.4); s('slam', 0.6) }
    else if (e.t === 'joins') { const q = e.r; this.marks.put(3, q.x, q.y + 1.2, q.z, 1.8); s('learned', 1) }
    else if (e.t === 'freed' || e.t === 'robbed') { this.marks.put(1, ...X, 1.6); s('raised', 0.9) }
    else if (e.t === 'note') { this.marks.put(4, ...X, 1.6); this.sound.step = e.n; s('sung', 0.7 + 0.1 * e.k) }
    else if (e.t === 'rung') { this.marks.put(5, ...X, 0.9); s('hurt', 0.6) }
    else if (e.t === 'buckle') { this.marks.put(4, ...X, 1.6); s('stone', 0.9); quake(0.6) }
    else if (e.t === 'spoils') { this.drops.throw(90, ...X, fl, 0, [0, 0], 2.6, 1.4); s('finish', 1); quake(1.4) }
    else if (e.t === 'lump') { this.drops.throw(26, ...X, fl, 0, [0, 0], 1.3); this.sound.step = e.n; s('link', 1); s('gulp', 0.7) }
    else if (e.t === 'decide') { this.marks.put(3, ...X, 4); s(e.how === 'all' ? 'squares' : 'roar', 1.2); quake(1.3) }
    else if (e.t === 'small' || e.t === 'back') { this.drops.throw(24, ...X, fl, 0, [0, 0], 1.3); s('pop', 0.9) }
    else if (e.t === 'trips') { this.marks.put(4, ...X, 3); s('slam', 1.2); quake(1.5) }
    else if (e.t === 'won') { this.drops.throw(90, ...X, fl, 0, [0, 0], 2.4, 1.4); this.marks.put(1, ...X, 3); s('finish', 1.2); s('learned', 1); quake(1.4) }
    else if (e.t === 'hole') { s('hole', 1.2); quake(1.5); this.hole ??= new Hole(); this.hole.at = X }
    else if (e.t === 'raise') { this.marks.put(4, e.who.x, e.who.y + 0.04, e.who.z, 1.8); s('learned', 0.7) }
    else if (e.t === 'dead') { this.drops.throw(80, ...X, fl, 0, [d[0] * 0.5, d[1] * 0.5], 1.9, 1.15); this.marks.put(1, ...X, 1.8); s('finish', 0.7); if (gap(e.foe, m) < 9) quake(1.3) } }
  // steps, hands, cape, wind and the music: what is not a blow
  air(dt) { const m = this.me, P = this.play, X = this.sound, S = this.S, Q = this.run; const hole = S.end?.mode === 'hole'; for (const [n, k] of P.heard ?? []) { if (hole) break; if (n === 'step') X.play(this.under(m), k); else if (n === 'hand' || n === 'grab') X.play('hand', 0.4 + 0.6 * k); else if (n === 'hoof') X.play('hoof', k); else if (n === 'land') X.play('land', 0.25 + k); else if (n === 'jump' || n === 'kick' || n === 'leap') X.play('jump', 0.7); else if (n === 'glide' || n === 'dive') X.play('cape', 1); else if (n === 'roll') X.play('dodge', 0.6); else if (n === 'splash') X.play('water_', 0.5 + k); else if (n === 'mount' || n === 'spur') X.play('whoosh', 0.7) }
    let near_ = 99, open = false; for (const f of S.foes) { const d = gap(f, m), b = f.bare > 0.02; if (b && !f.wasOpen && d < 14) X.play('open', f.boss ? 1 : 0.55); f.wasOpen = b; if (b && f.boss && d < 16) open = true; if (f.solid && !f.chase && !f.runs && (f.awake !== false)) near_ = Math.min(near_, d) } if (near_ < 11) this.heat = 1; else this.heat = Math.max(0, (this.heat ?? 0) - dt / 3); const p = Q?.phase, e = S.end?.mode, B = this.boss
    const mood = p === 'fall' ? 'fall' : e ? { spoils: 'spoils', laugh: 'laugh', hole: 'none', all: 'all' }[e] ?? 'stage' : B && !B.chase && B.s !== 'dead' ? 'stage' : B?.s === 'dead' ? 'none' : this.heat > 0.01 ? 'fight' : B && B.s !== 'works' && B.chase && gap(B, m) < 42 ? 'chase' : S.night ? 'night' : 'way', v = hyp(m.vx, m.vy, m.vz), sky = m.s === 'fall' || m.s === 'glide' || m.s === 'dive'
    if ((this.whereT = (this.whereT ?? 0) - dt) < 0) { this.whereT = 0.8; this.place = placeOf(m) } const big = B?.kind === 'stray' && B.s !== 'dead' ? B : null, W = (this.wild ??= new Wild()), calm = this.place === 'gardens' ? 1 - 0.8 * this.heat : 0; for (const [n, k, pan, f] of W.step(dt, m, this.play.lens?.yaw ?? 0, big, calm)) { X.f = f; X.play(n, k, pan) }
    X.flows({ mood: moodOf(mood, mood === 'stage' ? B?.kind : this.place), clock: S.clock, high: high(m, this.place), falls: W.falls, hush: open, heat: mood === 'stage' ? 0.4 + 0.6 * (B?.worn ?? 1) : this.heat, wind: sky ? clamp(v / 50, 0.15, 1) : clamp((v - 8) / 60, 0, 0.3), rain: U.uRain.value, night: U.uNight.value }) }
  under(m) { const G = this.play.solid; if (m.wet || this.play.water(m.x, m.z) > m.y + 0.05 && this.play.water(m.x, m.z) < m.y + 1.2) return 'water_'; G.floor(m.x, m.y, m.z, 0.15, 0.3, 0.5); const b = G.hit; for (const [x0, z0, x1, z1] of (this.run?.region ?? ROOFS).wood) if (m.x > x0 && m.x < x1 && m.z > z0 && m.z < z1) return 'wood_'; if (b?.tri) return 'tile_'; if (b) return 'stone_'; return this.things.level(m.x, m.z, m.y) !== undefined || this.ground.road?.[Math.round((m.z + 800) / 2) * 801 + Math.round((m.x + 800) / 2)] > 0.4 ? 'stone_' : 'grass_' }
  // ---- who is awake, and the rings of ink
  places_(dt) { const S = this.S, m = this.me; for (const p of this.places) { const d = hyp(p.x - m.x, p.z - m.z); if (!p.on && p.left > 0 && d < WAKE) { p.on = true; for (let i = 0; i < p.left; i++) { const a = i * 2.1 + p.x, x = p.x + Math.cos(a) * p.R * 0.42, z = p.z + Math.sin(a) * p.R * 0.42, b = new Blot(S, { x, z, y: this.S.land.floor(x, z, p.y + 0.1), yaw: a, place: p }); b.ring = 0; S.foes.push(b) } } else if (p.on && d > SLEEP) { p.on = false; S.foes = S.foes.filter((f) => f.place !== p) } const want = p.left <= 0 || p.on ? 0 : p.R; p.r += (want - p.r) * near(want ? 2 : 5, dt); if (p.r < 0.05 && !want) p.r = 0 } }
  draw(dt, t = U.uT.value) {
    if (this.play.lens) this.moment_ ??= new Show(this.play)
    for (const [o, v, c] of this.forced.splice(0)) { o.visible = v; o.frustumCulled = c } this.t += dt; if (this.story && !this.run && this.mates.length >= this.friends && this.t > 0.1) this.begins(); if (this.run) { const q = this.run, k = [q.dusk, q.night, q.rain].map((v) => +v.toFixed(3)) + ''; if (k !== this.hour) { this.hour = k; day(q.dusk, q.night, q.rain) } this.north() } if (this.mates.length < this.friends && (this.story || this.t > 0.4)) { const f = new Mate(this.S, this.play, this.mates.length + 1); this.mates.push(f); if (f.F.stroke) this.early(f.F.stroke) } { const k = (this.play.acc ?? 0) * 120; for (const f of this.mates) f.draw(dt, k, this.pose(f.m)) } this.signs.show(this.me, this.S.crew, this.S.foes.some((f) => f.solid && !f.chase && gap(f, this.me) < 14), dt); this.signs.chain(this.S.crowd, this.S); this.shake = Math.max(0, this.shake - dt * 5); this.places_(dt); if (this.hole) this.hole.show(this.S.end?.mode === 'hole' ? this.S.end.hole : 0, t); const S = this.S, m = this.me, Z = this.things.spots; let rage = 0
    for (const p of S.people) { const F = p === m ? this.F : p.mate?.F, k = p.arm ?? 'blade'; if (F) { F.size(p.size ?? 1); const q = clamp(((p.ink ?? 0) - (S.end?.mode === 'all' ? 2 : 0)) / 6) * (S.end ? 1 : 0), z = p.s === 'giant' ? 1 : p.small ? 0.7 : Math.max(q, Math.min(0.4, BLACK * (p.taken ?? 0))); if (Math.abs((F.inked ?? 0) - z) > 0.004) { F.inked = (F.inked ?? 0) + (z - (F.inked ?? 0)) * near(5, dt); F.ink(F.inked) } } if (F && (F.held ?? 'blade') !== k) F.hold(k) } if (!this.run) S.night = U.uNight.value > 0.6; this.stuff.show(S, m, t, dt); this.shows(t, dt); (this.called ??= new Called(this)).show(t, dt); this.theatre_(dt); this.floor.show(this.run ? S.blows : S.foes, dt)
    // the grey of all who are still at work: one number each, for whoever paints it (things.grey); until then the ink there is
    if (this.run && S.grey) { const G = (this.things.grey ??= {}); G.list = S.grey.list; G.free = S.grey.free; if (!G.own) for (const q of G.list) { const z = (this.stains ??= new Map()).get(q.name) ?? (() => { const o = { grey: true, x: q.x, y: q.y, z: q.z, r: 0, red: 0 }; Z.push(o); this.stains.set(q.name, o); return o })(); z.r = q.r } }
    // each ring lags a little behind its enemy, and springs in when he is hurt
    for (const f of S.foes) { const z = (f.zone ??= (() => { const q = { x: f.x, y: f.y, z: f.z, r: 0.01, v: 0, hp: f.hp, R: 0, red: 0, foe: f }; Z.push(q); return q })()), want = (f.boss && this.run?.phase === 'fall' && m.y > f.y + 30 ? clamp((m.y - f.y) / 8, 8, 24) : f.wide) + (f.s === 'tell' ? 0.35 + 0.12 * Math.sin(f.t * 30) : 0), k = near(7, dt); if (f.hp < z.hp) z.v -= 9; z.hp = f.hp; z.x += (f.x - z.x) * k; z.y += (f.y - z.y) * k; z.z += (f.z - z.z) * k; const h = Math.min(dt, 0.033); z.v += ((want - z.r) * 130 - z.v * 12) * h; z.r = Math.max(0, z.r + z.v * h); z.red = f.red; rage = Math.max(rage, f.red * clamp(1.4 - gap(f, m) / 12)) }
    for (let j = Z.length - 1; j >= 0; j--) if (Z[j].foe && !S.foes.includes(Z[j].foe)) { Z[j].r -= dt * 6; if (Z[j].r <= 0) Z.splice(j, 1) } U.uRage.value = rage; if (!this.drawn) { this.drawn = true; this.early(this.floor.mesh, this.trail.mesh, this.F.stroke, ...this.stuff.early) }
    this.air(dt); this.leads(dt, t)
    // whom the eye should keep in view
    let best = null, q = 9; for (const f of S.foes) { if (!f.solid) continue; const d = gap(f, m) - (f.attacks ? 3 : 0) - (f === this.lock ? 2 : 0); if (d < q) { q = d; best = f } } const B = this.boss; this.lock = S.end?.mode === 'all' ? this.rivals() : B?.holds && B.holds > gap(B, m) && !B.rides?.(m) ? B : best }
  // everybody against everybody: the eye holds the one you are at blows with, and leaves them only for somebody much nearer
  rivals() { const m = this.me, R = this.rival; let q = null, b = 9; for (const p of this.S.people) { if (p === m || p.s === 'down' || p.gone) continue; const d = gap(p, m) - (p === R.of ? 2.5 : 0) - (p === this.blow && this.t - this.blowT < 4 ? 4 : 0); if (d < b) { b = d; q = p } } R.of = q; if (!q) return null; R.x = q.x; R.y = q.y; R.z = q.z; return R }
  // where he fled
  leads(dt, t) { const B = this.boss, m = this.me; if (!B || !B.chase) this.trail.stops(); this.trail.show(t, dt);
    const F = this.run?.phase === 'fall' && m.t > 0.4 && m.y > B.y + 25; this.signs.edge(F || B && B.chase && B.s !== 'works' && B.s !== 'drift' && gap(B, m) < 70 ? B : null, this.play.lens, F) }
}
