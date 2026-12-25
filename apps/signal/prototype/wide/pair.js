// Two together can do what one cannot, and nobody needs a button for it. Rules only, for every Move that knows the others (M.others = () => [Move, ...])
// thrown: run at a friend who stands there and jump: their hands take your foot and up you go, three times as high
// atop: come down on a friend's shoulders with the thumb at rest and you stand there; they walk, you look out; a jump from there is a jump from their height
// a plank on an axle: jump on one end and the friend on the other flies
// hand in hand: two who glide side by side find each other's hand and sink half as fast
import { rise } from './move.js'
const hyp = Math.hypot, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), near = (k, h) => 1 - Math.exp(-k * h), clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v))
// tall: how big they are drawn (1 = most of them); one stands on shoulders, not on air
export const HIGH = 1.42, THROW = 15.6, high = (q) => HIGH * (q.tall ?? 1)
const others = (M) => (M.others?.() ?? []).filter((o) => o !== M && (o.me.size ?? 1) < 1.2 && o.me.hp !== 0)
export const thrown = (M) => { const m = M.me; if (m.wet || M.stick < 0.5 || hyp(m.vx, m.vz) < 3.5) return null; for (const o of others(M)) { const q = o.me, X = q.x - m.x, Z = q.z - m.z, d = hyp(X, Z); if (q.s !== 'run' || !q.ground || q.wet || q.busy || o.bears || hyp(q.vx, q.vz) > 0.8 || Math.abs(q.y - m.y) > 0.8 || d > 2.1 || d < 0.2 || Math.abs(wrap(Math.atan2(X, Z) - M.dir)) > 0.5) continue; q.yaw = Math.atan2(-X, -Z); q.duo = { k: 'swing2', t: 0, o: m }; m.duo = { k: 'swung', t: 0, o: q }; o.say('lifts'); M.say('thrown'); if (o.away) M.tell?.('throws', o, { yaw: q.yaw }); return o } return null }
export const meets = (M) => { const m = M.me; if (m.vy > -1 || M.stick > 0.3 || M.held || m.busy || m.mate) return false; for (const o of others(M)) { const q = o.me; if (q.s !== 'run' || !q.ground || q.wet || q.busy || o.bears || o === M.bears || o.bearer === M || hyp(q.x - m.x, q.z - m.z) > 0.75 || m.y > q.y + high(q) + 0.25 || m.y < q.y + high(q) - 0.5) continue; M.bearer = o; o.bears = M; m.vx = m.vz = m.vy = 0; m.ground = true; M.go('atop'); M.say('land', 0.3); return true } return false }
const off = (M) => { if (M.bearer) M.bearer.bears = null; M.bearer = null }
export function atop(M, h) { const m = M.me, o = M.bearer, q = o?.me; if (!q || q.s !== 'run' || q.wet || q.busy || o.bears !== M) { off(M); m.ground = false; return M.go('air') }
  if (M.ask('jump')) { off(M); m.vx = q.vx; m.vz = q.vz; m.vy = 8.8; m.ground = false; M.go('air'); M.say('jump'); return } if (M.stick > 0.5 && m.t > 0.35) { off(M); m.vx = q.vx + Math.sin(M.dir) * 4; m.vz = q.vz + Math.cos(M.dir) * 4; m.vy = 3; m.ground = false; return M.go('air') }
  const k = near(30, h); m.x += (q.x - m.x) * k + q.vx * h; m.z += (q.z - m.z) * k + q.vz * h; m.y += (q.y + high(q) - m.y) * k; if (hyp(q.vx, q.vz) > 0.5) m.yaw += wrap(q.yaw - m.yaw) * near(6, h); if (M.S.gap(m.x, m.y + 0.9, m.z, 0.5) < 0.26) { off(M); m.vy = 0; m.ground = false; M.go('air') } }
