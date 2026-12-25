// The first corner of the quarry: the road between stones that are not stones, the cut that was sawn through the mountain in one go, the balcony over the white pool, the bridge that is somebody
import { r, pick } from './kit.js'
import { Frame, PI, CHALK, DUST, SHADE, IRON, RUST, WOOD, RED, K2, ROPE, S, tone, block, wall, ladder, scaffold, derrick, winch, lamp, bulb, rails } from './quarry-kit.js'
import { visage, roughface } from './quarry-face.js'
import { NOW } from './quarry-run.js'
import { giant, gone, hole } from './quarry-giant.js'
import { CUT, BALCONY, GAP, RAMP, FACE, POOL, road } from './quarry-land.js'
const { sin, cos, abs, min, max, hypot, atan2 } = Math
// ---- the cut: 9 m wide, 22 m high, 40 m long, two walls that a saw left, a block stuck between them
export function sawn(K) { const f = new Frame(K, CUT.x, CUT.y, CUT.z0, CUT.a), l = CUT.l, w = CUT.w, H = CUT.top - CUT.y
  // its floor lies on the ground, slab by slab; two ruts and a gutter
  f.box('tread', 0, -0.52, -l / 2 + 0.3, w * 2 + 1, 1.0, l + 3, { tint: DUST, bevel: 0.05 })
  // both walls. Seen from the road the left one starts later: one looks along it
  wall(f.at(w, -1, 1.3 - l, -PI / 2), l - 1.3, 0, H + 1, 4.6, { rough: 0.10 }); wall(f.at(-w, -1, 0, PI / 2), l + 1.5, 0, H + 1, 4.6, { rough: 0.10 })
  // the two great uncut blocks at the mouth, one with the line that says where to go on cutting
  for (const [x, z, a, b, h, ry] of [[9.2, 0.6, 8.4, 13, 13, 0.03], [-9.6, -1.9, 9.2, 16, 17.5, -0.02]]) block(f, x, -1.2, z, a, h, b, { ry, rough: x > 0 ? 1 : 0, bevel: 0.35 }); block(f, 11.5, -1.2, 9.6, 5, 5.4, 5, { ry: 0.5, rough: 1, bevel: 0.25 }); block(f, -12.4, -1.2, 7.2, 4.6, 7.4, 4.2, { ry: -0.35, bevel: 0.2 })
  // what got stuck: a block that never came down. One can stand on it, and somebody hung a lamp from it
  f.box('chalk', 0.2, 17.6, -14, w * 2 + 0.5, 4.6, 5.4, { tint: tone(), rz: 0.10, ry: 0.06, bevel: 0.2 }); f.box('hewn', -0.6, 18.8, -23.5, w * 2 + 0.4, 3.2, 3.6, { tint: tone(), rz: -0.16, bevel: 0.18 }); bulb(f, 1.0, 15.5, -13.4, 1.6); bulb(f, -1.4, 17.4, -23.2, 2.2)
  // a wooden bridge high up from rim to rim, and a line with lamps
  { const y = H - 3.2, z = -31; for (let i = 0; i < 13; i++) f.box('bark', -w + 0.4 + i * 0.7, y - 0.18 * sin(i / 12 * PI), z, 0.62, 0.1, 1.5, { tint: [1, 0.86, 0.72], rz: 0.05 * cos(i / 12 * PI) * -1, bevel: 0.02, air: 1 }); f.solid(0, y - 0.18, z, w * 2, 0.2, 1.5); for (const q of [-0.8, 0.8]) f.tube('dark', [...Array(9)].map((_, i) => [-w + i / 8 * w * 2, y + 1.0 - 0.25 * sin(i / 8 * PI), z + q]), 0.03, { n: 4 }) }
  for (const [z, y, s] of [[-6, 7.5, 1.0], [-20, 8.6, 1.2], [-34, 8.0, 1.0]]) K.line(f.p(-w, y, z), f.p(w, y + 0.8, z - 1.5), s, 0, 7)
  // ladders, a niche with somebody's coat of tools, lamps on the walls
  ladder(f.at(w, 0, -26.5, -PI / 2), 0, 0, 0.12, 9.4, { tilt: 0.1 }); for (const [q, z] of [[1, -8.5], [-1, -17.5], [1, -36.5]]) { const g = f.at(q * w, 0, z, -q * PI / 2); g.tube('plain', [[0, 5.0, 0.2], [0, 5.5, 0.5], [0, 5.5, 1.1]], 0.05, { tint: IRON, n: 6 }); bulb(g, 0, 5.5, 1.1, 0.4) }
  // dust and splinters along the foot of the walls: too small to walk off
  for (let i = 0; i < 46; i++) { const q = i % 2 ? 1 : -1, z = -r(0, l), s = r(0.12, 0.34); f.box('hewn', q * (w - r(0.1, 0.7)), s * 0.35, z, s * r(1, 1.6), s, s, { tint: tone(), ry: r(0, 3), rz: r(-0.3, 0.3), bevel: s * 0.12, air: 1 }) } }
