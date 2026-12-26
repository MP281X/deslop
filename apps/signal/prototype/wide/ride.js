// Riding: a heavy animal under you. It carries its way with it, so a hard turn is a drift that ends in a push; it leaps by its speed; whoever leaps off is followed by it on the ground and lands back in the saddle. Steps of 1/120 s, no picture (also for node)
const G = 21, PI = Math.PI, hyp = Math.hypot, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), near = (k, h) => 1 - Math.exp(-k * h), to = (v, w, d) => (v < w ? Math.min(w, v + d) : Math.max(w, v - d))
export const GALLOP = 17.5, SPUR = 24
const BODY = [[0, 0.62, 2.3], [1.0, 0.40, 2.0], [-0.7, 0.42, 1.6]]
import { local } from './folded-gates.js'
import { pace, ride1 } from './move.js'
const push = (m, x, z) => { const s = Math.sin(m.yaw), c = Math.cos(m.yaw); m.v += s * x + c * z; m.q += c * x - s * z }, off = (m) => { if (!m.on) return; push(m, ...pace(m.on, m.x, m.z)); m.on = null } // on something that carries, and off it with its speed
// f: speed ahead, q: speed to the side (m.v, m.q); m.drift: seconds left of a drift, m.spur: of a push; m.sink: how deep the legs give way
export function mount(M, v, at) { const m = M.me; M.clear = at ?? [m.x, m.y, m.z]; m.v = m.on && v < 2 ? 0 /* on a wagon it does not run off it */ : Math.max(6, v); m.q = 0; m.drift = m.spur = m.sink = 0; m.lean = 0; m.along = 0; m.u = 0; m.upto = -99; m.pace = m.v; m.hug = m.flee = m.spot = null; M.pal = null; M.go('ride') }
// whatever happens in a step: never inside of something, else back to where there was room
// on a wagon at a tunnel its nose is in the rock before the wagon takes it through: there only the wagon holds it
const mouth = (M) => { const m = M.me; return m.on?.car !== undefined && !!M.S.things.gates?.some((g) => g.train && [g.a, g.b].some((q) => Math.abs(q[0] - m.x) < 5 && Math.abs(q[2] - m.z) < 5 && Math.abs(q[1] - m.y) < 7)) }
// through a door: what of it is still behind the door is on the other side, not in the wall round it
const beyond = (M, x, y, z) => { const G = M.S.things.gates; if (!G) return false; for (const g of G) if (!g.shut && g.h >= 3.4) for (const s of [g.a, g.b]) { if (Math.abs(s[0] - x) > 5 || Math.abs(s[2] - z) > 5) continue; const [u, v, n] = local(s, x, y, z); if (Math.abs(u) < g.w / 2 && v > -1 && v < g.h && n < 0.7 && n > -4.2) return true } return false }
export function ride(M, h, I) { go(M, h, I); const m = M.me, c = M.clear; if (m.s !== 'ride') return; if (!M.tunnel && M.S.gap(m.x, m.y + 1.05, m.z, 0.3) < 0.03 && !beyond(M, m.x, m.y, m.z)) { [m.x, m.y, m.z] = c; m.v *= 0.6; m.q *= 0.3 } else { c[0] = m.x; c[1] = m.y; c[2] = m.z } }
// where it wants to go: where the thumb points, but along a wall instead of into it, and out of a corner by the open side
function heading(M, h) {
  const m = M.me, S = M.S, D = M.dir, w = m.hug, f = m.flee; if (f && (f.t -= h) > 0 && Math.abs(wrap(D - f.d)) < 0.9) return f.to; m.flee = null; if (!w || (w.t -= h) < 0) { m.hug = null; return D }
  const into = -(Math.sin(D) * w.a + Math.cos(D) * w.c), s = Math.sin(D) * w.c - Math.cos(D) * w.a; if (into < 0) return D; if (!w.side || s * w.side < -0.5) { const c = (q) => S.cast(m.x, m.y + 1, m.z, w.c * q, 0, -w.a * q, 7, 0.5); w.side = Math.abs(s) > 0.35 ? Math.sign(s) : c(1) + s * 3 >= c(-1) - s * 3 ? 1 : -1 }
  return Math.atan2(w.c * w.side + w.a * 0.12, -w.a * w.side + w.c * 0.12)
}
// it never runs on the spot: half a second without getting on and it leaps up what stands there, or turns to where there is room; nowhere any room: it lets you down
function stall(M, h) {
  const m = M.me, S = M.S, q = m.spot; if (!q || !M.stick || !m.ground && m.u < 0.9 || hyp(m.x - q[0], m.z - q[1]) > 1.6 || Math.abs(m.y - q[4]) > 1.5) { const n = q && M.stick && hyp(m.x - q[5], m.z - q[6]) < 4 ? q[3] : 0; m.spot = [m.x, m.z, 0, n, m.y, n ? q[5] : m.x, n ? q[6] : m.z]; return false }
  if ((q[2] += h) < 0.5) return false; q[2] = 0; q[3]++; if (q[3] > 5) { m.spot = null; leave(M, 6, true); M.say('gone'); return true }
  const a = -Math.sin(M.dir), c = -Math.cos(M.dir), T = m.ground && q[3] < 3 ? M.top(a, c, 6.5, m.y, 1.5) : null; if (T !== null && T > m.y + 0.4 && S.cast(m.x, m.y + 1.6, m.z, 0, 1, 0, T - m.y + 1.4, 0.5) >= T - m.y + 1.3) { m.vy = Math.sqrt(2 * G * (T - m.y + 0.8)); m.ground = false; m.u = 0; m.upto = T; M.say('jump', 1.4); return true }
  let b = -9, to = M.dir; for (let i = 0; i < 12; i++) { const A = M.dir + i * PI / 6, l = Math.min(8, S.cast(m.x, m.y + 0.9, m.z, Math.sin(A), 0, Math.cos(A), 8, 0.55)) + 2.2 * Math.cos(A - M.dir) - (q[3] > 1 ? 1.5 * Math.cos(A - m.yaw) : 0); if (l > b) { b = l; to = A } } m.flee = { to: wrap(to), t: 0.7 + 0.25 * q[3], d: M.dir }; m.hug = null; return false
}
function go(M, h, I) {
  if (M.me.on) ride1(M.me, M.me.on, h); if (stall(M, h)) return; const m = M.me, S = M.S, k = M.stick, d = k ? wrap(heading(M, h) - m.yaw) : 0, fast = clamp(m.v / GALLOP); m.q ??= 0; m.drift = Math.max(0, (m.drift ?? 0) - h); m.spur = Math.max(0, (m.spur ?? 0) - h); m.sink = (m.sink ?? 0) + (0 - (m.sink ?? 0)) * near(9, h)
  // aside: with a turn in the thumb it throws its haunches round, straight on it springs forward
  if (m.ground && M.ask('dodge')) { if (Math.abs(d) > 0.4 && m.v > 6) begin(M, d); else { m.v = Math.min(SPUR, m.v + 7); m.spur = 0.45; M.say('spur') } }
  if (m.ground && !m.drift && m.v > 10 && k > 0.6 && Math.abs(d) > 1.9) begin(M, d)
  const D = m.drift > 0, turn = !k ? 0 : m.ground ? (D ? clamp(d * 7, -5.6, 5.6) : clamp(d * 8, -1, 1) * (6.2 - 3.9 * fast)) : clamp(d * 5, -1.7, 1.7); m.turn = (m.turn ?? 0) + (turn - (m.turn ?? 0)) * near(D ? 16 : 11, h)
  // the body turns, its way stays: part of the speed now points sideways, and the hooves take it back
  { const a = m.turn * h, c = Math.cos(a), s = Math.sin(a), f = m.v * c + m.q * s, q = m.q * c - m.v * s; m.yaw += a; m.v = f; m.q = q }
  if (m.ground) {
    const q0 = m.q, way = hyp(m.v, m.q); if (D) { const w = Math.max(0, way - (Math.abs(Math.atan2(m.q, m.v)) > 1.7 ? 8 : 2.5) * h), a = Math.atan2(m.q, m.v) * Math.exp(-2.6 * h); m.v = Math.cos(a) * w; m.q = Math.sin(a) * w } else m.q *= Math.exp(-7.5 * h); if (!D && k) m.v = Math.max(m.v, Math.sqrt(Math.max(0, way * way - m.q * m.q)) - Math.abs(q0 - m.q) * 0.12); m.slide = (m.slide ?? 0) + (Math.abs(m.q) - (m.slide ?? 0)) * near(12, h)
    m.aside = !D && Math.abs(d) > 0.8 ? (m.aside ?? 0) + h : 0; /* the thumb stays aside: it does not run circles round that place, it slows and comes round */ const top = GALLOP * k * (1 - 0.6 * clamp((m.aside - 0.25) * 3) * clamp((Math.abs(d) - 0.6) * 1.6)) * (1 - 0.32 * clamp(m.along) + 0.28 * clamp(-m.along)), a = D ? 0 : m.v > top ? (m.spur > 0 ? 0 : m.v > GALLOP && k ? 4 : k ? 12 : 17) : m.v < 9 ? 24 : 10 - 4 * fast; m.v = to(m.v, top, a * h)
    if (m.was && !D) { m.v = clamp(hyp(m.v, m.q) + 3 + 5 * m.slew, 0, SPUR); m.q *= 0.3; m.spur = 0.35 + 0.3 * m.slew; M.say('spur') } m.was = D
  } else m.v = to(m.v, Math.max(m.v, 8 * k), (m.upto > m.y - 0.3 ? 30 : 6) * h)
  m.lean += (clamp(-(m.turn * (0.35 + 0.65 * fast)) * 0.13 + clamp(m.q, -8, 8) * 0.012, -0.42, 0.42) - m.lean) * near(8, h)
  const sy = Math.sin(m.yaw), cy = Math.cos(m.yaw); m.vx = sy * m.v + cy * m.q; m.vz = cy * m.v - sy * m.q; const v = hyp(m.vx, m.vz), y0 = m.y, x0 = m.x, z0 = m.z
  m.x += m.vx * h; m.z += m.vz * h; if (!m.ground) { m.vy = Math.max(-36, m.vy - G * h); m.y += m.vy * h } const W = []; M.jam = 0
  M.tunnel = mouth(M); if (!M.tunnel) for (const [q, r, tall] of BODY) { const X = sy * q, Z = cy * q, o = q ? { x: m.x + X, y: m.y, z: m.z + Z } : m; if (beyond(M, o.x, o.y, o.z)) continue; S.push(o, r, tall, 0.85); if (q) { m.x = o.x - X; m.z = o.z - Z } if (S.stuck) M.jam++; W.push(...S.walls) } M.lost = M.jam > 1 ? M.lost + h : 0
  // along a wall it turns with the wall; over what is low it leaps by itself
  for (const w of W) { const l = hyp(w[0], w[2]) || 1, a = w[0] / l, c = w[2] / l, i = -(Math.sin(m.yaw) * a + Math.cos(m.yaw) * c), side = m.q * (Math.cos(m.yaw) * a - Math.sin(m.yaw) * c); if (side < 0) m.q *= Math.exp(-20 * h); if (i > 0.15) m.hug = { a, c, side: m.hug?.side ? ((m.hug.c * c + m.hug.a * a) * m.hug.side >= -0.2 * m.hug.side ? m.hug.side : (m.hug.c * -a + m.hug.a * c) >= 0 ? 1 : -1) : 0, t: 0.3 }; if (i <= 0.02) continue
    if (i > 0.6 && m.ground && m.v > 5 && k) { const T = M.top(a, c, 2.9, m.y, 1.5); if (T !== null) { m.vy = Math.sqrt(2 * G * (T - m.y + 0.45)); m.ground = false; m.u = 0; M.say('jump', 1.2); return } } const s = Math.cos(m.yaw) * a - Math.sin(m.yaw) * c; const e = m.flee ? wrap(m.flee.to - m.yaw) : m.hug?.side ? wrap(Math.atan2(c * m.hug.side + a * 0.12, -a * m.hug.side + c * 0.12) - m.yaw) : s; m.yaw += (e >= 0 ? 1 : -1) * Math.min(1, i * 1.6) * 7.5 * h; m.v = Math.max(3 * k * (1 - i), m.v - m.v * (i > 0.8 ? 9 : 1.6) * i * i * h) }
  if (v > 2 && hyp(m.x - x0, m.z - z0) < v * h * 0.5) { const e = Math.exp(-16 * h); m.v *= e; m.q *= e; if (m.drift) m.drift = Math.max(0, m.drift - h) }
  const lvl = M.wave(), f = S.floor(m.x, m.y, m.z, 0.34, 0.85, m.ground ? 0.5 + v * h * 1.7 : 0.05), on = S.hit?.vy !== undefined && f > -1e8 ? S.hit : null, F = Math.max(f, lvl > -50 ? lvl + 0.02 : -1e9), g = f >= F ? [S.nx, S.ny, S.nz] : [0, 1, 0]; m.wet = F > f
  if (m.ground) {
    if (M.ask('jump')) { off(m); m.vy = 9.6 + 2.6 * fast + clamp(m.along) * v * 0.35; m.ground = false; m.u = 0; if (m.drift) { m.v = Math.min(SPUR, hyp(m.v, m.q) + 2); m.q *= 0.2; m.drift = 0; m.was = false } M.say('jump', 1.6); return }
    if (F < m.y - 0.5 - v * h * 1.7) { off(m); m.ground = false; m.vy = Math.max(-6, m.along * v * 0.7); m.u = 0; return }
    m.along += (clamp(-(g[0] * m.vx + g[2] * m.vz) / Math.max(1, v) / Math.max(0.35, g[1]), -1.4, 1.4) - m.along) * near(12, h); m.y += (F - m.y) * near(30, h); if (g[1] < 0.55 && m.along > 0.5) m.v = Math.max(0, m.v - 40 * h)
  } else {
    m.u += h; if (M.ask('jump') || M.held && m.u > 0.34) return leave(M, M.held ? 9.5 : 9); if (m.y <= F && m.vy <= 0) { const f0 = clamp(-m.vy / 24); m.y = F; m.ground = true; if (on) { const [a, c] = pace(on, m.x, m.z); push(m, -a, -c) } m.upto = -99; m.sink = Math.min(1, f0 * 1.5); m.along = 0; M.say('land', f0); m.vy = 0 }
  }
  m.on = m.ground ? on : null; if (m.ground) { m.trot = (m.trot ?? 0) + v * h; if (m.trot > 2.2) { m.trot = 0; M.say('hoof', clamp(0.3 + 0.7 * fast)) } }
  m.pace = (m.pace ?? v) + (hyp(m.x - x0, m.z - z0) / h - (m.pace ?? v)) * near(10, h); void y0; void I
}
function begin(M, d) { const m = M.me; m.drift = clamp(0.25 + Math.abs(d) * 0.22, 0.3, 0.85); m.slew = m.drift; m.was = true; M.say('drift') }
// off with a leap: the beast runs on beneath. alone: it goes
export function leave(M, up, alone = false) { const m = M.me; M.pal = alone ? null : { x: m.x, y: m.y, z: m.z, vy: Math.min(m.vy, 0) - 2, yaw: m.yaw, v: hyp(m.vx, m.vz), t: 0, ground: false, lean: 0, along: 0 }; m.y += 1; m.vy = up; m.v = 0; m.q = 0; m.drift = 0; m.ground = false; M.dived = false; M.go('air'); M.say('off') }
// called, or sent away: from the ground, a wall or the air you are in the saddle at once
export function call(M) {
  const m = M.me; if (m.busy || m.s === 'door' || m.s === 'over' || m.s === 'fall' || (m.size ?? 1) > 1.2) return false; if (m.s === 'ride') { leave(M, 6, true); M.say('gone'); return true }
  if (M.pal && m.ground) { M.pal = null; M.say('gone'); return true } const v = hyp(m.vx, m.vz); if (m.s === 'climb') { m.yaw = M.wy + PI; m.ground = false } if (m.s === 'sit') M.host = null; mount(M, v); M.say('mount', 0); return true
}
// behind somebody who rides
export function sit(M, host) { M.host = host; M.pal = null; M.go('sit'); M.say('mount', 0.3) }
export function sat(M) { const m = M.me, o = M.host?.me; if (!o || o.s !== 'ride' || M.ask('jump')) { M.host = null; m.vy = 9; m.ground = false; M.go('air'); return } Object.assign(m, { x: o.x - Math.sin(o.yaw) * 0.6, y: o.y, z: o.z - Math.cos(o.yaw) * 0.6, yaw: o.yaw, vx: o.vx, vz: o.vz, vy: o.vy, ground: o.ground, lean: o.lean, along: o.along, wet: false }) }
// the beast without a rider: it keeps right beneath you, leaps up what you fly over, and picks you up when you come down or run on
export function pal(M, h) {
  const p = M.pal, m = M.me, S = M.S, gone = () => { M.pal = null; M.gone = [p.x, p.y, p.z]; M.say('gone') }, foot = m.ground && m.t > 0.05; p.t += h; const T = 0.12, X = m.x + m.vx * T - p.x, Z = m.z + m.vz * T - p.z, d = hyp(X, Z), way = hyp(m.vx, m.vz)
  if (foot && (!M.stick || d > 9) || m.s === 'climb' || m.s === 'over' || m.s === 'door' || m.busy || p.t > 25 || d > 30 || p.y > m.y + 9) { p.end = (p.end ?? 0) + h; if (p.end > 0.5 || p.t > 25) return gone() } else p.end = 0
  const w = d > 0.6 ? Math.atan2(X, Z) : Math.atan2(m.vx, m.vz), turn = way + d > 1 ? clamp(wrap(w - p.yaw) * 8, -5, 5) : 0; p.yaw += turn * h; p.turn = turn; p.lean += (clamp(-turn * 0.08, -0.3, 0.3) - p.lean) * near(8, h); p.v = to(p.v, clamp(way + d * 3, 0, 32), 60 * h)
  const pull = Math.abs(m.y - p.y) < 9 && d < 6 ? near(7, h) : 0, x0 = p.x, z0 = p.z; p.x += Math.sin(p.yaw) * p.v * h * (1 - pull) + X * pull; p.z += Math.cos(p.yaw) * p.v * h * (1 - pull) + Z * pull; const wx = p.x, wz = p.z; S.push(p, 0.5, 2.0, 1.1); const back = hyp(p.x - wx, p.z - wz)
  // something stands in its way: over it, as high as you are
  if (p.ground && back > p.v * h * 0.5 && p.v > 4 && m.y > p.y + 0.8) { p.vy = Math.sqrt(2 * G * 1.3 * clamp(m.y - p.y, 2, 11)); p.ground = false; p.y += 0.05 } if (!p.ground && back > 0.001 && p.vy > 0) { p.x = x0 + (p.x - x0) * 0.5; p.z = z0 + (p.z - z0) * 0.5 }
  const l0 = M.water(p.x, p.z), lvl = p.y < l0 - 2 ? -99 : l0, F = p.vy > 0 ? -1e9 : Math.max(S.floor(p.x, p.y, p.z, 0.3, 1.1, p.ground ? 1.2 : 0.05), lvl > -50 ? lvl + 0.02 : -1e9); p.wet = lvl > -50 && F <= lvl + 0.03 && p.ground; if (F > -1e8 && (p.ground || p.y <= F + 0.05)) { p.along += (clamp((F - p.y) / Math.max(0.02, p.v * h), -1, 1) * 0.6 - p.along) * near(6, h); p.y += p.ground ? (F - p.y) * near(26, h) : F - p.y; p.ground = true; p.vy = 0 } else { p.ground = false; p.vy = Math.max(-36, p.vy - G * 1.3 * h); p.y += p.vy * h; if (p.y < -40) return gone() }
  if (p.t < 0.45 || M.dived || !(foot ? M.stick : m.vy < -0.5)) return; const D = hyp(m.x - p.x, m.z - p.z); if (D < 2.3 && m.y < p.y + 1.6 && m.y > p.y - 1.6) { const at = [m.x, m.y, m.z], f = clamp(-m.vy / 22), v = Math.max(p.v, way), yaw = way > 3 ? Math.atan2(m.vx, m.vz) : p.yaw; if (S.gap(p.x, p.y + 1.05, p.z, 0.3) < 0.29) [p.x, p.y, p.z] = at /* it was still in a wall: it comes to where you are */; Object.assign(m, { x: p.x, y: p.y, z: p.z, yaw, vy: p.ground ? 0 : p.vy, ground: p.ground, wet: false }); mount(M, Math.min(SPUR, v + 3), at); m.sink = Math.min(1, 0.4 + f); m.spur = 0.3; M.say('mount', f) }
}