// who left the shoulders another way (hit, a door, the beast)
export const lets = (M) => { if (M.bearer && M.me.s !== 'atop') off(M) }
export function hands(M, h) { const m = M.me; let best = null, D = 5.5; for (const o of others(M)) { const q = o.me; if (q.s !== 'glide' || Math.abs(q.y - m.y) > 3 || Math.abs(wrap(q.yaw - m.yaw)) > 0.6) continue; const d = hyp(q.x - m.x, q.z - m.z, (q.y - m.y) * 0.7); if (d < D) { D = d; best = o } } const q = best?.me, was = M.holds; if (q && D < 2.6) M.holds = best; else if (!q || D > 3.4) M.holds = null; if (!q) { m.hand = null; return 1 }
  // they come together by themselves, side by side, as long as nobody steers away
  const c = Math.cos(m.yaw), s = Math.sin(m.yaw), X = q.x - m.x, Z = q.z - m.z, side = X * c - Z * s, ahead = X * s + Z * c, pull = clamp((5.5 - D) / 2), k = near(2.2 * pull, h) * 0.5, w = Math.sign(side || 1) * 1.55; m.x += (c * (side - w) + s * ahead) * k; m.z += (-s * (side - w) + c * ahead) * k; m.y += (q.y - m.y) * k; if (M.holds) { m.yaw += wrap(q.yaw - m.yaw) * near(1.6, h); if (!was) M.say('hand') } m.hand = M.holds ? Math.sign(side || 1) : null; return M.holds ? 0.5 : 1 }
// a plank on an axle: who comes down on one end sends up whoever stands on the other, the higher the drop the higher. Left alone it dies down; a jump of one's own at the end keeps it going. b.kick tells the plank how fast it was knocked round (its owner turns it)
// what lies on the plank (a bed, a crate) counts as the plank
const plank = (M, b) => (b?.cx === undefined || b.wx === undefined ? null : b.h[1] < 0.12 && b.h[0] > 2 ? b : (M.S.things.moving ?? []).find(({ box: p }) => p.h[1] < 0.12 && p.h[0] > 2 && p.wx !== undefined && p.cx === b.cx && p.cz === b.cz)?.box ?? null)
const onto = (b, m) => [b.m[0] * m.x + b.m[4] * m.y + b.m[8] * m.z + b.m[12], b.m[1] * m.x + b.m[5] * m.y + b.m[9] * m.z + b.m[13], b.m[2] * m.x + b.m[6] * m.y + b.m[10] * m.z + b.m[14]]
const blow = (u, f) => -Math.sign(u) * Math.min(5, f * 0.35), soar = (u, w, f, hops) => clamp((6.2 + 0.5 * f) * clamp(Math.sqrt(Math.abs(w / u)), 0.8, 1.2) * 0.93 ** hops, 4, 19)
// does o stand on plank b, across from somebody who comes down at u? Then how fast it throws them, else 0
const across = (o, b, u, f, hops) => { const q = o.me; if (!q.on || plank(o, q.on) !== b || q.s !== 'run' || !q.ground || q.busy) return 0; const w = onto(b, q)[0]; return w * u > 0 || Math.abs(w) < b.h[0] * 0.3 ? 0 : soar(u, w, f, hops) }
const up = (o, vy, hops) => { const q = o.me; q.vy = vy; o.hops = hops + 1; q.on = null; q.ground = false; q.duo = { k: 'swung', t: 0, hand: null }; o.late = 0; o.go('air'); o.say('thrown') }
// Two machines: whoever comes down decides, and says so a moment before: when, where on the plank, how hard. Everybody strikes their own plank at that moment, and who stands across flies off by their own rules. Nobody waits for the way there and back
// It is named early, so that even a word that got lost on the way still comes in time, and named again when the thumb changed it
const SAY = 0.45
export function comes(M) { const m = M.me, w = M.sworn; if (m.vy > -0.5 || !M.tell || !(M.others?.() ?? []).some((o) => o.away) || w && (w.next -= 1) > 0) return; const n = lands(M); if (w) w.next = 6; if (!n) return
  if (w && w.b === n.b && Math.abs(w.t - n.t) < 0.02 && Math.abs(w.u - n.u) < 0.5) return; M.sworn = n; M.tell('strikes', n.b, { in: n.t, p: n.p, f: n.f, hops: n.hops }) }
function lands(M) { const m = M.me, X = m.x + m.vx * SAY, Z = m.z + m.vz * SAY; for (const { box: b } of M.S.things.moving ?? []) { if (b.h[1] >= 0.12 || b.h[0] <= 2 || b.wx === undefined || X < b.x0 - 5 || X > b.x1 + 5 || Z < b.z0 - 5 || Z > b.z1 + 5 || m.y < b.lo - 1 || m.y > b.hi + 14) continue
    const g = m.s === 'dive' ? 30 : 23; for (let t = 0; t < SAY; t += 1 / 120) { const up = rise(b, m.x + m.vx * t, m.z + m.vz * t), f = up - m.vy + g * t, vy = m.vy - g * t, p = onto(b, { x: m.x + m.vx * t, y: m.y + (m.vy + vy) / 2 * t, z: m.z + m.vz * t }); if (p[1] - up * t > b.h[1]) continue; if (f < 5 || vy > -3 || Math.abs(p[0]) > b.h[0] || Math.abs(p[2]) > b.h[2] || Math.abs(p[0]) < b.h[0] * 0.3) break; return { b, t: Math.max(0, t - 1 / 120), u: p[0], p: [p[0], b.h[1], p[2]], f, hops: M.hops ?? 0, next: 6 } } } return null }