// ---- the bank before the cut: where the mountain is taken apart. Rails that lead in, a block that is being split, one that hangs, one still in the ground
export function bank(K) { const f = new Frame(K, CUT.x, CUT.y, CUT.z0, CUT.a)
  rails(f, [-3.1, 0, 29], [-3.1, 0, -CUT.l + 1], { w: 0.8 }); f.box('bark', -3.1, 0.55, 30.2, 2.6, 0.5, 0.5, { tint: WOOD, bevel: 0.05 }); for (const q of [-1, 1]) f.box('bark', -3.1 + q * 0.9, 0.35, 30.5, 0.34, 0.9, 0.4, { tint: WOOD, bevel: 0.04 })
  // split in two along the red line: wedges in a row, the crack is there already
  { const g = f.at(-10.4, 0, 16.5, 0.12); for (const q of [-1, 1]) block(g, q * 1.78, -0.6, 0, 3.4, 3.5 + q * 0.05, 5.2, { rz: -q * 0.018, rough: q < 0 ? 1 : 0, bevel: 0.12 }); g.box('dark', 0, 1.2, 0, 0.16, 3.2, 5.0, { bevel: 0.01, air: 1 }); for (let i = 0; i < 7; i++) g.box('plain', 0, 3.0, -2.2 + i * 0.73, 0.2, 0.5, 0.2, { tint: IRON, bevel: 0.02, air: 1 }); for (const q of [-1, 1]) g.tube('plain', [[q * 0.42, 2.93, -2.5], [q * 0.42, 2.93, 2.5]], 0.03, { tint: RED, n: 4, line: false, air: 1 }); ladder(g, 1.9, -0.05, 2.75, 3.1, { tilt: 0.16 }) }
  // three legs and a chain: a block that is lifted onto the rails
  { const g = f.at(8.6, 0, 20.5, -0.2), T = [0, 7.2, 0]; for (const a of [0.5, 2.6, 4.7]) g.tube('plain', [[sin(a) * 3.3, -0.1, cos(a) * 3.3], T], 0.13, { tint: WOOD, n: 7 }); g.tube('plain', [[-0.3, 7.0, 0], [0.3, 7.0, 0]], 0.3, { tint: IRON, n: 10 }).tube('dark', [[0, 7.0, 0], [0, 4.3, 0]], 0.05, { n: 5 }); for (const q of [-1, 1]) g.tube('plain', [[0, 4.3, 0], [q * 1.25, 3.7, 0], [q * 1.08, 2.7, 0]], 0.08, { tint: IRON, n: 6 }); block(g, 0, 1.3, 0, 2.1, 2.0, 2.3, { bevel: 0.1 }); block(g, 0.2, -0.3, 0.1, 2.6, 0.75, 2.6, { rough: 1, ry: 0.3 }) }
  // still in the ground, sawn round on three sides, its number on it; what was fetched before stands beside
  { const g = f.at(-9.2, 0, 29.5, -0.25); block(g, 0, -1.6, 0, 5.6, 2.5, 4.4, { bevel: 0.1 }); block(g, -0.4, 0.88, -0.5, 3.6, 1.7, 2.8, { rough: 1, ry: 0.05 }); block(g, 0.9, 0.88, 1.5, 1.1, 0.8, 1.0, { ry: 0.6 }) } { const g = f.at(10.6, 0, 31, 0.5); block(g, 0, -0.4, 0, 3.4, 2.2, 2.6, {}); block(g, 0.3, 1.8, 0, 2.6, 1.7, 2.2, { rough: 1, ry: -0.12 }) }
  // chips under the tools, a drawing of what comes next, lamps up to the mouth
  for (const [x, z, n] of [[-10.4, 20.5, 16], [8.6, 24, 12], [-6.8, 13, 8]]) for (let i = 0; i < n; i++) { const s = r(0.1, 0.3); f.box('hewn', x + r(-2.4, 2.4), s * 0.3, z + r(-1.6, 1.6), s * r(1, 1.7), s, s, { tint: tone(), ry: r(0, 3), bevel: s * 0.12, air: 1 }) }
  lamp(f, 5.2, 0, 27.4, 5, { yaw: -1.5 }); lamp(f, -6.2, 0, 21.6, 5, { yaw: 1.5 }); lamp(f, 5.4, 0, 13.2, 5, { yaw: -1.5 }); lamp(f, -6.4, 0, 8.6, 5, { yaw: 1.4 }) }
