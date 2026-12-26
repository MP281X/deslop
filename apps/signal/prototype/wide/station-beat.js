// The station's clock and its trains, as plain numbers: ask for a moment and get where everything is. Nothing here remembers anything, so all friends see the same. Runs everywhere, also for node
import { RAIL } from './land.js'
import { RUN as LUCK } from './dice.js'
const { PI, sin, cos, floor, hypot, atan2, max, min } = Math
export const BEAT = 1, BAR = 4, ROUND = 24 // seconds; beats; beats until everything comes again
export const beat = (t) => { const b = t / BEAT, i = floor(b); return { n: i, u: b - i, bar: floor(i / BAR), in: ((i % BAR) + BAR) % BAR } }
// a hand that jumps on the beat, goes a little too far and swings back: 0..1 from one mark to the next
export const jump = (u, k = 0.16) => { const q = min(1, u / k); return q >= 1 ? 1 + 0.10 * Math.exp(-(u - k) * 16) * cos((u - k) * 46) * (u - k < 0.3 ? 1 : 0) : q * q * (3 - 2 * q) * 1.10 }
// ---- lines: points a metre apart
const arc = (cx, cz, R, a, b) => { const n = Math.ceil(Math.abs(b - a) * R), L = []; for (let i = 1; i < n; i++) { const t = a + (b - a) * i / n; L.push([cx + cos(t) * R, cz + sin(t) * R]) } return L }
const line = (P, y) => { const D = [0]; for (let i = 1; i < P.length; i++) D.push(D[i - 1] + hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); const L = D.at(-1); let k = 0; return { P, y, L, at(s, o = {}) { if (s <= 0) { const [a, b] = P[0], [c, d] = P[1], l = D[1]; o.x = a + (c - a) * s / l; o.z = b + (d - b) * s / l; return o } if (s >= L) { const n = P.length - 1, [a, b] = P[n - 1], [c, d] = P[n], l = D[n] - D[n - 1]; o.x = c + (c - a) * (s - L) / l; o.z = d + (d - b) * (s - L) / l; return o } if (k > P.length - 2 || D[k] > s) k = 0; while (D[k + 1] < s) k++; const t = (s - D[k]) / (D[k + 1] - D[k]); o.x = P[k][0] + (P[k + 1][0] - P[k][0]) * t; o.z = P[k][1] + (P[k + 1][1] - P[k][1]) * t; return o } } }
// the corners of the long bridge, rounded
const round = (L, R) => { const O = [L[0]]; for (let i = 1; i < L.length - 1; i++) { const [a, b] = L[i - 1], [x, z] = L[i], [c, d] = L[i + 1], u = hypot(a - x, b - z), v = hypot(c - x, d - z), A = [x + (a - x) / u * R, z + (b - z) / u * R], B = [x + (c - x) / v * R, z + (d - z) / v * R]; for (let k = 0; k <= 8; k++) { const t = k / 8, p = (1 - t) ** 2, q = 2 * t * (1 - t), w = t * t; O.push([A[0] * p + x * q + B[0] * w, A[1] * p + z * q + B[1] * w]) } } O.push(L.at(-1)); return O }
export const FLOORY = 52.06
// 0 the long bridge. 1 from under the gate through the hall, into the cliff. 2 out of the cliff, over the stage, into the hump: the same train as 1. 3 from the western hill down through the hall, under the gate
export const LINES = [
  line(round(RAIL, 24), 74.1),
  line([[498, -122.6], [498, -262], ...arc(526, -262, 28, PI, 1.5 * PI), [526, -290], [567, -290]], FLOORY),
  line([[567, -221.3], [462, -221.3], ...arc(462, -195.3, 26, -PI / 2, -PI), [436, -195.3], [436, -193.5]], FLOORY),
  line([[364, -298], [494, -298], ...arc(494, -270, 28, -PI / 2, 0).map(([x, z]) => [x, z]), [522, -270], [522, -122.6]], FLOORY)]
