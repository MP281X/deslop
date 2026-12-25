// The folded city: streets bent like paper. A yard whose street goes on up the wall, red doors that lead elsewhere, and a square at the bottom of the fold with the city closing above it like a hand
import { seed } from './kit.js'
import { RUN, free } from './dice.js'
import { foldArt, foldPaper, foldTiles, foldMap } from './folded-sheet.js'
import { STAGE, YARD, FALL, cut, town } from './folded-land.js'
import { hang, fall } from './folded-fall.js'
import './folded-run.js'
import { yard } from './folded-yard.js'
import { hand } from './folded-hand.js'
import { way, vent } from './folded-way.js'
import { airs } from './roofs-live.js'
import { side } from './folded-kit.js'
import { edge } from './folded-edge.js'
import { net } from './folded-net.js'
import { nest, hands, wet } from './folded-two.js'
import { doors, his } from './folded-live.js'
import { voice } from './folded-sound.js'
export default {
  name: 'folded', at: [110, -60], reach: 150, town, sunny: (x, z) => (Math.abs(x - 116) < 60 && z > -130 && z < 80 ? 1 : 0),
  stage: STAGE, see: [[306, 131, 296], [62, 62, 240]],
  kinds: { fart: { sheet: foldArt }, flit: { sheet: foldArt, glow: 1 }, fpap: { sheet: foldPaper }, fscale: { sheet: foldTiles }, fmap: { sheet: foldMap }, flag: { sheet: 'pave' } },
  ground: cut,
  build(K) { seed(35); const y = yard(K), w = way(K), h = hand(K); if (RUN.n) seed(free(36)); edge(K); if (FALL.on) { hang(K); vent(K, FALL.x, FALL.y, FALL.z - 4, 13) } nest(K); vent(K, 121.5, YARD.y, 66, 34); K.floor(STAGE.x - 22, STAGE.z - 22, STAGE.x + 22, STAGE.z + 22, STAGE.y); K.spot({ x: STAGE.x, y: STAGE.y, z: STAGE.z, R: STAGE.r, boss: 1 }); return { gates: [...y.gates, ...w.gates, { a: side(w.home), b: side(y.home), w: 2.4, h: 3.3 }, ...net(K)], doors: h.doors, folk: [...y.folk, ...w.folk] } },
  live(A, D) { (A.things.twos ??= []).push(hands); (A.things.slick ??= []).push(wet); A.things.doorman = { stage: STAGE, doors: his(A, D.doors, D.gates), works: [[90, 98.7, -12.4], [109, 98.7, -12.4]] }; doors(A, D.gates); if (FALL.on) fall(A); voice(A, D.gates, [116, STAGE.y, -30]); A.things.folk = { ...A.things.folk, folded: D.folk.map(([a, b, up]) => ({ who: 'fold', walk: [a, b], up })), folded_: [{ who: 'birds', x: 109, y: 38.05, z: 58, n: 5 }, { who: 'birds', x: 116.5, y: 46.05, z: -36.5, n: 4 }, { who: 'birds', x: 100, y: 98.64, z: -15.5, n: 5, r: 2 }, { who: 'cat', x: 183.5, y: 66.05, z: -40, yaw: -1.2 }, { who: 'cat', x: 107.9, y: 60.05, z: 14.5, yaw: 0.6 }, { who: 'tin', x: 88, y: 46.05, z: -54 }] }; airs(A, A.things.winds.filter(([x, z]) => Math.hypot(x - 116, z) < 90)) } }