// ---- the balcony: a mass of stone left standing over the ledge
export function balcony(K) { const { x0, x1, z0, z1, y } = BALCONY, f = new Frame(K, 0, y, 0), w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2
  // floor: great slabs over blocks that go down to the ledge
  f.box('tread', cx, -0.4, cz, w, 0.8, d, { tint: DUST, bevel: 0.08 }); { let y2 = -0.8; for (const h of [4.2, 4.4, 5.0]) { let x = x0; const j = r(0, 0.4); while (x < x1 - 0.2) { let a = r(7, 10); if (x1 - x - a < 4) a = x1 - x; block(f, x + a / 2, y2 - h, cz + 0.2 + j * 0.5, a - 0.03, h - 0.02, d - 0.3 - j, { rough: h > 4.9 ? 1 : 0 }); x += a } y2 -= h } }
  // the edge: a kerb of blocks, with gaps where one jumps
  for (const [x, a, h] of [[-476.6, 3.6, 0.9], [-472.6, 2.4, 0.8], [-456.2, 3.4, 1.0], [-452.4, 2.6, 0.85], [-443.2, 3.2, 1.0]]) block(f, x, 0, z0 + 0.75, a, h, 1.3, { ry: r(-0.04, 0.04) })
  // the derrick: its foot at the right, its arm over the water
  const D = f.at(-448, 0, -334.5, PI + 0.72); S.tip = derrick(D, 0, 0, 0, 15, 19, { up: 0.50 })
  // the small head: how it shall look one day. Its eyes are open already
  { const g = f.at(-470.2, 0, -336.4, 0.62); block(g, 0, 0, 0, 2.4, 0.5, 2.0); block(g, 0, 0.5, 0, 1.7, 1.0, 1.5, { rough: 1 }); const h = g.at(0, 1.5, -0.35); for (const q of [-1, 1]) visage(h, 0.95, 2.8, q, { open: 1, pen: 0.8, base: 0.02 }); block(h, 0, 0, -0.42, 1.5, 2.72, 0.95, { rough: 1, bevel: 0.2 }); h.solid(0, 1.4, 0.1, 1.7, 2.8, 1.1); for (const q of [-1, 1]) h.ball('plain', q * 0.375, 1.372, 0.555, 0.062, { tint: K2, sq: 1.1, n: 8, air: 1 }); h.box('hewn', 0, 2.75, -0.2, 1.3, 0.3, 1.0, { tint: tone(), bevel: 0.08 }); lamp(g, -2.0, 0, -0.6, 4.6, { yaw: 1.0 }) }
  // a table with the plan, chisels, a stool; crates; a barrow
  { const g = f.at(-450.8, 0, -323.5, 0.08); g.box('bark', 0, 0.95, 0, 2.6, 0.12, 1.2, { tint: [1, 0.86, 0.7], bevel: 0.03 }); for (const [a, b] of [[-1.15, -0.45], [1.15, -0.45], [-1.15, 0.45], [1.15, 0.45]]) g.tube('plain', [[a * 1.05, 0, b * 1.1], [a, 0.9, b]], 0.05, { tint: WOOD, n: 6 }); g.solid(0, 0.5, 0, 2.5, 1.0, 1.1); g.face('plain', [[-0.9, 1.02, 0.42], [0.55, 1.02, 0.46], [0.6, 1.02, -0.42], [-0.86, 1.02, -0.45]], null, { tint: [1.04, 1.0, 0.92], pen: 0.7 }); for (const q of [-1, 1]) g.tube('dark', [[-0.15 + q * 0.2, 1.03, -0.3], [-0.15 + q * 0.27, 1.03, 0.02], [-0.15 + q * 0.12, 1.03, 0.3]], 0.012, { n: 4, line: false }); g.tube('plain', [[-0.15, 1.035, -0.4], [-0.15, 1.035, 0.38]], 0.012, { tint: RED, n: 4, line: false }); for (let i = 0; i < 4; i++) g.tube('plain', [[0.8 + i * 0.1, 1.04, -0.3], [0.86 + i * 0.1, 1.04, 0.2]], 0.022, { tint: IRON, n: 5 }); lamp(f, -453.2, 0, -322.9, 4.2, { yaw: 2.6 }) }
  // the mountain behind it, sawn too, and on along the ramp
  wall(f.at(-440, 0, -321.7, PI), 12.6, 0, 22, 4.6, { rough: 0.15 }); wall(f.at(-469.7, -12, -321.7, PI), 28.7, 0, 33, 4.6, { rough: 0.2, course: 5.4 }); wall(f.at(-498.4, -13, -321.7, PI), 53, 0, 26, 4.6, { rough: 0.3 })
  // the end of the cut: two posts and a beam that carries the first lamp
  for (const [x, z, yaw] of [[-454.4, -338.9, 2.6], [-442.6, -338.4, -2.6], [-477.6, -338.6, 0.5]]) lamp(f, x, 0, z, 4.8, { yaw })
  // scaffold on the wall, and a ladder to its first floor
  { const g = f.at(-471.4, 0, -321.7, PI); scaffold(g, 0, 0, 0.15, 3, 4, { gone: (i, j) => j === 1 && i === 2 || j === 4 && i === 0 }); ladder(g, 8.6, 0, 1.0, 5.6, { tilt: 0.1 }); for (let i = 0; i < 3; i++) { block(g, 1.3 + i * 2.6, 0, 0.72, 2.36, 1.3, 1.34, { rough: i === 1 ? 1 : 0 }); block(g, 1.3 + i * 2.6 + r(-0.1, 0.1), 1.3, 0.72, 2.2, 1.12, 1.3, {}) } } }