// they went another way after all
export const sworn = (M, h) => { const w = M.sworn; if (w && (w.t -= h) < -0.12) { M.tell('strikes', w.b, { in: w.t, p: w.p, f: -w.f, hops: 0 }); M.sworn = null } }
// own: how fast they fell themselves; a plank that comes up under somebody's feet is no landing
export function flings(M, on, f, own = f) { const w = M.sworn; M.sworn = null; M.last = w?.t; if ((f < 5 || own < 3) && !w) return; const b = plank(M, on); if (!b) return; const u = w?.b === b ? w.u : onto(b, M.me)[0]; if (Math.abs(u) < b.h[0] * 0.3) return; if (w?.b === b) f = w.f; const hops = M.hops ?? 0; let n = 0, far = false
  for (const o of others(M)) { if (o.away) far = true; const vy = across(o, b, u, f, hops); if (!vy) continue; n++; if (o.away) o.flung(vy); else up(o, vy, hops) } b.kick = blow(u, f); if (far && w?.b !== b) M.tell?.('strikes', b, { in: 0, p: [u, b.h[1], onto(b, M.me)[2]], f, hops }); if (n) M.say('lifts') }
// heard from somebody else: d.t until it happens, below 0 if it was a moment ago (far.js Twin plays that again)
export function struck(M, h) { const L = M.due; for (let i = 0; i < L.length; i++) { const d = L[i]; if ((d.t -= h) > 0) continue; L.splice(i--, 1); const u = d.p[0]; if (d.f > 0) { const vy = across(M, d.b, u, d.f, d.hops); if (vy) up(M, vy, d.hops) } if (d.b.twin) d.b.twin.blow(-d.t, blow(u, Math.abs(d.f)) * Math.sign(d.f), u); else d.b.kick = blow(u, Math.abs(d.f)) * Math.sign(d.f) } if (!L.length) M.due = null }
// what two are doing, for whoever draws them, once a picture: m.duo = { k, t, hand: [x, y, z] in the world or null, side }. swing2 throws (0.95 s), swung flies (0.85 s, or until they glide or grab something), glide2 holds a hand, atop stands on shoulders, bears carries somebody (only a word more for standing and running)
export function duo(all, dt) {
  for (const M of all) { const m = M.me, d = m.duo; m.bears = !!M.bears; if (d && !d.hold) d.t += dt
    if (M.holds) { const q = M.holds.me; if (d?.k !== 'glide2') m.duo = { k: 'glide2', t: 0 }; m.duo.o = q; m.duo.side = m.hand; m.duo.hand = [(m.x + q.x) / 2, (m.y + q.y) / 2 + 0.9, (m.z + q.z) / 2]; continue }
    if (m.s === 'atop') { if (d?.k !== 'atop') m.duo = { k: 'atop', t: 0, hand: null }; m.duo.v = Math.hypot(M.bearer?.me.vx ?? 0, M.bearer?.me.vz ?? 0); continue } if (!d) continue
    // the hands go with the foot until it is out of reach
    if (d.hold) { if (m.s !== 'run' || hyp(m.vx, m.vz) > 1) m.duo = null } else if (d.k === 'swing2') { const q = d.o, r = 0.55 / (hyp(q.x - m.x, q.z - m.z) || 1), k = Math.min(1, r); d.hand = [m.x + (q.x - m.x) * k, Math.min(m.y + 1.95, q.y + 0.05), m.z + (q.z - m.z) * k]; if (d.t > 0.95 || m.s !== 'run' || hyp(m.vx, m.vz) > 1) m.duo = null } else if (d.k === 'swung') { const q = d.o; d.hand = q && m.y < q.y + 1.9 ? [q.x, q.y + 1.2, q.z] : null; if (m.s !== 'air' || d.t > 0.85) m.duo = null } else m.duo = null }
}
