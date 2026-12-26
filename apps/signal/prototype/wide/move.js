// How you move: run, roll, jump, climb anything, over every edge, glide on the cape, dive and bounce, ride. Rules in steps of 1/120 s, no picture (also for node)
import { ride, pal, call, sat } from './ride.js'
import { through, carry } from './folded-gates.js'
import { thrown, flings, comes, sworn, struck, meets, atop, lets, hands, THROW } from './pair.js'
export const H = 1 / 120, RUN = 7.2, R = 0.34, TALL = 1.75, STEP = 0.52, CLIMB = 4.6, CHEST = 1.05, ROLL = { time: 0.6, from: 0.06, to: 0.40, fast: 10.6, slow: 4.2 }
const KNOWN = new Set(['run', 'roll', 'slide', 'over', 'air', 'dive', 'glide', 'climb', 'ride', 'sit', 'fall', 'door', 'atop'])
const G = 23, FALL = 36, WALK = 0.64, EDGE = 776, PI = Math.PI, hyp = Math.hypot, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), near = (k, h) => 1 - Math.exp(-k * h), to = (v, w, d) => (v < w ? Math.min(w, v + d) : Math.max(w, v - d)), soft = (t) => { t = clamp(t); return t * t * (3 - 2 * t) }
// things that carry: a box with vx vy vz, a disc also with wy (turn a second) round cx cz. How fast it goes where you stand, and one small step along with it
export const pace = (b, x, z) => (b.wy ? [(b.vx ?? 0) + b.wy * (z - b.cz), (b.vz ?? 0) - b.wy * (x - b.cx)] : [b.vx ?? 0, b.vz ?? 0])
// a slab that tips has wx wz (turn a second about x and z) round cx cz: it goes up on one side and down on the other
export const rise = (b, x, z) => (b.vy ?? 0) + (b.wx || b.wz ? (b.wz ?? 0) * (x - b.cx) - (b.wx ?? 0) * (z - b.cz) : 0)
export const ride1 = (m, b, h) => { if (b.wy) { const a = b.wy * h, c = Math.cos(a), s = Math.sin(a), X = m.x - b.cx, Z = m.z - b.cz, u = m.vx, w = m.vz; m.x = b.cx + X * c + Z * s; m.z = b.cz - X * s + Z * c; m.vx = u * c + w * s; m.vz = -u * s + w * c; m.yaw += a; if (m.show !== undefined) m.show += a } m.x += (b.vx ?? 0) * h; m.y += rise(b, m.x, m.z) * h; m.z += (b.vz ?? 0) * h }
export class Move {
  constructor(solid, { water = () => -99, winds = () => [] } = {}) { this.S = solid; this.water = water; this.winds = winds; this.heard = []; this.want = { jump: 0, dodge: 0 }; this.me = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, s: 'run', t: 0, ground: true, wet: false, wall: [0, 0, 1], rise: 0, up: 0, side: 0, q: 0, vu: 0, vs: 0, spring: 0, chain: 0, lean: 0, lift: 0, pitch: 0, v: 0, along: 0, hard: 0, u: 0, size: 1 }; this.free = 0; this.late = 0; this.dived = false; this.bend = 0; this.cam = 0; this.lost = 0; this.pal = null; this.safe = [0, 0, 0, 0]; this.still = 0 }
  put(x, y, z, yaw = this.me.yaw) { Object.assign(this.me, { x, y, z, vx: 0, vy: 0, vz: 0, yaw, vu: 0, vs: 0, spring: 0, lean: 0 }); this.safe = [x, y, z, yaw]; this.go('run'); this.me.ground = true; return this }
  go(s) { this.me.s = s; this.me.t = 0 }
  say(what, k = 1) { this.heard.push([what, k]) }
  // the water here; whoever is deep under its rim is beside it, not in it
  wave() { const m = this.me, l = this.water(m.x, m.z); return m.y < l - 2 ? -99 : l }
  ask(a) { if (this.want[a] <= 0) return false; this.want[a] = 0; return true }
  // I: mx mz where to in the world, yaw where the camera looks, jump dodge pressed now, held: jump is held down
  step(h, I) {
    const m = this.me; m.t += h; this.free = Math.max(0, this.free - h); this.late = Math.max(0, this.late - h); for (const a in this.want) this.want[a] = I[a] ? 0.16 : this.want[a] - h
    this.stick = Math.min(1, hyp(I.mx, I.mz)); if (this.stick < 0.12) this.stick = 0; this.dir = this.stick ? Math.atan2(I.mx, I.mz) : m.yaw; this.held = !!I.held; this.turned = wrap((I.yaw ?? 0) - this.cam); this.cam = I.yaw ?? 0
    if (this.sworn) sworn(this, h); if (this.due) struck(this, h)
    const x0 = m.x, y0 = m.y, z0 = m.z
    if (!(this.lead && this.dropping && this.wing(h))) this[m.s === 'fall' ? 'fall1' : m.s === 'dive' ? 'air' : m.s === 'roll' || m.s === 'slide' ? 'run' : m.s]?.(h, I); if (!KNOWN.has(m.s)) this.busy(h)
    { const G = this.S.things?.gates; if (G?.length && !'climb over door sit'.includes(m.s)) { let w; if (m.s === 'ride') { /* the beast goes through as soon as its nose does: its head must not end behind the picture in the door */ const X = Math.sin(m.yaw) * 1.7, Z = Math.cos(m.yaw) * 1.7, n = { x: m.x + X, y: m.y, z: m.z + Z, vx: m.vx, vz: m.vz, yaw: m.yaw }; w = through(G.filter((g) => g.h >= 3.4 && !g.train), [x0 + X, y0, z0 + Z], n); if (!w) w = through(G.filter((g) => g.train), [x0, y0, z0], m) /* a wagon goes on under its feet, not under its nose */; else { [m.x, m.y, m.z] = carry(w.s, w.t, m.x, m.y, m.z); m.vx = n.vx; m.vz = n.vz; m.yaw = n.yaw } } else w = through(G, [x0, y0, z0], m); if (w) { this.gate = w; this.say('gate', w.a); if (this.clear) this.clear = [m.x, m.y, m.z]; const p = this.pal; if (p) { [p.x, p.y, p.z] = carry(w.s, w.t, p.x, p.y, p.z); p.yaw += w.a } } } }
    if (hyp(m.x - x0, m.y - y0, m.z - z0) > 1.5) this.cuts = (this.cuts ?? 0) + 1 // through a door: others must not see a line drawn between the two sides (far.js)
    if (this.pal) pal(this, h); if (this.bearer) lets(this); if (m.s !== 'glide' && !(m.s === 'fall' && m.open > 0.4) || this.dropping && this.holds && (!this.holds.dropping || hyp(this.holds.me.x - m.x, this.holds.me.z - m.z) > 3.2)) m.hand = this.holds = null
    if (this.dropping && !'fall glide air dive'.includes(m.s)) { this.dropping = false; this.lead = null; this.say('arrive') }
    if (m.s !== 'door' && (Math.abs(m.x) > EDGE || Math.abs(m.z) > EDGE || m.y < -30 || !(m.x + m.y + m.z < 1e9) || this.lost > 0.5)) this.lostWay()
  }
  // ---- on the ground
  run(h) {
    const m = this.me, k = this.stick, S = this.S; m.ground = true; this.dived = false; let v = hyp(m.vx, m.vz); m.hard = Math.max(0, m.hard - h)
    if (m.s === 'roll') { const u = m.t / ROLL.time; if (k) m.yaw += clamp(wrap(this.dir - m.yaw), -2.4 * h, 2.4 * h); v = m.v0 * (1 - (1 - ROLL.slow / m.v0) * soft((u - 0.18) / 0.82)); m.vx = Math.sin(m.yaw) * v; m.vz = Math.cos(m.yaw) * v; if (u >= 1) this.go('run') }
    else if (m.s === 'slide') { const g = m.g, l = hyp(g[0], g[2]) || 1, a = 17 * (1 - g[1] * g[1]); m.vx += (g[0] / l * a + (k ? Math.sin(this.dir) * 9 : 0) - m.vx * 0.5) * h; m.vz += (g[2] / l * a + (k ? Math.cos(this.dir) * 9 : 0) - m.vz * 0.5) * h; { const w = hyp(m.vx, m.vz), q = 17 * Math.max(0.12, g[1]); if (w > q) { m.vx *= q / w; m.vz *= q / w } if (w > 0.5) m.yaw += wrap(Math.atan2(m.vx, m.vz) - m.yaw) * near(9, h) } }
    else {
      const top = (m.wet ? 4.4 : RUN * (m.size > 1 ? Math.sqrt(m.size) : 1) * (1 - 0.32 * clamp(m.along, 0, 1.2))) * Math.min(1, 0.12 + k) * (m.hard > 0 ? 0.35 : 1), wx = k ? Math.sin(this.dir) : 0, wz = k ? Math.cos(this.dir) : 0; m.skid = k > 0 && v > 4.5 && (m.vx * wx + m.vz * wz) / v < -0.4
      if (v > top + 0.3 && k && !m.skid) { const a = Math.atan2(m.vx, m.vz) + clamp(wrap(this.dir - Math.atan2(m.vx, m.vz)), -8 * h, 8 * h); v = Math.max(top, v - (v > RUN ? 7 : 30) * h); m.vx = Math.sin(a) * v; m.vz = Math.cos(a) * v }
      else { const t = k ? top : 0, X = wx * t - m.vx, Z = wz * t - m.vz, l = hyp(X, Z), a = (m.wet ? 14 : k ? (m.skid ? 62 : 44) : 52) * h; if (l > a) { m.vx += X / l * a; m.vz += Z / l * a } else { m.vx += X; m.vz += Z } }
      if (hyp(m.vx, m.vz) > 0.4 && !m.skid) m.yaw += wrap(Math.atan2(m.vx, m.vz) - m.yaw) * near(k ? 24 : 10, h)
    }
    if (!m.wet && (m.s === 'run' || m.s === 'roll' && m.t > ROLL.time - 0.1) && this.ask('dodge')) this.roll(this.dir)
    if ((m.s !== 'roll' || m.t > 0.1) && this.ask('jump')) return this.jump()
    this.walk(h)
  }
  roll(yaw, v = 0) { const m = this.me; m.yaw = yaw; m.v0 = clamp(Math.max(ROLL.fast, v), 0, 13.5); this.go('roll'); this.say('roll') }
  // who leaves what carried them keeps its speed
  parts() { const m = this.me, b = m.on; if (!b) return; const [a, c] = pace(b, m.x, m.z); m.vx += a; m.vz += c; m.on = null; this.free = Math.max(this.free, 0.08) }
  // something heavy that moves runs into you: up and aside, never through you
  // a wagon does it too, only without hurting: who falls between two is not shoved along the track
  struck(q) { const b = q[3], m = this.me; if (!b?.hits && b?.train === undefined || m.on === b) return false; const [a, c] = pace(b, m.x, m.z), [oa, oc] = m.on ? pace(m.on, m.x, m.z) : [0, 0], l = hyp(q[0], q[2]) || 1, X = q[0] / l, Z = q[2] / l, i = (a - oa) * X + (c - oc) * Z - (m.vx * X + m.vz * Z); if (i < 4) return false; const w = hyp(a, c) || 1, sx = -c / w, sz = a / w, k = (m.x - (b.x0 + b.x1) / 2) * sx + (m.z - (b.z0 + b.z1) / 2) * sz < 0 ? -9 : 9, again = this.free > 0.05 && m.s === 'air'; const g = b.hits ? 0.75 : 0.4; m.vx = a * g + sx * k + X; m.vz = c * g + sz * k + Z; if (again) return false; m.vy = b.hits ? 10.5 : 8.5; m.y += 0.05; m.ground = m.wet = false; m.on = null; this.free = 0.4; this.dived = false; this.go('air'); this.say('struck', clamp(i / 20)); if (b.hits) this.onHit?.([X, Z], i, b); return true }
  jump() { this.hops = 0; const m = this.me, long = m.s === 'roll', v = hyp(m.vx, m.vz); if (long) { const w = Math.max(v, m.v0 * 1.03); m.vx = Math.sin(m.yaw) * w; m.vz = Math.cos(m.yaw) * w } const up = thrown(this); m.vy = up ? THROW : m.wet ? 7.6 : long ? 7.6 : 8.8; if (up) { m.vx *= 0.55; m.vz *= 0.55 } this.parts(); m.ground = m.wet = false; this.late = 0; this.go('air'); this.say('jump', long ? 1.4 : 1) }
  // one step over the ground: out of walls, up and down stairs, onto what is low, up what is high
  walk(h) {
    const m = this.me, S = this.S, y0 = m.y, on = m.on, X0 = m.x, Z0 = m.z; if (on) ride1(m, on, h); m.x += m.vx * h; m.z += m.vz * h; S.push(m, R * m.size, TALL * m.size, STEP * m.size); for (const q of S.walls) if (this.struck(q)) return; if (S.stuck) this.lost += h; else this.lost = 0
    const held = hyp(m.x - X0, m.z - Z0) < Math.max(hyp(m.vx, m.vz), 2 * this.stick) * h * 0.4; if (held) for (const q of [S.roof, S.flat]) if (q && Math.abs(q[1]) < 0.96) S.walls.push(q) // wedged under a leaning roof: that is a wall too
    const w = this.facing()
    for (const q of S.walls) { const l = hyp(q[0], q[2]) || 1, i = -(m.vx * q[0] + m.vz * q[2]) / l; q.into = i; if (i > 0) { m.vx += q[0] / l * i; m.vz += q[2] / l * i } }
    if (w) { const l = hyp(w[0], w[2]) || 1, a = w[0] / l, c = w[2] / l, into = w.into; this.press = this.stick ? -(Math.sin(this.dir) * a + Math.cos(this.dir) * c) : 0; if (m.size < 1.2 && this.press > (held ? 0.1 : 0.34) && this.free <= 0 && m.hard <= 0) { this.pushed = (this.pushed ?? 0) + h; const T = this.top(a, c, 1.2); if (T !== null && (into > 2 || this.pushed > 0.07)) return this.vault(a, c, T, into); if (T === null && (into > 3 || this.pushed > 0.10)) return this.grab(w, Math.max(into, m.s === 'roll' ? 6 : 0)) } } else this.pushed = Math.max(0, (this.pushed ?? 0) - h * 0.4)
    const lvl = this.wave(), v = hyp(m.vx, m.vz); let f = S.floor(m.x, m.y, m.z, 0.2, STEP, 0.5 + v * h * 1.5), g = [S.nx, S.ny, S.nz], hit = S.hit; const F = Math.max(f, lvl - 1.05); m.wet = lvl > -50 && f < lvl - 1.0
    if (m.wet && m.y < F + 0.4) { m.y += (F - m.y) * near(10, h); m.along = 0; m.on = null; if (m.s === 'roll' || m.s === 'slide') this.go('run'); return }
    if (f < m.y - 0.46 - v * h * 1.5 || f < -1e8) { // nothing under the feet
      this.late = 0.11; m.vy = Math.min(0, -m.along * v * 0.6); m.ground = false; this.parts(); this.go('air'); return }
    if (g[1] < 0.8) { const d = S.cast(m.x, m.y + STEP + 0.2, m.z, 0, -1, 0, STEP + 0.9); if (S.stop && S.ny > g[1]) { g = [S.nx, S.ny, S.nz] } void d }
    { const q = clamp(v / RUN), l = (0.95 + 1.77 * q ** 0.85) / 2 * m.size; m.trot = v > 0.6 && m.s === 'run' ? (m.trot ?? 0) + v * h : 0; if (m.trot > l) { m.trot -= l; this.say('step', 0.35 + 0.65 * q) } }
    m.along = v > 0.5 ? clamp(-(g[0] * m.vx + g[2] * m.vz) / v / Math.max(0.3, g[1]), -1.6, 1.6) : 0; m.g = g; m.y = f > y0 ? Math.min(f, Math.max(y0, y0 + (2.2 + v * 1.7) * h)) : f; if (f - m.y > 0.6) m.y += 0.12; m.on = hit?.vy !== undefined ? hit : null
    if (g[1] < WALK) { const l = hyp(g[0], g[2]) || 1, p = this.stick ? -(Math.sin(this.dir) * g[0] + Math.cos(this.dir) * g[2]) / l : 0; if (p > 0.3 && this.free <= 0 && m.size < 1.2) return this.grab(g, Math.max(0, -(m.vx * g[0] + m.vz * g[2]) / l)); if (m.s !== 'slide') this.go('slide') } else if (m.s === 'slide') this.go('run')
    if (m.s === 'run' && !m.on && g[1] > 0.9 && !S.stuck) { this.still += h; if (this.still > 0.5 && Math.max(Math.abs(m.x), Math.abs(m.z)) < EDGE - 26) { this.still = 0; this.safe = [m.x, m.y, m.z, m.yaw] } } else this.still = 0
  }
  // of all the walls that are touched, the one the stick pushes into most
  facing() { let b = null, p = -9; if (!this.S.walls.length) return null; const X = Math.sin(this.dir), Z = Math.cos(this.dir); for (const q of this.S.walls) { const k = -(X * q[0] + Z * q[2]); if (k > p) { p = k; b = q } } return b }
  // how high the edge is that lies ahead of a wall (normal a, c), if a body fits on it. null: too high, or no room
  top(a, c, max, y = this.me.y, far = 0) { const m = this.me, S = this.S; for (const q of far ? [far, far + 0.4] : [0.5, 0.72]) { const x = m.x - a * q, z = m.z - c * q, f = S.floor(x, y, z, 0.12, max, max + 0.2); if (f > y + 0.12 && f < y + max && S.ny > 0.6 && S.free(x, f, z, 0.22, 1.5)) { this.edge = [x, f, z]; return f } } return null }
  vault(a, c, T, v) { const m = this.me; m.from = [m.x, m.y, m.z]; m.edge = this.edge; m.rise = T - m.y; m.keep = Math.max(3.4, Math.min(v, 10)); m.wall = [a, 0, c]; m.long = 0.10 + 0.13 * Math.max(0, m.rise); m.yaw = Math.atan2(-a, -c); m.u = 0; m.vy = 0; m.ground = false; this.go('over'); this.say('over') }
  over(h) {
    const m = this.me, S = this.S, [x0, y0, z0] = m.from, [x1, y1, z1] = m.edge; m.u = Math.min(1, m.u + h / m.long); const a = Math.sin(clamp(m.u / 0.72) * PI / 2), b = soft((m.u - 0.3) / 0.7); m.y = y0 + (y1 - y0) * a; m.x = x0 + (x1 - x0) * b; m.z = z0 + (z1 - z0) * b; m.vx = (x1 - x0) / m.long; m.vz = (z1 - z0) / m.long
    if (m.u >= 1 || m.u > 0.6 && this.want.jump > 0) { m.y = Math.max(m.y, y1); m.x = x1; m.z = z1; const v = this.stick > 0 ? m.keep : 1.5; m.vx = Math.sin(m.yaw) * v; m.vz = Math.cos(m.yaw) * v; m.ground = true; m.along = 0; this.go('run'); if (this.ask('jump')) this.jump() } void S
  }
  // ---- out of the sky: head first, the thumb steers; held jump opens the cape, near the ground it opens by itself. lead, slot: beside somebody else who falls
  // whoever flew past the place comes down further on; nobody is turned round and lands with his back to everything
  ahead(x, z) { const s = Math.sin(this.way0), c = Math.cos(this.way0); return x * s + z * c > 0.5 ? [x, z] : [s * 2, c * 2] }
  drop(x, y, z, yaw = 0, lead = null, slot = 0) { const m = this.me; this.put(x, y, z, yaw); m.ground = false; m.vy = lead ? lead.me.vy : -14; m.vx = Math.sin(yaw) * 12; m.vz = Math.cos(yaw) * 12; m.v = 12; m.lift = 0; m.open = 0; this.pal = this.host = this.goal = null; this.lead = lead; this.slot = slot; this.way0 = yaw; this.dropping = true; this.high = 99; this.dived = false; this.go('fall') }
  // the height over what lies below, up to 70 m, looked at every now and then
  height() { const m = this.me; if ((this.look = (this.look ?? 0) - 1) <= 0) { this.look = 6; this.under = Math.max(this.S.floor(m.x, m.y, m.z, 0.3, 0.1, 70), this.wave()) } return Math.min(70, m.y - this.under) }
  // beside and a little ahead of the one who leads, where he sees them: as he falls or glides. He is down: they come down near him by themselves. true: this step is done
  wing(h) {
    const m = this.me, o = this.lead.me; if (!'fall glide'.includes(o.s) || !this.lead.dropping) { const d = hyp(o.x - m.x, o.z - m.z); this.held = this.height() > 14 && d > 12; this.dir = Math.atan2(o.x - m.x, o.z - m.z); this.stick = d > 7 ? 1 : 0; return false }
    // the first of them gives a hand as soon as the capes are open
    const hand = this.slot === 0 && (o.s === 'glide' || this.lead.height() < 68) && this.lead.height() > 4, a = o.yaw + (hand ? 1.57 : (this.slot % 2 ? -1 : 1) * (0.95 - 0.4 * (this.slot >> 1))), r = hand ? 1.55 : 3.4 + 3.2 * (this.slot >> 1), X = o.x + Math.sin(a) * r - m.x, Y = o.y + (hand ? 0 : -0.5 + 0.5 * Math.sin(this.slot * 2 + m.t)) - m.y, Z = o.z + Math.cos(a) * r - m.z, k = near(hand ? 22 : 7, h), c = (v, l) => clamp(v * (hand ? 2.6 : 1.3), -l, l); m.vx += (o.vx + c(X, 9) - m.vx) * k; m.vy += (o.vy + c(Y, 22) - m.vy) * k; m.vz += (o.vz + c(Z, 9) - m.vz) * k; if (m.s !== o.s) this.go(o.s); m.ground = false; m.open = o.open; m.lift = o.lift; m.pitch = o.pitch; m.v = hyp(m.vx, m.vz); m.yaw += wrap(o.yaw - m.yaw) * near(5, h); m.lean += (o.lean - m.lean) * near(5, h); this.height(); this.fly(h); if (hand && hyp(X, Y, Z) < 1.2 && m.s === o.s && (o.s === 'glide' || o.open > 0.45)) { if (!this.holds) this.say('hand'); this.holds = this.lead; this.lead.holds = this; m.hand = -1; o.hand = 1 } else if (this.holds && !hand) { this.holds = this.lead.holds = null } return true
  }
  fall1(h) {
    const m = this.me, k = this.stick, H0 = this.height(), low = H0 < 60, o = this.lead?.me; m.ground = false; m.on = null; if (this.held && m.t > 0.25) { m.v = hyp(m.vx, m.vz); m.lean = 0; this.go('glide'); this.say('glide'); return this.glide(h) }
    const want = low ? -(8 + 0.72 * H0) : -56 + (o ? clamp(o.y - m.y, -20, 20) * 0.9 : 0); m.vy = low && m.vy < want ? Math.min(want, m.vy + 90 * h) : m.vy > want ? Math.max(want, m.vy - 21 * h) : Math.min(want, m.vy + 40 * h); m.open += ((H0 < 42 ? 1 : 0) - m.open) * near(9, h); if (H0 < 42 && !m.flared) { m.flared = true; this.say('glide') } if (H0 > 50) m.flared = false
    const t = 15 - 7 * m.open, g = this.dropping && !this.lead ? this.goal : null, T = g ? Math.max(1.2, (m.y - g[1]) / 44 + 1) : 1, [A, C] = g ? this.ahead((g[0] - m.x) / T, (g[2] - m.z) / T) : [m.vx * 0.6, m.vz * 0.6], f = g ? Math.min(1, 13 / (hyp(A, C) || 1)) : 1, X = (k ? Math.sin(this.dir) * t * k : A * f) - m.vx, Z = (k ? Math.cos(this.dir) * t * k : C * f) - m.vz, q = near(k ? 1.9 : g ? 1.2 : 0.7, h); m.vx += X * q; m.vz += Z * q; const v = hyp(m.vx, m.vz), d = k ? wrap(this.dir - m.yaw) : 0; m.v = v; m.lean += (clamp(d * 1.4, -1, 1) - m.lean) * near(5, h); m.yaw += clamp(d * 3, -2.2, 2.2) * h; this.fly(h)
  }
  // ---- in the air: a jump, a fall, a dive
  air(h) {
    const m = this.me, k = this.stick, dive = m.s === 'dive', v = hyp(m.vx, m.vz); m.ground = false; m.on = null; if (this.dropping && !this.held && this.height() > 22) { m.open = 0; this.go('fall'); return }
    if (this.late > 0 && this.ask('jump')) { m.s = 'run'; return this.jump() }
    if (!dive && !this.dived && this.ask('dodge')) { this.dived = true; const w = clamp(v + 2, 11, 13.5); m.yaw = this.dir; m.vx = Math.sin(m.yaw) * w; m.vz = Math.cos(m.yaw) * w; m.vy = Math.max(-30, Math.min(m.vy, 0) + 2.6); this.go('dive'); this.say('dive'); return }
    if (this.held && m.t > 0.14 && (m.vy < 1.2 || dive) && !this.nearFloor(1.1)) { m.v = v; m.lean = 0; this.go('glide'); this.say('glide'); return this.glide(h) }
    if (k && !dive) { const t = Math.max(RUN, v), X = Math.sin(this.dir) * t * k - m.vx, Z = Math.cos(this.dir) * t * k - m.vz, l = hyp(X, Z), a = 26 * h; if (l > a) { m.vx += X / l * a; m.vz += Z / l * a } else { m.vx += X; m.vz += Z } const w = hyp(m.vx, m.vz); if (w > t) { m.vx *= t / w; m.vz *= t / w } m.yaw += wrap(this.dir - m.yaw) * near(9, h) }
    m.vy = Math.max(-FALL, m.vy - (dive ? 30 : G) * h); if (!dive && this.others && meets(this)) return; comes(this); this.fly(h)
  }
  atop(h) { atop(this, h) }
  nearFloor(d) { const m = this.me; return this.S.floor(m.x, m.y, m.z, 0.2, 0.1, d) > m.y - d || this.wave() - 1.05 > m.y - d }
  // ---- warm wind carries you up, slows you down so that you stay in it, and without a thumb draws you into its middle; at its top you hang
  // ---- the cape: ahead 11 m/s and slowly down. A fall caught becomes speed, speed pulled back becomes height
  glide(h) {
    const m = this.me, w = this.winds().find(([x, z, r, y = -1e9, t = 1e9]) => hyp(m.x - x, m.z - z) < r + (this.windy ? 1.8 : 0.9) && m.y > y - 2 && m.y < y + t + 1), d = this.stick ? wrap(this.dir - m.yaw) : 0, back = this.stick > 0.4 && Math.abs(d) > 2.35 && m.v > 9.4; m.ground = false; m.on = null
    if (!this.held) { this.go('air'); return this.air(h) } if (!this.dived && this.ask('dodge')) { this.go('air'); this.want.dodge = 0.1; return this.air(h) }
    if (m.vy < -4) { const e = (-4 - m.vy) * near(7, h); m.vy += e; m.v = Math.max(m.v, Math.min(19, m.v + e * 0.62)) }
    m.pitch += ((back ? -1 : clamp((m.v - 11) / 7, 0, 1)) - m.pitch) * near(6, h); const level = 9.5 + 2.5 * this.stick + (this.swift ?? 0), drag = m.v > level ? 0.10 * (m.v - level) + 0.35 : -(level - m.v) * 1.5; if (w) m.v += (6.5 * this.stick - m.v) * near(3.4, h); else m.v -= (back ? 9 + drag : drag) * h; if (this.dropping && this.goal && !this.stick) { const top = 4 + 0.35 * Math.max(0, (this.goal[0] - m.x) * Math.sin(this.way0) + (this.goal[2] - m.z) * Math.cos(this.way0)); if (m.v > top) m.v += (top - m.v) * near(5, h) }
    const sink = w ? 9.5 * clamp((w[3] + w[4] - m.y) / 4) : back ? 1.1 * (m.v - 6.5) : this.aimY !== undefined ? clamp((this.aimY - m.y) * 1.4, -7, -0.1) * (hands(this, h) && 1) : (-1.9 - 0.10 * Math.max(0, 9 - m.v)) * (this.others && !this.dropping ? hands(this, h) : 1); m.vy += (sink - m.vy) * near(w ? 4.5 : 5, h); m.lift += ((w ? 1 : 0) - m.lift) * near(5, h); if (w && !this.windy) this.say('wind'); this.windy = !!w
    const rate = 2.5 * 11 / Math.max(9, m.v), t = back ? 0 : clamp(d * 3.2, -rate, rate); m.lean += (t / rate - m.lean) * near(7, h); m.yaw += m.lean * rate * h; m.vx = Math.sin(m.yaw) * m.v; m.vz = Math.cos(m.yaw) * m.v; if (w && this.stick < 0.3) { m.vx += (w[0] - m.x) * 1.8; m.vz += (w[1] - m.z) * 1.8 } this.fly(h); if (m.s === 'glide' && !w) m.v = Math.min(m.v, Math.max(4, hyp(m.vx, m.vz) + 0.5))
  }
  // the body goes through the air and meets something
  fly(h) {
    const m = this.me, S = this.S, n = Math.ceil(hyp(m.vx, m.vy, m.vz) * h / 0.25); for (let i = 0; i < n; i++) { m.x += m.vx * h / n; m.y += m.vy * h / n; m.z += m.vz * h / n; S.push(m, R * m.size, TALL * m.size); if (S.wall || S.flat || S.roof) break } for (const q of S.walls) if (this.struck(q)) return; const { flat: f, roof } = S, w = this.facing(); if (S.stuck) this.lost += h; else this.lost = 0
    if (roof && m.vy > 0) m.vy = 0; const lvl = this.wave() - 1.05; if (m.y < lvl) { m.y = lvl; this.say('splash', clamp(-m.vy / 20)); m.wet = true; m.vy = 0; m.ground = true; this.go('run'); return }
    if (f && m.vy <= 0.5) { const y = S.floor(m.x, m.y, m.z, 0.2, 0.35, 0.35); if (y > -1e8 || f[1] > 0.95) return this.land(y > -1e8 ? y : m.y, f[3]); const l = hyp(f[0], f[2]) || 1; m.x += f[0] / l * 3 * h; m.z += f[2] / l * 3 * h; m.vy = Math.max(m.vy, -3) }
    if (w) { const l = hyp(w[0], w[2]) || 1, a = w[0] / l, c = w[2] / l, into = -(m.vx * a + m.vz * c), v = hyp(m.vx, m.vz) || 1, p = this.stick ? -(Math.sin(this.dir) * a + Math.cos(this.dir) * c) : 0; if (this.free <= 0 && m.size < 1.2 && (p > 0.3 || m.s !== 'air' && into / v > 0.45)) return this.grab(w, Math.max(0, m.vy, into * 0.55)); if (into > 0) { m.vx += a * into; m.vz += c * into } if (w[1] > 0.1 && m.vy < 0) { const q = m.vx * w[0] + m.vy * w[1] + m.vz * w[2]; if (q < 0) { m.vx -= w[0] * q; m.vy -= w[1] * q; m.vz -= w[2] * q } } }
  }
  land(y, on) {
    const m = this.me, own = -m.vy; m.on = null; if (on?.vy !== undefined) { const [a, c] = pace(on, m.x, m.z); m.vx -= a; m.vz -= c; m.vy -= rise(on, m.x, m.z); m.on = on } const f = -m.vy, dive = m.s === 'dive', v = hyp(m.vx, m.vz); m.y = y; m.vy = 0; m.ground = true; this.free = 0; if (m.on) flings(this, m.on, f, own)
    if (dive && this.ask('jump')) { const w = Math.max(11.4, v); m.vx = Math.sin(m.yaw) * w; m.vz = Math.cos(m.yaw) * w; m.vy = 10.4; this.parts(); m.ground = this.dived = false; this.go('air'); this.say('bounce'); return }
    const soft = f > 5 && this.S.things?.soft?.some((q) => q(m.x, m.y, m.z)), q = soft ? 0 : clamp((f - 13) / 18); this.say(soft ? 'soft' : 'land', clamp(f / 24)); if (dive || this.want.dodge > 0 || q > 0.12 && this.stick) { this.want.dodge = 0; return this.roll(this.stick && !dive ? this.dir : m.yaw, v) } this.go('run'); m.hard = q > 0 ? 0.12 + 0.3 * q : 0
  }
  // ---- on a wall: the chest stays an arm's length from what is nearest, so edges, corners and overhangs are one way
  // fresh lacquer: no hand holds there. things.slick = [[x, z, radius, from y, to y]], few and small, seen as wet and shining; only so is there a place that two reach and one does not
  // things.soft = [(x, y, z) => true]: a heap of paper, hay, snow. No fall is hard there; heard as 'soft' instead of 'land'
  slips() { const m = this.me; for (const [x, z, r, a, b] of this.S.things?.slick ?? []) if (m.y + 1.8 > a && m.y < b && hyp(m.x - x, m.z - z) < r) return true; return false }
  grab(w, up) { const m = this.me; if (this.slips()) { this.free = 0.15; return } m.wall = [w[0], w[1], w[2]]; const l = hyp(w[0], w[2]); this.wy = l > 0.05 ? Math.atan2(-w[0], -w[2]) : m.yaw; this.bend = 0; m.vu = clamp(up, 0, 8.4); m.vs = 0; m.spring = 0; m.chain = 0; m.vx = m.vy = m.vz = 0; m.ground = false; m.on = null; m.wet = false; m.hold = 0; this.way = [0, 1, 0]; this.from1 = null; this.go('climb'); this.say('grab', clamp(up / 8)) }
  climb(h) {
    const m = this.me, S = this.S, k = this.stick; let x = m.x, y = m.y + CHEST, z = m.z; if (this.slips()) { this.free = 0.5; m.vx = m.wall[0] * 1.5; m.vz = m.wall[2] * 1.5; m.vy = 0; this.go('air'); return } const d = S.feel(x, y, z, 1.6); if (d >= 1.6) { this.go('air'); m.vy = Math.max(0, m.vu); m.vx = Math.sin(this.wy) * 2; m.vz = Math.cos(this.wy) * 2; return }
    if (k && this.from1?.[3] >= 1.5 && m.wall[1] < -0.4 && S.floor(m.x, m.y, m.z, 0.2, 0.1, 1.3) > -1e8) { this.free = 0.5; m.vx = m.vy = m.vz = 0; this.go('air'); return } S.feel(x, y, z, 1.6) // in a nook under a roof: back onto the feet
    const n = m.wall, f = near(15, h), rx = S.nx, ry = S.ny, rz = S.nz, on = S.hit; let tx = S.fx, ty = S.fy, tz = S.fz
    // the hand that reaches ahead feels the next wall, or the roof, before the chest is there
    { const W = this.way, q = W ? 0.55 : 0, d2 = q ? S.gap(x + W[0] * q, y + W[1] * q, z + W[2] * q, 0.6) : 9, g = clamp((0.5 - d2) / 0.25) * 1.5; if (g > 0 && S.nx * W[0] + S.ny * W[1] + S.nz * W[2] < -0.2) { tx += S.nx * g; ty += S.ny * g; tz += S.nz * g; const l = hyp(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l } } n[0] += (tx - n[0]) * f; n[1] += (ty - n[1]) * f; n[2] += (tz - n[2]) * f; { const l = hyp(...n) || 1; n[0] /= l; n[1] /= l; n[2] /= l }
    // round a corner the thumb may stay where it is: what the wall turns is taken off, until the camera has come round
    if (hyp(n[0], n[2]) > (n[1] < -0.5 ? 0.6 : 0.25)) { const a = Math.atan2(-n[0], -n[2]), t = wrap(a - this.wy); this.wy = a; this.bend = clamp(this.bend + t, -2.6, 2.6) } if (!k) this.bend = 0; else { const b = this.bend, t = this.turned; if (b * t > 0) this.bend = Math.abs(t) > Math.abs(b) ? 0 : b - t }
    const a = wrap(this.dir + this.bend - this.wy), go = k && this.calm(h) ? 1 : 0, cu = go * Math.cos(a), cs = -go * Math.sin(a); m.yaw += wrap(this.wy - m.yaw) * near(18, h)
    if (m.t > 0.06 && this.want.jump > 0 && (m.spring < 0.1 || cu < -0.35)) { this.want.jump = 0; if (!k || cu < -0.35) return this.kick(); m.chain = m.t > 0.2 && m.sprung < 0.56 ? Math.min(3, m.chain + 1) : 0; m.spring = 0.42; { const l = (6.4 + 0.8 * m.chain) * (m.grip ?? 1); m.lu = cu * l; m.ls = cs * l }; m.sprung = 0; this.say('leap', 1 + m.chain * 0.2) } m.sprung = (m.sprung ?? 9) + h
    if (this.ask('dodge')) { m.vx = n[0] * 2; m.vz = n[2] * 2; m.vy = 0; this.free = 0.4; this.go('air'); return }
    if (m.spring > 0) { m.spring -= h; const q = 0.35 + 0.65 * soft(m.spring / 0.22); m.vu = m.lu * q; m.vs = m.ls * q } else { const G = CLIMB * (m.grip ?? 1), t = G * cu * k; m.vu = m.vu > t && m.vu > 0 && cu > 0.2 ? Math.max(t, m.vu - 9 * h) : to(m.vu, t, 34 * h); m.vs = to(m.vs, G * cs * k, 34 * h) }
    // up along the wall; under a roof that is outward
    const out = 1.3 * clamp(-n[1] * 1.4), bx = -Math.sin(this.wy) * out, bz = -Math.cos(this.wy) * out, q = bx * n[0] + n[1] + bz * n[2]; let ux = bx - n[0] * q, uy = 1 - n[1] * q, uz = bz - n[2] * q; { const l = hyp(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l } let sx = -Math.cos(this.wy), sz = Math.sin(this.wy), sy = 0; { const p = sx * n[0] + sz * n[2]; sx -= n[0] * p; sy -= n[1] * p; sz -= n[2] * p; const l = hyp(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l }
    { const X = ux * m.vu + sx * m.vs, Y = uy * m.vu + sy * m.vs, Z = uz * m.vu + sz * m.vs, l = hyp(X, Y, Z); this.way = l > 0.4 ? [X / l, Y / l, Z / l] : null }
    const D = 0.43 + 0.62 * clamp(-n[1] - 0.1), gx = x, gy = y, gz = z, pull = go || !k ? clamp(D - d, -4 * h, 7 * h) : 0; x += (ux * m.vu + sx * m.vs) * h + rx * pull; y += (uy * m.vu + sy * m.vs) * h + ry * pull; z += (uz * m.vu + sz * m.vs) * h + rz * pull; if (on?.vy !== undefined) { const p = { x, y, z, vx: 0, vz: 0, yaw: 0 }; ride1(p, on, h); x = p.x; y = p.y; z = p.z; if (on.wy) this.wy += on.wy * h } this.hung = on?.vy !== undefined ? on : null;
    S.take(x - 1, y - 1, z - 1, x + 1, y + 1.2, z + 1); for (let i = 0; i < 5; i++) { let g = S.gap(x, y, z, 0.31, true) - 0.31, o = false; if (g < -1e-3) { x -= S.nx * g; y -= S.ny * g; z -= S.nz * g; o = true } g = S.gap(x + ux * 0.42, y + uy * 0.42, z + uz * 0.42, 0.24, true) - 0.24; if (g < -1e-3) { x -= S.nx * g; y -= S.ny * g; z -= S.nz * g; o = true } if (!o) break } { const l = hyp(x - gx, y - gy, z - gz); if (l > 0.14) { x = gx + (x - gx) * 0.14 / l; y = gy + (y - gy) * 0.14 / l; z = gz + (z - gz) * 0.14 / l } }
    m.vx = (x - gx) / h; m.vy = (y - gy) / h; m.vz = (z - gz) / h; m.up += m.vu * h; m.side += m.vs * h; m.trot = (m.trot ?? 0) + hyp(m.vu, m.vs) * h; if (m.trot > 0.55) { m.trot = 0; this.say('hand', m.spring > 0 ? 1 : 0.5) } m.x = x; m.y = y - CHEST; m.z = z; m.on = null; const moved = hyp(m.vx, m.vy, m.vz), asked = hyp(m.vu, m.vs); m.hold = asked > 1 && moved < asked * 0.12 ? m.hold + h : 0
    // an edge: over it. A slope to stand on: stand
    if (m.vu > 0.2 || m.hold > 0.15) { const l = hyp(n[0], n[2]) || 1, A = n[0] / l, C = n[2] / l, T = n[1] > -0.55 ? this.top(A, C, 1.75) : null; if (T !== null && T > m.y - 0.2) return this.vault(A, C, T, Math.max(3.6, m.vu)) }
    const F = S.floor(m.x, m.y, m.z, 0.2, 0.3, 0.12); if (F > -1e8 && S.ny > WALK && (n[1] > 0.7 || cu * k < 0.1 && m.vu <= 0.1 || F > m.y + 0.02 && m.vu <= 0)) { m.y = F; const v = Math.min(RUN, hyp(m.vu, m.vs)), b = this.dir; m.vx = Math.sin(b) * v; m.vz = Math.cos(b) * v; m.ground = true; this.free = 0.12; this.go('run'); return } if (n[1] > 0.74) { this.go('air'); return }
    const lvl = this.wave() - 1.05; if (m.y < lvl && m.vu <= 0) { m.y = lvl; m.wet = m.ground = true; this.go('run') }
  }
  // is there a way on? Who has not come 1.8 m far in 1.5 s goes back and forth in a nook: hang still until the thumb points elsewhere
  calm(h) { const m = this.me, q = this.from1; if (!q || hyp(m.x - q[0], m.y - q[1], m.z - q[2]) > 1.8 || Math.abs(wrap(this.dir - q[4])) > 0.5) { this.from1 = [m.x, m.y, m.z, 0, this.dir]; return true } q[3] += h * this.stick; return q[3] < 1.5 }
  kick() { const m = this.me, l = hyp(m.wall[0], m.wall[2]) || 1, a = m.wall[0] / l, c = m.wall[2] / l, t = Math.min(2, m.kicks = this.kicked > 0 ? (m.kicks ?? 0) + 1 : 0); m.vx = a * (7.2 + t); m.vz = c * (7.2 + t); if (this.stick) { const s = Math.sin(this.dir) * -c + Math.cos(this.dir) * a; m.vx += -c * s * 3; m.vz += a * s * 3 } m.vy = 8.8; m.yaw = Math.atan2(m.vx, m.vz); m.on = this.hung; this.parts(); this.free = 0.16; this.dived = false; this.go('air'); this.say('kick') }
  // ---- on the beast (ride.js), and the beast alone while you are in the air
  call() { return call(this) }
  sit() { sat(this) }
  ride(h, I) { ride(this, h, I); if (Math.max(Math.abs(this.me.x), Math.abs(this.me.z)) > EDGE - 3) this.me.v = 0 }
  // ---- somebody else moves you (a cut, a blow): your body only carries it
  busy(h) { const m = this.me; if (m.ground) this.stick = 0; if (m.ground) { const s = m.s, t = m.t; this.walk(h); if (m.s === 'air') { m.s = s; m.t = t; m.ground = false } else if (m.s === 'slide' || m.s === 'run') { m.s = s; m.t = t } } else { m.vy = Math.max(-FALL, m.vy - G * h); const s = m.s, t = m.t; this.free = 0.2; this.fly(h); if (m.ground) { m.s = s; m.t = t } } }
  // ---- lost: a door under you, a door above where you last stood
  lostWay() { const m = this.me; this.lost = 0; this.pal = this.host = null; this.from = [m.x, m.y, m.z]; m.vx = m.vz = 0; m.vy = Math.min(m.vy, -2); if (!(m.x + m.y + m.z < 1e9)) [m.x, m.y, m.z] = this.safe; this.go('door'); this.say('door', 0) }
  door(h) { const m = this.me; m.y += m.vy * h; if (m.t < 0.32) return; const [x, y, z, yaw] = this.safe, up = Math.min(6.5, this.S.cast(x, y + 1.4, z, 0, 1, 0, 9, 0.36) - 0.9); Object.assign(m, { x, y: y + Math.max(0.3, up), z, yaw, vx: 0, vy: 0, vz: 0, ground: false }); this.go('air'); this.say('door', 1) }
}