// ---- the head of the ramp beyond the gap, the ramp, its rails
export function ramp(K) { const { x0, x1, y0, y1, z0, z1 } = RAMP, f = new Frame(K, 0, 0, 0), l = x0 - x1, a = Math.atan2(y0 - y1, l), L = hypot(l, y0 - y1), cz = (z0 + z1) / 2, wz = z1 - z0
  block(f, (GAP[0] + x0) / 2, 50, cz, GAP[0] - x0, y0 - 50 - 0.7, wz, {}); f.box('tread', (GAP[0] + x0) / 2, y0 - 0.35, cz, GAP[0] - x0, 0.7, wz, { tint: DUST, bevel: 0.06 })
  // the slope, in four great pieces, and what carries them
  const n = 5; for (let i = 0; i < n; i++) { const u = (i + 0.5) / n, x = x0 - l * u, y = y0 + (y1 - y0) * u; f.box('tread', x + sin(a) * 0.4, y - 0.4 * cos(a), cz, L / n - 0.02, 0.8, wz, { rz: a, tint: DUST, bevel: 0.05 }); f.box('chalk', x - sin(a) * -3.3, y - 3.3 * cos(a), cz + 0.05, L / n - 0.04, 5, wz - 0.4, { rz: a, tint: tone(), bevel: 0.14 }); const h = y - 50 - 3.2; if (h > 1) block(f, x, 50, cz + 0.2, l / n - 0.04, h, wz - 1.0, { rough: 1 }) }
  // rails on the outer half; a kerb between them and whoever walks
  rails(f, [x0 + 6, y0, z0 + 2.4], [x0, y0, z0 + 2.4], { w: 1.0 }); rails(f, [x0, y0, z0 + 2.4], [x1 + 0.5, y1 + 0.15, z0 + 2.4], { w: 1.0 }); for (let i = 0; i < 9; i++) { const u = (i + 0.5) / 9; if (i === 4) continue; f.box('hewn', x0 - l * u, y0 + (y1 - y0) * u + 0.12, z0 + 4.9, 3.6, 0.42, 0.42, { rz: a, tint: tone(), bevel: 0.06 }) }
  // the winch at its head; lamps beside it
  winch(f, x0 + 8.4, y0, z0 + 2.4, PI / 2, 1.35); f.tube('dark', [[x0 + 8.2, y0 + 1.0, z0 + 2.4], [x0, y0 + 0.35, z0 + 2.4]], 0.035, { n: 4 }); lamp(f, x0 + 2, y0, z1 - 0.8, 4.4, { yaw: PI }); lamp(f, x0 - l * 0.5, (y0 + y1) / 2, z1 - 0.7, 4.4, { yaw: PI }); lamp(f, x1 - 5, 51.9, z1 - 0.9, 4.4, { yaw: 2.6 })
  // the gap: down there the ledge, and blocks to climb out again
  const g = f.at((GAP[0] + GAP[1]) / 2, 52, -326.6); for (const [x, z, h, s] of []) block(g, x, -1, z, s, h + 1, s, { rough: 1, ry: r(-0.08, 0.08) }) }
