// Lost luggage that nobody fetched, hung out of reach: a crane on the clock tower holds a goods wagon more than five metres over the square, half of its floor a hatch that hangs open. Warm wind carries gliders everywhere here, so the only way in is from below: folded hands of a friend. One alone sees the chest through the bars
import { Frame, beam, suitcase, globe, strut, YEL, IRON, K2, BONE, RED, WOOD } from './station-kit.js'
import { GATE, PI } from './station-land.js'
const X = 465, Z = -83.5, G = GATE - 0.14, Y = G + 5.6, W = 3.2, D = 2.8, E = -0.1, TOP = 3.2 // half width, half depth, where the floor ends and the hatch begins, height
export const CRADLE = { x: X, z: Z + (E - D) / 2, y: Y }
export function cradle(K) { const f = new Frame(K, X, Y, Z)
  // the half floor, its edge yellow; the hatch's two leaves hang down at the sides
  f.box('rwiron', 0, -0.1, (E - D) / 2, 2 * W, 0.2, E + D, { tint: IRON, bevel: 0.02 }).box('plain', 0, -0.1, E + 0.03, 2 * W - 0.3, 0.26, 0.1, { tint: YEL, bevel: 0.02, air: 1 }); for (const s of [-1, 1]) f.box('plain', s * (W - 0.12), -0.62, (E + D) / 2, 0.08, 1.1, D - E - 0.3, { tint: WOOD, bevel: 0.02, air: 1 })
  // boards at the back and the sides, iron bars in front; a round tin roof
  for (const [x, z, w, d] of [[0, -D - 0.2, 2 * W + 0.8, 0.5], [-W - 0.2, 0, 0.5, 2 * D], [W + 0.2, 0, 0.5, 2 * D]]) { f.box('plain', x, TOP / 2 - 0.1, z, w, TOP + 0.2, d, { tint: WOOD, bevel: 0.02 }); for (const y of [-0.06, 0.8, 1.6, 2.4, TOP - 0.12]) f.box('plain', x, y, z, w + 0.05, y > 0 && y < 3 ? 0.05 : 0.24, d + 0.07, { tint: y > 0 && y < 3 ? K2 : IRON, bevel: 0.01, air: 1 }) }
  f.solid(0, TOP / 2 - 0.1, D + 0.2, 2 * W + 0.8, TOP + 0.2, 0.5); for (let i = 0; i <= 12; i++) f.box('plain', -W + i * W / 6, TOP / 2, D + 0.2, 0.09, TOP, 0.4, { tint: K2, bevel: 0.01, air: 1 }); for (const y of [-0.06, 1.05, TOP - 0.12]) f.box('plain', 0, y, D + 0.2, 2 * W + 0.5, y === 1.05 ? 0.10 : 0.26, 0.54, { tint: y === 1.05 ? YEL : IRON, bevel: 0.02, air: 1 })
  for (const s of [-1, 1]) for (const t of [-1, 1]) f.box('plain', s * (W + 0.36), TOP / 2 - 0.05, t * (D + 0.36), 0.26, TOP + 0.3, 0.26, { tint: YEL, bevel: 0.03, air: 1 })
  for (const [x, w, y, q] of [[-W * 0.86, W * 0.72, 0.13, 0.34], [0, W * 1.08, 0.48, 0], [W * 0.86, W * 0.72, 0.13, -0.34]]) f.box('rwiron', x, TOP + y, 0, w, 0.16, 2 * D + 1.4, { rz: q, tint: RED, bevel: 0.03 })
  // the crane: an arm out of the tower, a wheel, the rope and what it splits into
  const J = 6.9, T = -100.2 - Z; for (const a of [-1, 1]) for (const b of [-1, 1]) strut(f, [a * (W - 0.2), TOP + 0.1, b * (D - 0.2)], [0, 5.6, 0], 0.035, { tint: K2, n: 4 }); beam(f, [0, J, T], [0, J, 1.0], 0.42, 0.5); beam(f, [0, J - 0.05, T + 6.5], [0, J - 4.2, T], 0.26, 0.26, { air: 1 }); f.box('plain', 0, J, 1.05, 0.62, 0.7, 0.2, { tint: YEL, bevel: 0.04, air: 1 }).tube('plain', [[-0.13, J - 0.35, 0], [0.13, J - 0.35, 0]], 0.36, { tint: YEL, n: 14, air: 1 }); strut(f, [0, J - 0.4, 0], [0, 5.55, 0], 0.05, { tint: K2, n: 6 })
  // what nobody fetched, and the chest among it
  suitcase(f, -2.0, 0, -2.45, 1.5, 0.1, RED, { flat: 0 }); suitcase(f, 1.9, 0, -2.4, 1.7, -0.12, BONE, { flat: 0 }); globe(f, 0, 2.3, -0.9, 0.24, { light: 1 }); f.tube('plain', [[0, 2.6, -0.9], [0, TOP, -0.9]], 0.02, { tint: K2, n: 4, air: 1, line: false }); K.chests.push([X, Y, Z - 2.15, 0])
  // on the ground: mind the load overhead
  const g = new Frame(K, X, G, Z); for (const s of [-1, 1]) g.box('plain', 0, 0.02, s * D, 2 * W, 0.03, 0.16, { tint: YEL, air: 1, bare: 1 }).box('plain', s * W, 0.02, 0, 0.16, 0.03, 2 * D, { tint: YEL, air: 1, bare: 1 }) }
// where a friend stands with folded hands: under the hatch
export const TWO = [X, G, Z + 1.7, PI, Y]
