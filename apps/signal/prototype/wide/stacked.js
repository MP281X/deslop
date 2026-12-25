// The city somebody stacked from blocks, too high, and it leans. Its rule is balance
import { seed } from './kit.js'
import { blockSheet, plankSheet, endSheet, blockArt } from './stacked-sheet.js'
import { cut, town, SQ, STAGE, PLUMB } from './stacked-land.js'
import { square } from './stacked-square.js'
import { street } from './stacked-street.js'
import { city } from './stacked-live.js'
import { yard } from './stacked-yard.js'
import { nest, NEST, LACQUER } from './stacked-nest.js'
import { giants } from './stacked-giants.js'
export default {
  name: 'stacked', at: [194, -390], reach: 175, town, sunny: (x, z) => (Math.abs(x - 194) < 50 && z > -500 && z < -270 ? 1 : 0),
  kinds: { sart: { sheet: blockArt, big: 1 }, slit: { sheet: blockArt, glow: 1, big: 1 }, block: { sheet: blockSheet }, splank: { sheet: plankSheet }, send: { sheet: endSheet, floor: 1 } },
  ground: cut, stage: STAGE, see: [[306, 131, 296], [130, 40, -190]], build(K) { seed(34); const s = square(K); seed(35); const t = street(K); seed(36); giants(K); seed(37); yard(K); seed(38); nest(K); return { ...s, ...t, stage: STAGE, plumb: PLUMB } }, live(A, D) { (A.things.twos ??= []).push([NEST.x - Math.cos(NEST.ry) * 2.1, 35.1, NEST.z + Math.sin(NEST.ry) * 2.1, NEST.ry + Math.PI / 2, NEST.y]); (A.things.slick ??= []).push(LACQUER); city(A, D) } }
void SQ
