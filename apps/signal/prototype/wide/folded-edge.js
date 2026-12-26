// Where the city begins: between the last red roofs and the yard the land turns to paper bit by bit. A tree or two, a corner of the road that comes up, a house nobody has unfolded yet
import { r, pick } from './kit.js'
import { Fold, house, lampPost, tree, BLUE, DEEP, PALE, BONE, WHITE, K2, PI } from './folded-kit.js'
import { bigCrane, arrow } from './folded-yard.js'
import { EDGE, SKY, FALL, STAGE } from './folded-land.js'
import { sheet, rows } from './folded-hand.js'
import { RUN } from './dice.js'
import { boat, bale } from './folded-things.js'
export const edge = (K) => { const n0 = K.casters.length, on = (x, z, a = 0) => Fold.put(K, x, K.land.at(x, z), z, a), [T, H] = EDGE
  for (const [x, z, k] of T) tree(on(x, z), 0, 0, k, { box: 0, tint: pick([WHITE, WHITE, PALE, BONE]) })
  for (const [x, z, a, w, d, h, roof] of H) house(on(x, z, a), w, d, h, { roof, deep: RUN.n ? 4 : 2.4, c: pick([BLUE, DEEP]) })
  // the road's own paving, one corner of it up
  // pieces of the city that hang in the sky, upside down, their lamps lit
  for (const [x, z, up, a, w, l] of SKY) { const f = Fold.put(K, x, K.land.at(x, z) + up, z, a, 0.08, PI + 0.07).at(0, 0, l / 2); sheet(f, w, l, { road: 2.2 }); rows(f, w, l, { road: 2.2, h: [4, 7.5] }); lampPost(f, -2, -l * 0.3, 4.4, 0); lampPost(f, 2, -l * 0.7, 4.4, PI) }
  for (const [x, z, a, k] of [[106.5, 80, 0.2, 5], [118.6, 84, 2.4, 4.4], [104.6, 101, 0.9, 3.6], [101.5, 128, -0.4, 2.8]].filter((q) => !FALL.on || q[1] < 82)) on(x, z, a).slab('flag', [[-k * 0.8, 0.06, k * 0.5], [k * 0.7, 0.06, k * 0.5], [k * 0.5, k * 0.42, -k * 0.42], [-k * 0.8, 0.06, -k * 0.5]], 0.3, { back: 'fmap', bt: WHITE, tint: [1.02, 1, 0.95] })
  for (let i = 0; i < 7; i++) { const u = i / 6, x = 111.5 - u * 11, z = 79 + u * 62; arrow(on(x, z, -0.16), 0, 0.05, 0, 1.1 - u * 0.45) }
  // the sign of the folder: a crane on a post, a boat at its foot
  if (!FALL.on) { const f = on(118.5, 96, -0.7); f.box('fpap', 0, 0.3, 0, 1.4, 0.8, 1.4, { tint: BONE, bevel: 0.05 }).box('plain', 0, 2.2, 0, 0.2, 3.6, 0.2, { tint: K2, bevel: 0.02 }); bigCrane(f.at(0, 3.9, 0), 2.2); boat(f, 1.6, 1.2, 0.6); bale(f, -1.4, 0.9, { n: 3 }) }
  lampPost(on(105.8, 88), 0, 0, 4.4, 0); if (!FALL.on) lampPost(on(108.6, 112), 0, 0, 4.2, 0); lampPost(on(97, 140), 0, 0, 4.0, 0)
  for (let i = 0; i < 60; i++) { const x = r(86, 134), z = 76 + r() * r() * 90, f = on(x, z), a = r(0, 6), k = r(0.05, 0.13), c = Math.cos(a) * k, q = Math.sin(a) * k; f.face('plain', [[-c, 0.05, -q], [q, 0.1, -c], [c, 0.05, q]], null, { tint: pick([WHITE, WHITE, PALE, BLUE]), both: 1, pen: 0.4 }) }
  K.casters.length = n0; for (const [x, z, , w, d, h] of H) K.cast(x, z, w / 2, d / 2, K.land.at(x, z) + h, 0) }
void [PI, STAGE]