const near = (l, x, z) => { let b = 1e9, w = 0; for (let s = 0; s <= l.L; s += 0.5) { const p = l.at(s), d = hypot(p.x - x, p.z - z); if (d < b) { b = d; w = s } } return w }
// where each line crosses the middle of the hall
export const MID = [near(LINES[0], 510, -177.3), near(LINES[1], 498, -221.3), near(LINES[2], 510, -221.3), near(LINES[3], 522, -221.3)]
// ---- trains. at: the beat at which the nose is in the middle; then again every ROUND
// The five lines are one: whoever goes into a tunnel comes out of the next one with the same car under them. Where each line comes out of the rock and where it goes in, in metres of its own
const W0 = near(LINES[0], -486, -244), E0 = near(LINES[0], 566, -180.5)
export const ENDS = [[W0, E0], [-2.2, LINES[1].L - 0.3], [0.3, LINES[2].L + 0.4], [-0.9, LINES[3].L + 2.2]]
// on the bridge a train slows down in the hall: how far it has come t seconds after its nose was in the middle. It comes out in the west 36 beats before
const HALF = 34, SLOW = 11, LONG = (MID[0] - W0 - HALF - 1.5 * SLOW) / (36 - HALF / SLOW - 3 + 1.5), easeS = (t) => { const a = Math.abs(t), T = HALF / SLOW, q = 3; const d = a < T ? a * SLOW : a < T + q ? HALF + SLOW * (a - T) + (LONG - SLOW) * (a - T) ** 2 / (2 * q) : HALF + (SLOW + LONG) / 2 * q + (a - T - q) * LONG; return t < 0 ? -d : d }
const when = (f, d) => { let a = -60, b = 60; for (let i = 0; i < 46; i++) { const m = (a + b) / 2; if (f(m) < d) a = m; else b = m } return (a + b) / 2 }, OUT0 = when(easeS, E0 - MID[0]), v0 = (easeS(OUT0 + 0.05) - easeS(OUT0 - 0.05)) * 10
// a smooth way through [time, metres, speed]
const run = (K) => (t) => { const n = K.length - 1; if (t <= K[0][0]) return K[0][1] + (t - K[0][0]) * K[0][2]; if (t >= K[n][0]) return K[n][1] + (t - K[n][0]) * K[n][2]; let i = 0; while (t > K[i + 1][0]) i++; const [a, p, u] = K[i], [b, q, v] = K[i + 1], h = b - a, x = (t - a) / h, y = 1 - x; return p * y * y * (1 + 2 * x) + u * h * x * y * y + q * x * x * (3 - 2 * x) - v * h * x * x * y }
const chug = (t) => t + 0.13 * sin(2 * PI * t) / (2 * PI) // it pushes on each beat
// at: the beat at which the nose is in the middle; n: so many are under way, one comes every ROUND. A bar after the stage it is in the next tunnel
const V = 22.8, ALL = [0, 2, 1, 2, 1], gap = (r, k, t) => [t, ENDS[r][k] - MID[r]]
const RUN = [{ line: 0, at: 4, n: 2, far: easeS }, { line: 1, at: 4, n: 1, far: run([[...gap(1, 0, -4), 24.6], [0, 0, 24], [...gap(1, 1, 5.5), V]]) }, { line: 2, at: 12, n: 1, far: run([[...gap(2, 0, -2.5), V], [0, 0, V], [...gap(2, 1, 4), 28]]) }, { line: 3, at: 20, n: 1, far: run([[...gap(3, 0, 4 + OUT0 - 20), v0], [0, 0, 21], [...gap(3, 1, 4), 24.6]]) }].map((q) => ({ ...q, cars: ALL }))
export const RUNS = RUN.map((q) => q.n)
export const CAR = { long: 12, gap: 1.1, half: 1.55, deck: 1.05, roof: 4.1, loco: 4.0 } // car 0 pulls, 1 has a roof, 2 is flat
const STEP = CAR.long + CAR.gap
// all cars at a moment, always in the same places of the list
export const CARS = []; for (const [r, q] of RUN.entries()) for (let k = 0; k < q.n; k++) q.cars.forEach((kind, i) => CARS.push({ run: r, k, i, kind, line: q.line, on: false, x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, wy: 0, s: 0 }))
const A = {}, B = {}
const raw = (r, k, t) => { const q = RUN[r], T = ROUND * q.n; let u = ((t - q.at - k * ROUND) % T + T) % T; if (r === 0 ? u > OUT0 + 4 : u > T / 2) u -= T; return MID[q.line] + q.far(chug(u)) }
// where the front of a train is. When it is in the tunnel already it is out of the next one, and that pulls what is still here
const AFTER = [3, 2, 0, 1]
// ---- one of the great events of a run (dice.js): on the long bridge one train stands from rock to rock, without a head and without an end. Every PAUSE beats it moves on by one wagon.
// Each fourth wagon is flat, and it always comes to rest so that one of those stands in the hall, level with both platforms
export const stands = () => LUCK.event === 'station'
export const PAUSE = 120, WAGONS = Math.ceil((E0 - W0 + STEP) / STEP / 4) * 4, FLAT = (i) => i % 4 === 0
const MOVES = 8, ROW = WAGONS * STEP, FIRST = ((MID[0] - 20 - W0) % STEP + STEP) % STEP
export const moves = (t) => { const u = ((t % PAUSE) + PAUSE) % PAUSE - (PAUSE - MOVES); return u > 0 ? u / MOVES : 0 }
export const wagon = (i, t, o) => { const x = moves(t), s = W0 - 6 + (((i * STEP + FIRST + 6 + (floor(t / PAUSE) + x * x * (3 - 2 * x)) * STEP) % ROW) + ROW) % ROW, l = LINES[0], d = CAR.long / 2 - 2.4; o.on = s < E0 + CAR.long * 0.6; l.at(s + d, A); l.at(s - d, B); o.x = (A.x + B.x) / 2; o.z = (A.z + B.z) / 2; o.y = l.y; o.yaw = atan2(A.x - B.x, A.z - B.z); const v = 6 * x * (1 - x) / MOVES * STEP; o.vx = sin(o.yaw) * v; o.vz = cos(o.yaw) * v; return o }
export const nose = (r, k, t) => { const s = raw(r, k, t), over = s - ENDS[r][1]; if (over <= 0 || r === 2 && stands()) return s; const n = AFTER[r]; let b = 1e9; for (let i = 0; i < RUN[n].n; i++) { const o = raw(n, i, t) - ENDS[n][0]; if (Math.abs(o - over) < Math.abs(b - over)) b = o } return ENDS[r][1] + b }
export const place = (c, t) => { if (c.run === 0 && stands() || c.run === 2 && kept(t)) { c.on = false; return c } const l = LINES[c.line], E = ENDS[c.line], s = nose(c.run, c.k, t) - c.i * STEP - CAR.long / 2; c.s = s; c.on = s > E[0] - CAR.long * 0.6 && s < E[1] + CAR.long * 0.6; if (!c.on) return c; const d = CAR.long / 2 - 2.4; l.at(s + d, A); l.at(s - d, B); c.x = (A.x + B.x) / 2; c.z = (A.z + B.z) / 2; c.y = l.y; c.yaw = atan2(A.x - B.x, A.z - B.z); const v = (nose(c.run, c.k, t + 0.004) - nose(c.run, c.k, t - 0.004)) / 0.008; c.vx = sin(c.yaw) * v; c.vz = cos(c.yaw) * v; { const w = (q) => { l.at(s + d + q, A); l.at(s - d + q, B); return atan2(A.x - B.x, A.z - B.z) }, e = w(0.6) - w(-0.6); c.wy = atan2(sin(e), cos(e)) / 1.2 * v } return c }
// how soon the next train comes to a point of a line: seconds; 0 while it stands in one's way. s: metres from the line's start
const KNOWN = new Map(), mod = (a) => ((a % ROUND) + ROUND) % ROUND
export const next = (r, s, t) => { if (r === 0 && stands()) return 0; if (r === 2 && HALL.stop < 1e8) { const a = HALL.stop - 1.39; if (t > a - 5 && t < HALL.stop) return max(0, a - t); if (kept(t + 3)) return 1e6 } const id = r * 1e5 + s; let e = KNOWN.get(id); if (!e) { const q = RUN[r]; KNOWN.set(id, (e = [q.at + when(q.far, s - 0.5 - MID[r]), when(q.far, s + 0.5 + q.cars.length * STEP - MID[r]) - when(q.far, s - 0.5 - MID[r])])) } const w = mod(e[0] - t); return ROUND - w < e[1] ? 0 : w }
export const warn = (r, s, t) => { const n = next(r, s, t); return n === 0 ? 1 : max(0, min(1, 1 - n / (BAR * BEAT))) }
// which line comes next into the hall and where it goes: for the boards
export const ORDER = [1, 0, 2, 3]
// the tunnels as doors: { a, b, w, h }, each side [x, y, z, yaw], its front looks out of the rock
const mouth = (r, e) => { const l = LINES[r], s = ENDS[r][e], p = l.at(s, {}), q = l.at(s + (e ? -3 : 3), {}); return [p.x, l.y - 0.35, p.z, atan2(q.x - p.x, q.z - p.z)] }
export const TUNNELS = [[0, 3], [3, 1], [1, 2], [2, 0]].map(([a, b]) => ({ a: mouth(a, 1), b: mouth(b, 0), w: 6.2, h: 8.4, blind: 1, train: 1 }))
// ---- the Conductor's hall changes with her acts. n 1: a train comes over the stage at full speed, its three wagons brake and stay, uncoupled, between the tracks; the rest runs on. n 2: the lamps go out from the gate to the clock, two engines look for her with their lamps.
// No picture and no memory but this: when it began (from), when the middle wagon stands (stop), when the lamps begin to go (dark), when one may fight on (ready). to: when it was over
export const HALL = { n: 0, from: 1e9, stop: 1e9, dark: 1e9, ready: 0, to: -1e9 }
// the three wagons as they stand: middle, half length along x, half width along z, how high one stands. Between them the lines 1 and 3 run on
export const DECKS = [489.6, 510, 530.4].map((x) => ({ x, z: -221.3, u: 6, v: 1.65, y: FLOORY + 1.12 }))
const PACE = 36, BRAKE = 1, S0 = (i) => -DECKS[i].x
// the train, by its middle wagon, along -x: s of car i (-1 the engine) at t, if it did not brake
const runs = (i, t, stop) => PACE * (t - stop + BRAKE) - DECKS[1].x - PACE * BRAKE / 2 + (1 - i) * STEP
// a car of the train that passes: its x; and a wagon that stays: { x, v, on } on: it has let go
export const passing = (i, t, o = {}) => { const l = LINES[2], s = l.P[0][0] + runs(i, t, HALL.stop), d = CAR.long / 2 - 2.4; o.on = HALL.stop < 1e8 && s > -7 && s < l.L + 7; l.at(s + d, A); l.at(s - d, B); o.x = (A.x + B.x) / 2; o.z = (A.z + B.z) / 2; o.y = l.y; o.yaw = atan2(A.x - B.x, A.z - B.z); o.vx = sin(o.yaw) * PACE; o.vz = cos(o.yaw) * PACE; return o }
export const staying = (i, t, o = {}) => { const t1 = HALL.stop - BRAKE + (S0(i) - PACE * BRAKE / 2 - runs(i, HALL.stop - BRAKE, HALL.stop)) / PACE, u = max(0, min(BRAKE, t - t1)); o.on = HALL.n > 0 && t > t1 || HALL.n === 0 && HALL.stop < 1e8 && t > t1; o.x = -(t < t1 ? runs(i, t, HALL.stop) : S0(i) - PACE * BRAKE / 2 + PACE * (u - u * u / (2 * BRAKE))); o.v = t < t1 ? PACE : PACE * (1 - u / BRAKE); o.end = t1 + BRAKE; return o }
const free_ = (stop) => { const c = {}; for (let t = stop - 3; t < stop + 1.2; t += 0.1) for (const q of CARS) { if (q.run === 0) continue; c.run = q.run; c.k = q.k; c.i = q.i; c.line = q.line; place(c, t); if (!c.on) continue; for (let i = -1; i < 3; i++) { const x = -runs(i, t, stop), side = q.line === 2; if (side ? hypot(c.x - x, c.z + 221.3) < 13 : Math.abs(c.x - x) < 8.2 && Math.abs(c.z + 221.3) < 8.2) return false } } return true }
export const turns = (n, t) => { if (HALL.from < 1e8 && t < HALL.from) { HALL.n = 0; HALL.stop = HALL.from = HALL.dark = 1e9; HALL.to = -1e9 } /* the clock began anew */ if (n === HALL.n) return HALL; const was = HALL.n; HALL.n = n; if (!n) { HALL.to = t; HALL.dark = 1e9; HALL.lit = t; return HALL } if (HALL.stop > 1e8) { // a train of line 2 that is out of the rock, but not yet in the hall, is this one: it takes its place and only brakes
    const e = ROUND * floor((t - 9.4) / ROUND), q = raw(2, 0, t) - MID[2]; HALL.from = t; if (t - e > 9.4 && q > -62 && q < -27) { HALL.from = e + 9.3; HALL.stop = t + (32.2 - q) / PACE + BRAKE / 2 } else { let s = Math.ceil((t + 2.9) * 2) / 2; HALL.stop = s; for (let i = 0; i < 16 && !free_(s); i++) HALL.stop = s += 0.5 } HALL.ready = HALL.stop + 0.35 } if (n > 1 && was < 2) { HALL.dark = Math.ceil(max(t + 0.1, was ? t : HALL.ready) * 2) / 2; HALL.ready = HALL.dark + 3 } return HALL }
// the wagons are taken away: only while nobody is there to see it
export const clears = (t) => { HALL.stop = HALL.from = 1e9; HALL.to = t }
// the train of line 2 stays in the rock from then on; one that is out already runs on
const kept = (t) => { const e = 9.4 + ROUND * floor((t - 9.4) / ROUND); return HALL.stop < 1e8 ? e > HALL.from : e < HALL.to }
