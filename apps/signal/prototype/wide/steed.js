// The beast as you see it, for anybody who rides (../wide/ride.js has the rules): it comes out of a puff of ink, carries one or two, runs on alone while you are in the air, and goes in a puff
import { V3 } from './scene.js'
import { Beast } from './foes/beast.js'
import { clamp, hyp } from './land.js'
const PI = Math.PI, near = (k, dt) => 1 - Math.exp(-k * dt), lerp = (a, b, k) => a + (b - a) * k
export class Steed {
  constructor(play) { this.play = play; this.b = new Beast(play.F); this.on = false; this.lean = this.back = 0 }
  // once a picture. M: who rides (move.js), a: where to draw them, dt
  draw(M, a, dt) {
    const m = M.me, b = this.b, p = M.pal, ride = m.s === 'ride', P = this.play; if (!ride && !p) { if (this.on) { this.on = false; const g = M.gone ?? [b.x, b.y, b.z]; P.puff(30, g[0], g[1] + 1, g[2]); b.show(0); M.gone = null } return }
    const o = ride ? m : p; if (!this.on) { this.on = true; b.cold = true; b.on = 0.2; P.puff(26, a.x, a.y + 0.6, a.z); this.at = null } b.show(Math.min(1, Math.max(b.on, 0.2) + dt * 3.4))
    // rules go in steps of 1/120 s, pictures do not: alone it follows smoothly, under you it is exactly where you are
    const t = this.at ??= { x: o.x, y: o.y, z: o.z, yaw: o.yaw }; if (ride) { this.off = Math.max(0, (this.off ?? 0) - dt * 5); const k = this.off; t.x = lerp(a.x, t.x + m.vx * dt, k); t.y = lerp(a.y, t.y, k); t.z = lerp(a.z, t.z + m.vz * dt, k) } else { const k = near(26, dt), vx = Math.sin(p.yaw) * p.v, vz = Math.cos(p.yaw) * p.v; t.x += vx * dt; t.z += vz * dt; t.x += (p.x - t.x) * k; t.y += (p.y - t.y) * k; t.z += (p.z - t.z) * k; this.off = 1 } t.yaw += Math.atan2(Math.sin(o.yaw - t.yaw), Math.cos(o.yaw - t.yaw)) * near(ride ? 40 : 18, dt)
    const D = (o.drift ?? 0) > 0, sink = o.sink ?? 0; this.lean += ((o.lean ?? 0) - this.lean) * near(14, dt); Object.assign(b, { x: t.x, y: t.y - 0.24 * sink, z: t.z, yaw: t.yaw, v: ride ? (m.ground ? Math.min(hyp(m.v, m.q), m.pace ?? 99) : m.v) * (D ? 0.35 : 1) : p.v })
    if (dt > 0) b.step(dt, { along: o.ground ? o.along : 0, air: !o.ground, vy: o.vy, lean: this.lean, turn: o.turn ?? 0, drift: D, side: o.q ?? 0, spur: clamp((o.spur ?? 0) / 0.4), sink, wet: !!o.wet, alone: !ride })
    const v = hyp(o.vx ?? 0, o.vz ?? 0) || o.v; if (o.wet && v > 5 && Math.random() < dt * 34) P.puff(1, t.x, t.y + 0.2, t.z, 1); if (D && o.ground && Math.random() < dt * 60) { const s = Math.sin(t.yaw), c = Math.cos(t.yaw); P.puff(1, t.x - s * 0.9 + (Math.random() - 0.5), t.y + 0.1, t.z - c * 0.9 + (Math.random() - 0.5), o.wet ? 1 : 0) }
  }
  // the hips of whoever sits there: 0 in front, 1 behind
  seat(i) { return V3().setFromMatrixPosition(this.b.seat(i)) }
  // F: a body of ../look/, m: its Move.me; set: play.pose. Weight goes against the turn, up in a leap, deep after it, flat in a push
  // was: where that body stood in the picture before (it swings up into the saddle from there, it does not appear in it)
  rider(F, m, i, set, yaw, dt, was) {
    const b = this.b, q = this.seat(i), v = clamp(m.v / 17 || hyp(m.vx, m.vz) / 17), g = Math.sin(b.ph * 2 * PI + 0.6) * Math.min(1, v * 2), air = !m.ground, up = air ? clamp(m.vy / 9, -1, 1) : 0, L = this.lean, D = (m.drift ?? 0) > 0, sp = clamp((m.spur ?? 0) / 0.4), k = m.sink ?? 0; const X = q.x, Y = q.y - 0.74 + 0.10 * Math.max(0, up) - 0.10 * k, Z = q.z; if (was) { if (!was.in) { was.in = true; was.t = 0; was.d = hyp(was.x - X, was.y - Y, was.z - Z) < 5 ? [was.x - X, was.y - Y, was.z - Z] : [0, 0, 0] } was.t += dt; const e = Math.max(0, 1 - was.t / 0.16) ** 2, h = 0.45 * Math.sin(PI * clamp(was.t / 0.16)) * clamp(hyp(...was.d)); F.place(X + was.d[0] * e, Y + was.d[1] * e + h, Z + was.d[2] * e, yaw) } else F.place(X, Y, Z, yaw)
    set({ hy: 0.74, hP: 0.30 + 0.22 * v + 0.06 * g + 0.22 * sp - 0.22 * Math.min(0, up) - 0.25 * Math.max(0, up) + 0.25 * k, hR: -L * 1.1, cP: 0.12 - 0.05 * g + 0.15 * k, nP: -0.42 - 0.15 * sp, ...(i ? { Lx: 0.20, Ly: -0.02, Lz: 0.44, Rx: -0.20, Ry: -0.02, Rz: 0.44 } : { Lx: 0.15 + (D && L < 0 ? 0.42 : 0), Ly: -0.10 + (D && L < 0 ? 0.35 : 0), Lz: 0.42 - (D && L < 0 ? 0.40 : 0), Rx: -0.17 - (D && L > 0 ? 0.42 : 0), Ry: -0.10 + (D && L > 0 ? 0.35 : 0), Rz: 0.40 - (D && L > 0 ? 0.40 : 0) }), sx: -0.55, sy: -0.25, sz: -1, lx: 0.40, ly: 0.32, lz: -0.02, lp: 0.15, rx: -0.40, ry: 0.32, rz: -0.02, rp: 0.15 }, dt, 14)
  }
}
