// What stands about outside the hall is dealt anew in every run (dice.js): about half of the measured places get something, each time something else. In the land as drawn (number 0) they stay empty.
// Every place is level, off the way, the rails and the toy line, and leaves more than 3.5 m to walk round it (spots.mjs)
import { r, pick, seed } from './kit.js'
import { die, free, RUN } from './dice.js'
import { Frame, suitcase, luggage, lampPost, globe, strut, YEL, IRON, K2, BONE, CREAM, RED, WOOD, DARKW } from './station-kit.js'
import { cart } from './station-platform.js'
const { PI, sin, cos } = Math
export const PLACES = [[458, -93], [458, -66], [485, -58.5], [498.5, -63], [492.5, -271.5], [506, -270], [497, -291], [519.5, -295.5], [527, -280.5], [548, -183]]
const wheels = (f, x, z) => { for (const s of [-1, 1]) f.tube('plain', [[x + s * 0.78, 0.55, z], [x + s * 0.9, 0.55, z]], 0.55, { tint: K2, n: 16 }).tube('plain', [[x + s * 0.76, 0.55, z], [x + s * 0.92, 0.55, z]], 0.38, { tint: IRON, n: 14, air: 1 }); f.tube('plain', [[x - 0.8, 0.55, z], [x + 0.8, 0.55, z]], 0.09, { tint: YEL, n: 8, air: 1 }) }
const THINGS = [
  // a goods van without wheels, its door open: something lies in it, one stands well on its roof
  (f) => { const c = pick([RED, YEL, [0.36, 0.52, 0.80]]); f.box('plain', 0, 0.2, 0, 4.6, 0.4, 2.6, { tint: K2, bevel: 0.04 }).box('plain', 0, 1.7, -1.2, 4.6, 2.6, 0.2, { tint: c, bevel: 0.03 }); for (const s of [-1, 1]) f.box('plain', s * 2.2, 1.7, 0, 0.2, 2.6, 2.6, { tint: c, bevel: 0.03 }).box('plain', s * 1.62, 1.7, 1.2, 1.3, 2.6, 0.2, { tint: c, bevel: 0.03 }).box('plain', s * 2.24, 1.7, 1.24, 0.24, 2.7, 0.24, { tint: K2, bevel: 0.03, air: 1 }); f.box('plain', 0, 3.14, 0, 5.0, 0.28, 3.0, { tint: BONE, bevel: 0.08 }); suitcase(f, -1.1, 0.4, -0.5, 1.5, 0.2); suitcase(f, 0.4, 0.4, -0.7, 1.2, -0.3) },
  // sleepers laid crosswise, like steps
  (f) => { for (const [n, y, w] of [[7, 0, 3.4], [5, 0.62, 3.4], [3, 1.24, 3.4]]) for (let i = 0; i < n; i++) f.box('plain', (i - 3) * 0.62, y + 0.16, 0, 0.5, 0.3, w, { tint: DARKW.map((v) => v * r(0.85, 1.1)), bevel: 0.03, ry: r(-0.03, 0.03) }).box('plain', (i - 3) * 0.62, y + 0.46, 0, 0.5, 0.3, w - 0.3, { tint: DARKW.map((v) => v * r(0.85, 1.1)), bevel: 0.03 }) },
  // sets of wheels waiting on a piece of rail
  (f) => { for (const s of [-0.72, 0.72]) f.box('plain', s, 0.06, 0, 0.14, 0.14, 5.0, { tint: [0.8, 0.78, 0.88], bevel: 0.02, air: 1 }); for (const z of [-1.7, -0.4, 0.9]) wheels(f, 0, z) },
  // coal behind boards
  (f) => { for (const [x, z, w, d] of [[0, -1.8, 4.4, 0.2], [-2.1, 0, 0.2, 3.6], [2.1, 0, 0.2, 3.6]]) f.box('plain', x, 0.55, z, w, 1.1, d, { tint: WOOD, bevel: 0.03 }); f.tube('plain', [[0, 0, 0], [0, 0.7, -0.1], [0, 1.4, -0.2], [0, 1.75, -0.25]], (u) => [1.9, 1.35, 0.65, 0.1][Math.round(u * 3)], { tint: [0.14, 0.12, 0.17], n: 9 }) },
  // a signal that lies in wait for its mast: two arms, a lamp
  (f) => { f.box('plain', 0, 0.2, 0, 1.2, 0.4, 1.2, { tint: BONE, bevel: 0.05 }).tube('plain', [[0, 0.4, 0], [0, 7.2, 0]], 0.17, { tint: IRON, n: 9 }).tube('plain', [[0, 0.5, 0], [0, 2.4, 0]], 0.22, { tint: YEL, n: 9, air: 1 }); for (const [y, a] of [[6.6, r(0, 0.7)], [5.2, r(-0.6, 0.6)]]) f.box('plain', 0.85, y + a * 0.6, 0.24, 1.7, 0.34, 0.07, { rz: a * 0.8, tint: YEL, bevel: 0.02, air: 1 }); globe(f, -0.45, 6.6, 0.1, 0.24, { light: 1 }) },
  // the luggage of a whole family, and the cart that never came back for it
  (f) => { luggage(f, -1.0, -0.6, 6, r(0, 6)); luggage(f, 1.3, 0.5, 5, r(0, 6)); cart(f, -0.3, 1.7, r(-0.3, 0.3)) },
  // a pillar with pictures
  (f) => { f.tube('plain', [[0, 0, 0], [0, 0.35, 0]], 1.05, { tint: BONE, n: 18 }).tube('plain', [[0, 0.35, 0], [0, 3.3, 0]], 0.86, { tint: CREAM, n: 18 }).tube('plain', [[0, 3.3, 0], [0, 3.5, 0], [0, 3.9, 0], [0, 4.2, 0]], (u) => [1.1, 1.1, 0.6, 0.06][Math.round(u * 3)], { tint: YEL, n: 18 }); for (let i = 0; i < 3; i++) { const a = i / 3 * 2 * PI; f.at(sin(a) * 0.89, 0, cos(a) * 0.89, a).art(['wheels', 'sunrise', 'baton'][i], 0, 1.85, 0.03, 1.3, 1.95, { pen: 0.6 }) } },
  // three lamps that were to be put up
  (f) => { lampPost(f, 0, 0, 4.8); for (const s of [-1, 1]) strut(f, [s * 1.4, 0.16, -1.8], [s * 1.2, 0.16, 1.8], 0.12, { tint: IRON, n: 8 }); f.box('plain', 0, 0.1, -1.5, 3.2, 0.2, 0.3, { tint: WOOD, bevel: 0.03 }).box('plain', 0, 0.1, 1.5, 3.2, 0.2, 0.3, { tint: WOOD, bevel: 0.03 }) },
]
export function dealtYard(K) { if (!RUN.n) return; let k = Math.floor(die('station yard first') * THINGS.length); PLACES.forEach(([x, z], i) => { if (die('station yard', i) < 0.45) return; seed(free(6100 + i)); const f = new Frame(K, x, K.land.at(x, z), z, die('station yard', i, 1) * 2 * PI); k = (k + 1 + Math.floor(die('station yard', i, 2) * 3)) % THINGS.length; THINGS[k](f) }) }
