// The cape: eight cast plates that hang from the shoulders like the pages of a book, each with nine hinges one under the other.
// A page only swings out and in, never past its neighbour, so the cape cannot go through itself. What is under it (coat, boots, hood) holds each page out,
// what is over it (fists, weapon) holds it in: both are worked out as angles, last thing before drawing, so there is no wrong side to end up on.
import { skirt } from './rig.js'
export const PL = 8, C = PL * 2 + 1, RW = 12, HALF = 0.013
const lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
// The cape and the coat are one bell. Angles from the front to his left, in degrees: from beside the mask round the back to the other side, always open in front
const TURN = [54, 82, 110, 144, 180, 216, 250, 278, 306], NARROW = [62, 88, 116, 147, 180, 213, 244, 272, 298], WIDE = [70, 94, 118, 148, 180, 212, 242, 266, 290].map((x) => x * Math.PI / 180)
const DIP = [0.085, 0.0, 0.055, -0.01, 0.075, 0.0, 0.05, -0.01, 0.09]
const PROF = [[0, 1.205, 0.125, 0.125], [0.09, 1.150, 0.185, 0.160], [0.2, 1.085, 0.300, 0.222], [0.55, 0.80, 0.385, 0.325], [1, 0.455, 0.560, 0.485]] // v, height, half width, half depth: collar, slope, shoulder, waist, hem
for (const T of [TURN, NARROW]) for (let i = 0; i < T.length; i++) T[i] *= Math.PI / 180
const prof = (v) => { let i = 0; while (i < PROF.length - 2 && v > PROF[i + 1][0]) i++; const a = PROF[i], b = PROF[i + 1], t = clamp((v - a[0]) / (b[0] - a[0])); return a.map((x, j) => lerp(x, b[j], t)) }
const E = PL + 1, TOP = 2, R0 = RW - TOP - 1 // pages, the row they hang from, the hinges under it
// how long each piece is and how far out it leans at rest and thrown open
const LEN = new Float64Array(E * R0), REST = new Float64Array(E * R0), FLARE = new Float64Array(E * R0), W0 = new Float64Array(R0), LOW = new Float64Array(R0)
for (let r = 0; r < R0; r++) { const v0 = (r + TOP) / (RW - 1), v = (r + TOP + 1) / (RW - 1); LOW[r] = ss(0.12, 1, v); W0[r] = lerp(26, 9.5, ss(0.18, 0.7, v)); for (let e = 0; e < E; e++) { const at = (v, wide, lift) => { const [, y, X, Z] = prof(v), low = ss(0.2, 1, v), a = TURN[e]; return [Math.hypot(Math.sin(a) * X, Math.cos(a) * Z) * (1 + wide * low), y - DIP[e] * low * low + lift * low] }, a = at(v0, 0, 0), b = at(v, 0, 0), c = at(v0, 0.75, 0.3), d = at(v, 0.75, 0.3), i = e * R0 + r; LEN[i] = Math.hypot(b[0] - a[0], b[1] - a[1]); REST[i] = Math.atan2(b[0] - a[0], a[1] - b[1]); FLARE[i] = Math.atan2(d[0] - c[0], c[1] - d[1]) } }
const LONG = Float64Array.from({ length: E }, (_, e) => { let l = 0; for (let r = 0; r < R0; r++) l += LEN[e * R0 + r]; return l })
const FAR = 1.9, BEND = 0.42, SPARE = 1.2, OWNS = 0.3, HIGH = FAR + 0.3, FREE = 0.093, TURNS = 0.05, SOFT = 0.26, ENDS = 0.12, HITS = 0.6
// no hinge turns faster than this against the body, nor picks up or loses speed faster: rad/s, rad/s². The whole page at once is 7 m/s at the hem
export const QUICK = { v: 8.6, a: 330 }
// how far out a page that hangs at H may stand (0 is straight down D, out is r) so that it stays under every ball [x y z radius] in L
export function under(H, D, r, L, n, long, soft) {
  let top = 9; const tx = D[1] * r[2] - D[2] * r[1], ty = D[2] * r[0] - D[0] * r[2], tz = D[0] * r[1] - D[1] * r[0]
  for (let i = 0; i < n; i += 4) { const x = L[i] - H[0], y = L[i + 1] - H[1], z = L[i + 2] - H[2], R = L[i + 3], o = x * r[0] + y * r[1] + z * r[2], d = x * D[0] + y * D[1] + z * D[2], s = Math.abs(x * tx + y * ty + z * tz); if (s > R + 0.03 + soft || (o < -0.12 && d > 0)) continue; const l = Math.hypot(o, d); if (l > long + R + ENDS) continue
    let q = Math.atan2(o, d); if (q < -1.2) q += Math.PI * 2; const a = q - Math.asin(Math.min(1, R / Math.max(l, R))), free = Math.max(clamp((s - R - 0.03) / soft), clamp((l - R - long + 0.02) / ENDS)), b = a + free * 2.4; if (b < top) top = b }
  return top
}
export class Cape {
  constructor() { const n = E * R0; this.p = new Float64Array(C * RW * 3); this.a = new Float64Array(n); this.v = new Float64Array(n); this.top = new Float64Array(E); this.out = new Float64Array(n); this.went = new Float64Array(E); this.w = new Float64Array(n); this.from = new Float64Array(n); this.r = Array.from({ length: E }, () => [0, 0, 0]); this.air = [0, 0, 0]; this.open = this.flare = this.trail = this.clock = 0; this.k = 80; this.cold = true }
  // want: { open, flare, trail, hold, wind [x y z] the air against him, push [x y z] how he is thrown }. body: { hang(e, row, angle, out) a point of the collar, X Y Z the way the pages turn, D down along them }
  // solid: bars under it [a, b - a, radius at a, radius at b - at a …]; coat: { P, M hips, th the lean of its eight folds, tw }; over: balls it stays under [x y z radius …]
  step(dt, want, body, solid, coat, over, floor) {
    const { p, a, v, top, r: RR } = this, near = (k) => dt && !this.cold ? 1 - Math.exp(-k * dt) : 1, { X, Z, D, M } = body; this.D = D; this.M = M; this.dt = dt; this.own = want.own ?? 0; this.struck = want.hit ?? 0 // how fast the hands go: a page that is struck goes along
    this.open += (want.open - this.open) * near(want.open > this.open ? 22 : 7); this.flare += (want.flare - this.flare) * near(want.flare > this.flare ? 16 : 9); this.trail += (want.trail - this.trail) * near(9); this.k += (want.hold - this.k) * near(16); this.clock += dt; for (let j = 0; j < 3; j++) this.air[j] += (want.wind[j] - this.air[j]) * near(14)
    const o = this.open, f = this.flare, tr = this.trail, air = this.air, P = [0, 0, 0], wind = Math.hypot(air[0], air[1], air[2]), stiff = Math.sqrt(this.k / 80)
    for (let e = 0; e < E; e++) { const g = lerp(lerp(TURN[e], NARROW[e], o), WIDE[e], f), s = Math.sin(g + (body.twist ?? 0)), c = Math.cos(g + (body.twist ?? 0)); for (let j = 0; j < 3; j++) RR[e][j] = X[j] * s + Z[j] * c; for (let r = 0; r <= TOP; r++) { const q = prof(r / (RW - 1)); body.hang(P, Math.sin(g) * q[2], q[1], Math.cos(g) * q[3] - 0.012); const i = (e * 2 * RW + r) * 3; p[i] = P[0]; p[i + 1] = P[1]; p[i + 2] = P[2] } const i = (e * 2 * RW + TOP) * 3; top[e] = under([p[i], p[i + 1], p[i + 2]], D, RR[e], over, over.length, LONG[e], SOFT) }
    // the weight: every hinge wants its own angle, the air lifts it, his own start and stop swing it, its neighbours take it along
    const n = this.cold ? 1 : Math.max(1, Math.ceil(dt / 0.0085)), h = dt / n
    for (let s = 0; s < n; s++) for (let e = 0; e < E; e++) { const q = RR[e], back = clamp(0.35 - (q[0] * Z[0] + q[1] * Z[1] + q[2] * Z[2])), ar = air[0] * q[0] + air[1] * q[1] + air[2] * q[2], ad = air[0] * D[0] + air[1] * D[1] + air[2] * D[2], pr = want.push[0] * q[0] + want.push[1] * q[1] + want.push[2] * q[2], pd = want.push[0] * D[0] + want.push[1] * D[1] + want.push[2] * D[2]
      for (let r = 0; r < R0; r++) { const i = e * R0 + r, low = LOW[r], t0 = lerp(REST[i], FLARE[i], f) + tr * back * low * 0.75 + 0.05 * clamp(wind / 9) * low * Math.sin(this.clock * 12 - r * 0.75 + e * 1.1); if (this.cold) { a[i] = t0; v[i] = 0; continue }
        const w = W0[r] * stiff, c = Math.cos(a[i]), z = Math.sin(a[i]); let F = (t0 - a[i]) * w * w - 1.25 * w * v[i] + low * (7.5 * (ar * c - ad * z) - 0.55 * (pr * c - pd * z)); if (r) F += (a[i - 1] - a[i]) * 90; if (r < R0 - 1) F += (a[i + 1] - a[i]) * 60; if (e) F += (a[i - R0] - a[i]) * 170; if (e < PL) F += (a[i + R0] - a[i]) * 170; v[i] = clamp(v[i] + F * h, -13, 13); a[i] = clamp(a[i] + v[i] * h, -0.3, FAR) } }
    if (this.dbg) this.pre = a.slice(); this.lay(solid, coat, floor); this.keep(); this.cold = false; if (!isFinite(this.p[3 * RW * C - 1] + this.a[0] + this.a[E * R0 - 1] + this.air[0])) { this.cold = true; this.air.fill(0); this.open = this.flare = this.trail = 0; this.k = 80; a.fill(0); v.fill(0) } // never stays broken
  }
  // where every hinge stood in the last picture, seen from the chest: a page never jumps, whatever the poses do
  keep() { const { p, w, out, from, M, dt } = this; for (let e = 0; e < E; e++) for (let r = 0; r < R0; r++) { const i = e * R0 + r, k = (e * 2 * RW + r + TOP) * 3, x = p[k + 3] - p[k], y = p[k + 4] - p[k + 1], z = p[k + 5] - p[k + 2]; for (let j = 0; j < 3; j++) (this.seg ??= new Float64Array(E * R0 * 3))[i * 3 + j] = x * M[j][0] + y * M[j][1] + z * M[j][2]; w[i] = this.cold || dt < 1e-4 ? 0 : clamp((out[i] - from[i]) / dt, -QUICK.v * 2, QUICK.v) } }
  // how far a hinge gets on its way to `to`: it speeds up, and brakes in time
  reach(i, to, more = 1) { const { from, w, dt } = this, a = QUICK.a * more, A = a * dt, d = to - from[i], l = Math.abs(d), top = Math.min(QUICK.v * more, l / dt, (Math.sqrt(A * A + 8 * a * l) - A) / 2 + 1e-6), v = clamp(d < 0 ? -top : top, w[i] - A, w[i] + A); return from[i] + v * dt }
  // the net from the angles: row by row down from the shoulders, each piece turned out just as far as what is under it asks for
  lay(S, K, floor) {
    const { p, a, v, r: RR, top, out } = this, D = this.D, near = HALF + 0.026; let clear = near
    const deep = (x, y, z, ground) => { let w = skirt(K, x, y, z, clear, null); if (ground) w = Math.max(w, floor + 0.02 + clear - y)
      for (let m = 0; m < S.length; m += 8) { const ax = S[m], ay = S[m + 1], az = S[m + 2], vx = S[m + 3], vy = S[m + 4], vz = S[m + 5], X = x - ax, Y = y - ay, Z = z - az; if (X * X + Y * Y + Z * Z > 1.1) continue; let t = (X * vx + Y * vy + Z * vz) / (vx * vx + vy * vy + vz * vz + 1e-9); t = t < 0 ? 0 : t > 1 ? 1 : t; const R = S[m + 6] + S[m + 7] * t + clear, ex = X - vx * t, ey = Y - vy * t, ez = Z - vz * t, l = ex * ex + ey * ey + ez * ez; if (l < R * R) { const d = R - Math.sqrt(l); if (d > w) w = d } } return w }
    const put = (e, r) => { const i = e * R0 + r, k = (e * 2 * RW + r + TOP) * 3, c = Math.cos(out[i]) * LEN[i], s = Math.sin(out[i]) * LEN[i], q = RR[e]; p[k + 3] = p[k] + D[0] * c + q[0] * s; p[k + 4] = p[k + 1] + D[1] * c + q[1] * s; p[k + 5] = p[k + 2] + D[2] * c + q[2] * s; return k + 3 }
    const { from, seg, M, dt, cold } = this; if (!cold && seg) for (let e = 0; e < E; e++) { const q = RR[e], u = M.map((m) => m[0] * q[0] + m[1] * q[1] + m[2] * q[2]), d = M.map((m) => m[0] * D[0] + m[1] * D[1] + m[2] * D[2]); for (let r = 0; r < R0; r++) { const k = (e * R0 + r) * 3, i = e * R0 + r; let t = Math.atan2(seg[k] * u[0] + seg[k + 1] * u[1] + seg[k + 2] * u[2], seg[k] * d[0] + seg[k + 1] * d[1] + seg[k + 2] * d[2]); if (t < -1.6) t += Math.PI * 2; from[i] = t } }
    const slow = !cold && seg && dt > 1e-4, goal = (this.goal ??= new Float64Array(E * R0)), lim = (this.lim ??= new Float64Array(E * R0)); for (let i = 0; i < lim.length; i++) lim[i] = slow ? this.reach(i, HIGH) : HIGH // the ground lifts a page no faster than it can turn
    for (let e = 0; e < E; e++) for (let r = 0; r < R0; r++) { const i = e * R0 + r, up = r ? goal[i - 1] : 0.2; goal[i] = clamp(Math.min(a[i], Math.max(top[e], -0.3)), up - BEND, up + BEND) }
    for (let i = 0; i < goal.length; i++) out[i] = goal[i] = slow ? this.reach(i, goal[i], a[i] > goal[i] && goal[i] < from[i] ? 1 + this.struck / 7 * HITS : 1) : goal[i]
    for (let g = 0; g < 2; g++) { if (g) for (let e = 0; e < E; e++) for (let r = R0 - 1; r > 0; r--) { const i = e * R0 + r; if (out[i - 1] < out[i] - BEND * 0.6) out[i - 1] = out[i] - BEND * 0.6 } // what is pushed out low down begins to lean higher up
    for (let r = 0; r < R0; r++) { clear = near - (r === 0 ? 0.016 : r === 1 ? 0.007 : 0)
      for (let e = 0; e < E; e++) { const i = e * R0 + r; let up = 0; if (g && r) out[i] = Math.max(goal[i], out[i - 1] - BEND); for (let n = 0, was = 9; n < 5; n++) { const k = put(e, r), d = deep(p[k], p[k + 1], p[k + 2], out[i] < lim[i]); if (d < 0.0005) break; if (d > was) { out[i] = up; break } was = d; up = out[i]; out[i] = Math.min(out[i] + Math.min(d / LEN[i] * 1.05 + 0.004, 0.4), Math.max(out[i], Math.min(HIGH, lim[i] + SPARE))) } put(e, r) }
      for (let n = 0; n < 2; n++) for (let e = 0; e < PL; e++) { const i = e * R0 + r, k = (e * 2 * RW + r + TOP + 1) * 3, m = k + 2 * RW * 3, d = deep((p[k] + p[m]) / 2, (p[k + 1] + p[m + 1]) / 2, (p[k + 2] + p[m + 2]) / 2, out[i] < lim[i] && out[i + R0] < lim[i + R0]); if (d < 0.0005) continue; const g = Math.min(d / LEN[i] * 1.05 + 0.004, 0.4); out[i] = Math.min(out[i] + g, Math.max(out[i], Math.min(HIGH, lim[i] + SPARE))); out[i + R0] = Math.min(out[i + R0] + g, Math.max(out[i + R0], Math.min(HIGH, lim[i + R0] + SPARE))); put(e, r); put(e + 1, r) }
    } }
    // never more than FREE further than his own parts in a sixtieth of a second, and only a little when it turns back
    if (slow) for (let e = 0; e < E; e++) { let x = 0, y = 0, m = 0, sx = 0; for (let r = 0; r < R0; r++) { const i = e * R0 + r; x += LEN[i] * (Math.sin(out[i]) - Math.sin(from[i])); y += LEN[i] * (Math.cos(out[i]) - Math.cos(from[i])); const l = Math.hypot(x, y); if (l > m) { m = l; sx = x * Math.cos(out[i]) - y * Math.sin(out[i]) } } const most = (sx * this.went[e] < 0 ? TURNS * dt * 60 + this.own * OWNS : FREE * dt * 60 + this.own); if (m > most) { const k = most / m; for (let r = 0; r < R0; r++) { const i = e * R0 + r; out[i] = from[i] + (out[i] - from[i]) * k; put(e, r) } sx *= k } this.went[e] = Math.abs(sx) > 0.01 ? sx : 0 }
    for (let i = 0; i < out.length; i++) { const d = out[i] - a[i]; if (Math.abs(d) > 1e-4) { a[i] = out[i]; if (d * v[i] < 0) v[i] = 0 } }
    for (let e = 0; e < PL; e++) for (let r = 0; r < RW; r++) { const k = (e * 2 * RW + r) * 3, m = k + 2 * RW * 3; for (let j = 0; j < 3; j++) p[k + RW * 3 + j] = (p[k + j] + p[m + j]) / 2 } // plates are flat
  }
  move(x, y, z) { const p = this.p; for (let i = 0; i < p.length; i += 3) { p[i] += x; p[i + 1] += y; p[i + 2] += z } }
  write(D) { const p = this.p; for (let c = 0; c < C; c++) for (let r = 0; r < RW; r++) { const i = (c * RW + r) * 3, o = (r * C + c) * 4; D[o] = p[i]; D[o + 1] = p[i + 1]; D[o + 2] = p[i + 2]; D[o + 3] = 1 } }
}