// ---- the face in the north wall. The half in the sun is done and asleep, the other still blocks, with ladders and lamps on them
export function face(K) { const f = new Frame(K, FACE.x, FACE.y, FACE.z, 0.2), { w, h } = FACE; const SD = NOW.side; visage(f, w, h, SD, { base: 0.3 }); roughface(f, w, h, -SD, 5.2, (F, x, y, d, a, b) => block(F, x, y, d / 2 - 1, a - 0.03, b - 0.03, d + 2, { rough: r() < 0.45 ? 1 : 0, bevel: 0.14 }), gone); hole(K, f)
  // stone round it, sawn: shoulders of the mountain that were left standing
  for (const q of [-1, 1]) { let y = -4; for (const [a, b, d] of [[7.5, 22, 15], [6.6, 24, 11], [7.6, 20, 7]]) { block(f, q * (w + a / 2 + 0.2), y, d / 2 - 3, a, b, d + 6, {}); y += b } } block(f, 0, h - 1, 1, w * 1.7, 7, 12, { rough: 1 }); block(f, 5, h + 6, 0, w * 1.0, 6, 10, {})
  // they stand on the brow and at the cheek and cut
  if (!giant()) scaffold(f.at(SD < 0 ? 4.2 : -12, h * 0.40, w * 0.86, 0), 0, 0, 0, 3, 4, { gone: (i, j) => (i + j * 2) % 5 === 0 }); if (!giant()) ladder(f, -SD * 9.5, 0, w * 0.92, h * 0.4, { tilt: 0.05 })
  for (const [x, y, z] of [[3, h * 0.72, w * 0.76], [12, h * 0.56, w * 0.80], [-9, h * 0.77, w * 0.70], [6, h * 0.2, w * 0.86]]) { if (giant() && x > 0 && y > h * 0.3) continue; const X = -SD * x; f.tube('plain', [[X, y, z - 3], [X, y + 0.8, z], [X, y + 0.8, z + 1.6]], 0.09, { tint: IRON, n: 5, air: 1 }); f.lamp(X, y + 0.2, z + 1.6, 0.42, '#ffb25a') }
  // three rafts with great lamps that shine up at it all night
  for (const [x, z, R, a] of [[-15, 45, 62, 0.2], [13, 43, 46, -0.25], [-1, 52, 70, 0]]) { const g = f.at(x, POOL - FACE.y, z, a); g.box('bark', 0, 0.12, 0, 4.4, 0.36, 3.4, { tint: [1, 0.86, 0.72], bevel: 0.05 }); for (const q of [-1, 1]) g.tube('plain', [[-2.4, -0.1, q * 1.3], [2.4, -0.1, q * 1.3]], 0.34, { tint: RUST, n: 10 }); g.tube('plain', [[0, 0.3, 0.2], [0, 1.4, 0.2]], 0.12, { tint: IRON, n: 7 }).tube('plain', [[0, 1.3, 0.5], [0, 1.9, -0.5]], (u) => 0.5 + 0.45 * u, { tint: IRON, n: 14 }).ball('glow', 0, 1.92, -0.52, 0.72, { tint: [1, 0.62, 0.28], sq: 0.9, n: 12, air: 1 }); g.light(0, 2.2, -0.8, '#ffb25a'); S.floods.push([...g.p(0, 2.2, -1.2), R]) } }
