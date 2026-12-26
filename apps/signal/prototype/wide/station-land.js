// Where everything of the great station lies, and the ground cut for it. The hall stands with its back in the edge of the high plain: one comes in under its roof and looks down. North is -z. Everything else asks here
import { ss, lerp, hyp, RAIL } from './land.js'
import { LINES } from './station-beat.js'
export const PI = Math.PI
// the hall: its middle line, half its width, its south and north end; the floor, the bridge's platforms, the gallery at the gate, where the roof begins and how far it rises
export const X = 510, W = 28, S = -121, N = -248.8, FLOOR = 52, DECK = 75.15, RAILS = 74.1, GATE = 96, SPRING = 88, RISE = 34, BAY = 11
export const STAGE = { x: X, y: FLOOR, z: -221.3, r: 24 }, PODIUM = [X, 90, -221.3]
// the line of the long bridge where it crosses the hall
export const bridgeZ = (x) => { for (let i = 0; i < RAIL.length - 1; i++) { const [a, b] = RAIL[i], [c, d] = RAIL[i + 1]; if (x <= c || i === RAIL.length - 2) return lerp(b, d, (x - a) / (c - a)) } }
export const CROSS = -177.3, OUT = -248.8, LINES_ = [...Array(12)].map((_, k) => -127.8 - k * BAY) // the piers and ribs stand here
// the roof's line: a, 0 at the west wall, PI at the east wall
export const roofAt = (a, k = 0) => [X - Math.cos(a) * (W + k), SPRING + Math.sin(a) * (RISE + k)]
// where a line goes into the rock: x, z, which way its mouth looks, height of the rails
export const MOUTHS = [[498, S - 2.6, PI, FLOOR], [522, S - 2.6, PI, FLOOR], [565.8, -290, -PI / 2, FLOOR], [565.8, -221.3, -PI / 2, FLOOR], [436, -194, PI, FLOOR], [364, -298, PI / 2, FLOOR], [565.2, -180.3, -1.4, RAILS - 0.1], [-485.2, -243.5, 1.33, RAILS - 0.1]]
// the avenue from the red roofs' road to the square: even across, rising without a step, in two bends, so that the picture ahead changes; in the first a wagon lies across it (station-van)
const cutCorners = (P) => [P[0], ...P.slice(1).flatMap(([x, z], i) => { const [a, b] = P[i]; return [...(i ? [[a + (x - a) * 0.25, b + (z - b) * 0.25]] : []), ...(i < P.length - 2 ? [[a + (x - a) * 0.75, b + (z - b) * 0.75]] : [])] }), P.at(-1)]
export const PATH = cutCorners([[431, 58], [431, 46], [435, 33], [445, 22], [457, 12], [465, 0], [467, -14], [463, -28], [461, -40], [466, -52], [476, -63], [488, -74]])
// before it the road crosses a dip on a viaduct: from, to, height of its stones
export const VIA = { a: [393, 123], b: [431.5, 57.2], y: 82.75 }
const onVia = (x, z, k) => { const [a, b] = VIA.a, X0 = VIA.b[0] - a, Z0 = VIA.b[1] - b, t = Math.max(0, Math.min(1, ((x - a) * X0 + (z - b) * Z0) / (X0 * X0 + Z0 * Z0))); return hyp(x - a - X0 * t, z - b - Z0 * t) < k }
const RISES = [[0, 82.6], [18, 84.9], [46, 86.2], [90, 87.2], [127, 93.4], [144, GATE - 0.14]]
const near = (x, z) => { let m = 1e9, s = 0, l = 0; for (let k = 0; k < PATH.length - 1; k++) { const [a, b] = PATH[k], [c, d] = PATH[k + 1], X0 = c - a, Z0 = d - b, T = hyp(X0, Z0), t = Math.max(0, Math.min(1, ((x - a) * X0 + (z - b) * Z0) / (T * T))), q = hyp(x - a - X0 * t, z - b - Z0 * t); if (q < m) { m = q; s = l + t * T } l += T } return [m, s] }
const grade = (L) => { const { N: M, s, H } = L; for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const p = i * s - 800, q = j * s - 800; if (p < 405 || p > 512 || q < -96 || q > 76) continue; const [m, l] = near(p, q); if (m > 22) continue; let k = 0; while (k < RISES.length - 2 && RISES[k + 1][0] < l) k++; const [a, y0] = RISES[k], [b, y1] = RISES[k + 1], y = lerp(y0, y1, ss(0, 1, Math.min(1, (l - a) / (b - a))) * 0.5 + Math.min(1, (l - a) / (b - a)) * 0.5), o = j * M + i; H[o] = lerp(H[o], y, ss(21, 11, m) * ss(-2, 12, l + (l > 0 ? 4 : 0))) } }
// the engine shed round the square's turntable: its middle, where it begins (with the clock, from the north), how wide each of its arches, how many; front, back wall, outer wall, height
export const SHED = { x: 507, z: -88, a0: 1.0, d: 0.272, n: 9, R0: 33, RB: 42.6, R1: 47.4, H: 8.4, y: GATE - 0.14 }
const ring = (x, z, k = 0) => { const X0 = x - SHED.x, Z0 = z - SHED.z, a = (Math.atan2(X0, -Z0) + 2 * PI) % (2 * PI), q = hyp(X0, Z0); return a > SHED.a0 - 0.1 && a < SHED.a0 + SHED.n * SHED.d + 0.1 && q < SHED.R1 + k }
const dig = (L) => { const { N: M, s, H } = L, { a0, d, n, R1 } = SHED; for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const p = i * s - 800, q = j * s - 800; if (p < 470 || p > 566 || q < -125 || q > -30) continue; const X0 = p - SHED.x, Z0 = q - SHED.z, a = (Math.atan2(X0, -Z0) + 2 * PI) % (2 * PI), R = hyp(X0, Z0), side = Math.max(0, a0 - a, a - a0 - n * d) * R, o = j * M + i; H[o] = lerp(H[o], GATE - 0.14, ss(R1 + 3.2, R1 + 0.4, R) * ss(9, 3, side)) } }
export const TOWER = { x: 465, z: -109, w: 17, y: GATE }
// one flat piece with soft edges, each side its own softness: west, north, east, south
const rect = (L, x0, z0, x1, z1, y, soft, how = 0) => { const { N: M, s, H } = L, [a, b, c, d] = soft; for (let j = Math.max(0, Math.floor((z0 + 800 - b) / s)); j <= Math.min(M - 1, (z1 + 800 + d) / s); j++) for (let i = Math.max(0, Math.floor((x0 + 800 - a) / s)); i <= Math.min(M - 1, (x1 + 800 + c) / s); i++) { const p = i * s - 800, q = j * s - 800, u = Math.max((x0 - p) / a, 0, (p - x1) / c), v = Math.max((z0 - q) / b, 0, (q - z1) / d), o = j * M + i, k = ss(1, 0, hyp(u, v)), Y = typeof y === 'function' ? y(p, q) : y; if (how < 0 && H[o] < Y || how > 0 && H[o] > Y) continue; H[o] = lerp(H[o], Y, k) } }
// a bank for a line that leaves the hall: never lower than the line, flat on top
const bank = (L, P, y, w, soft) => { const { N: M, s, H } = L; for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const p = i * s - 800, q = j * s - 800; if (p < 340 || p > 580 || q < -330 || q > -180) continue; let m = 1e9; for (let k = 0; k < P.length - 1; k++) { const [a, b] = P[k], [c, d] = P[k + 1], X0 = c - a, Z0 = d - b, t = Math.max(0, Math.min(1, ((p - a) * X0 + (q - b) * Z0) / (X0 * X0 + Z0 * Z0))); m = Math.min(m, hyp(p - a - X0 * t, q - b - Z0 * t)) } const o = j * M + i; H[o] = lerp(H[o], y, ss(w + (H[o] > y ? 5 : soft), w, m)) } }
export const cut = (L) => {
  grade(L); rect(L, 385, 119, 394, 130, VIA.y - 0.2, [10, 3, 5, 12])
  rect(L, 455, -116.1, 548, -64, GATE - 0.14, [22, 1, 22, 26])                      // the forecourt
  dig(L)
  rect(L, 541, -250, 552, -123, 86, [2, 6, 3, 2], -1)                             // the hill keeps off the east wall
  rect(L, 473.5, -262, 541, -172, FLOOR - 0.5, [5, 10, 2, 1]); rect(L, 480.1, -176, 541, -118.1, FLOOR - 0.5, [1.9, 1, 2, 1]); rect(L, 462, -172, 478.2, -121, 70, [10, 5, 1, 2])                       // the hall
  rect(L, 484, -306, 562, -256, FLOOR - 0.35, [14, 14, 3, 6])                     // the yard behind it
  bank(L, [[482, -221.3], [462, -221.3], [448, -216], [439, -207], [436, -193]], FLOOR - 0.35, 4, 12)
  rect(L, 428, -187, 445, -180, 64, [9, 3, 9, 9], 1)                              // the hump its tunnel goes into
  bank(L, [[520, -270], [514, -286], [494, -298], [364, -298]], FLOOR - 0.35, 4, 12); rect(L, 330, -306, 357.9, -290, 64, [12, 8, 4, 8], 1)
  rect(L, 541, -229, 568.1, -213, FLOOR - 0.35, [14, 4, 1, 4]); rect(L, 570.1, -233, 580, -209, 66, [1.6, 8, 8, 8], 1); rect(L, 555, -298, 568.1, -282, FLOOR - 0.35, [8, 4, 1, 4]); rect(L, 570.1, -302, 580, -278, 66, [1.6, 8, 8, 8], 1)
  rect(L, 541, -188, 568.1, -173, RAILS - 0.5, [1, 6, 1, 6]); rect(L, 570.1, -192, 580, -169, 88, [1.4, 8, 8, 8], 1)      // the long line's cutting in the east
  rect(L, -488.1, -250, -470, -237, RAILS - 0.5, [1, 5, 14, 5], 1); rect(L, -488.1, -248, -474, -239, RAILS - 0.5, [1, 4, 3, 4]); rect(L, -506, -254, -490, -233, 87, [10, 9, 1, 9], 1) // and where it comes out in the west
  const { N: M, s, road } = L; for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) if (paved(i * s - 800, j * s - 800) || near(i * s - 800, j * s - 800)[0] < 3.4) road[j * M + i] = 1 }
export const inHall = (x, z, k = 0) => x > X - W - 3 - k && x < X + W + 3 + k && z < S + 3 + k && z > N - 4 - k
// no grass, no trees, no rocks
const paved = (x, z) => inHall(x, z, 2) || x > 454 && x < 549 && z > -118 && z < -62 || ring(x, z, 1)
// and nothing lies on the rails or so near that a train would strike it
const ON = LINES.flatMap((l, k) => [...Array(Math.ceil((k ? l.L : 0) / 3))].map((_, i) => { const p = l.at(i * 3, {}); return [p.x, p.z] }))
export const town = (x, z) => paved(x, z) || ring(x, z, 5) || x > 380 && x < 445 && z > 45 && z < 135 && onVia(x, z, 7) || x > 415 && x < 500 && z > -80 && z < 70 && near(x, z)[0] < 10.5 || x > 340 && x < 590 && z > -330 && z < -170 && (x > 540 && z > -190 && z < -171 || ON.some(([a, b]) => Math.abs(a - x) < 6 && Math.abs(b - z) < 6)) || x > -492 && x < -466 && z > -250 && z < -236
void PI
