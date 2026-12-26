// Red doors all over the land. One in each region, a little off the way, nothing points at it; each opens on another region. They come in pairs: what you see through it is where you come out
import { DOOR } from './roofs-land.js'
import { RUN, die, dealt } from './dice.js'
import { Fold, gate, side } from './folded-kit.js'
const PI = Math.PI, W = 3.0, H = 4.2
// x, z, the way it looks (0 is south, PI/2 east), and y where a floor lies over the ground
export const NET = [
  [[130, 28, PI - 0.3], [94, -662, PI / 2]], // behind the houses east of the road  <> on the shelf in the north, at the rock
  [[-234.5, 233, 2.36, 35.35], [468, -330, 0.48, 39.23]], // the east end of the gardens' terrace, over the lake  <> below the station's yard, under the great clock
  [[178, -356, 3.5, 41.5], [-92, 308, 0]], // behind the baker in the stacked city  <> on the meadow behind the hill
  [DOOR, [-573, -280.5, 2.36, 96]], // a small square with one old tree on the red roofs  <> the third step of the white quarry's pit, across from the sleeping face
]
// which door belongs to which: dealt anew in every run
const DRAWN = NET.map((P) => [...P]); dealt(() => { const L = DRAWN.flat(); if (RUN.n) for (let i = 7; i > 0; i--) { const j = Math.floor(die('red doors', i) * (i + 1));[L[i], L[j]] = [L[j], L[i]] } DRAWN.forEach((_, i) => { NET[i] = [L[2 * i], L[2 * i + 1]] }) })
export const net = (K) => NET.map((P, i) => { const [a, b] = P.map(([x, z, yaw, y = K.land.at(x, z) + 0.05], j) => side(gate(Fold.put(K, x, y, z, yaw), W, H, { q: (i + j) % 2 ? 1 : -1 }))); return { a, b, w: W, h: H } })