// ---- where stones lie that will get up: [x, z, size]. The page moves them
export function stones(K) { const C = cos(CUT.a), D = sin(CUT.a), free = (x, z) => { const X = x - CUT.x, Z = z - CUT.z0, a = X * C - Z * D, b = X * D + Z * C; return [[8.8, 3.6, 7], [-9.4, 2.8, 7], [11.5, 9.6, 5], [-12.4, 7.2, 5], [-10.4, 16.5, 5.4], [8.6, 20.5, 5], [-9.2, 29.5, 5], [10.6, 31, 4], [5.2, 27.4, 1.6], [-6.2, 21.6, 1.6], [5.4, 13.2, 1.6], [-6.4, 8.6, 1.6]].every(([p, q, R]) => hypot(a - p, b - q) > R) }, out = [], put = (x, z, s, y) => out.push([x, y ?? K.land.at(x, z), z, s, r(0, 6.28), r()]); for (let i = 0; i < 60 && out.length < 15; i++) { const z = r(-281, -246), x = r(-470, -426), d = road(x, z); if (d < 4.4 || d > 11 || !free(x, z) || out.some((q) => hypot(q[0] - x, q[2] - z) < 2.6)) continue; put(x, z, r(0.55, 1.15)) }
  for (const [x, z, s] of [[-451.6, -300, 0.6], [-455.4, -312, 0.75], [-463, -318, 0.5], [-466, -329, 0.9], [-470, -331, 0.7], [-456.5, -333, 1.0], [-460, -336.5, 0.6], [-449, -327, 0.8], [-474, -333.6, 1.0], [-492, -327, 0.7], [-494.5, -329, 0.9]]) put(x, z, s, CUT.y); for (const [x, z, s] of [[-545, -329, 1.1], [-548, -334, 0.8], [-551, -327, 1.2], [-556, -332, 0.7], [-470, -342, 0.9]]) put(x, z, s, 52)
  // some know the way. One runs ahead to the balcony and looks round for whoever follows, one hops down the stairs, four come running from where the Mason works: [.., path, comes one so near, away from him]
  const W = (a, b) => [CUT.x + a * C + b * D, CUT.z0 - a * D + b * C], run = (P, s, near, flee) => { const [x, z] = P[0]; out.push([x, K.land.at(x, z), z, s, atan2(P[1][0] - x, P[1][1] - z) + (flee ? 0 : PI), 0.2 + r(0, 0.2), P.slice(1), near, flee]) }
  run([W(2.0, 21), W(2.2, 10), W(2.2, -4), W(2.2, -22), W(2.0, -41), [-461.5, -332], [-465, -338.3]], 1.05, 8); run([[-578.6, -342.6], [-578, -347.4], [-572, -347.4], [-544, -347.4], [-538.5, -350]], 0.8, 9); for (const [i, s] of [[-1.5, 0.9], [-0.5, 0.65], [0.6, 1.1], [1.6, 0.75]]) run([[-389.6 + i * 2.6, -297 - (i * i) % 1.7 * 2], [-391.5 + i * 2.4, -311], [-400 + i * 2.6, -330], [-410 + i * 2.2, -350], [-414 + i * 2.6, -361 - i]], s, 27, 1); return out }
void DUST; void SHADE; void RUST; void K2; void ROPE; void pick; void max; void min; void abs; void atan2; void CHALK
