// The red roofs: a town that climbs from the street on the path up to the Understudy's stage. Terraces like steps of a theatre, the lanes between them
import { r, pick, seed } from './kit.js'
import { artSheet, tileSheet, stoneSheet, plasterSheet, boardSheet } from './roofs-sheet.js'
import { Frame, BONE } from './roofs-kit.js'
import { steps } from './roofs-steps.js'
import { dancer, cloth, swing, walker, airs, canal, kites } from './roofs-live.js'
import { market } from './roofs-market.js'
import { rows } from './roofs-rows.js'
import { corners, fill, lifts } from './roofs-corners.js'
import { KITES } from './roofs-yards.js'
import { wayside } from './roofs-wayside.js'
import { heart, STAGE } from './roofs-heart.js'
import { teahouse, deck, TWO, SLICK } from './roofs-two.js'
import { RUN } from './dice.js'
import { drifts, snowfall } from './roofs-snow.js'
import { gates, finds } from './roofs-gates.js'
import { season, leaffall } from './roofs-season.js'
import { AXIS, cut, terraces, inside, unwarp, ALONE } from './roofs-land.js'
// hollows under the first stair that one could fall into: filled, last of all, so that nothing else moves
const HOLLOW = [[86.8, 59.5, 300.6, 1.7, 4.3, 5.0], [83.6, 59.5, 300.55, 4.9, 1.9, 4.9], [91.5, 59.5, 289.9, 3.9, 4.9, 2.9]]
export default {
  name: 'roofs', at: [214, 290], reach: 200,
  town: (x, z) => x > 66 && x < 420 && Math.abs(z - AXIS) < 175 && (inside(...unwarp(x, z)) || ALONE.some((o) => Math.hypot(o.x - x, o.z - z) < 8)),
  sunny: (x, z) => (Math.abs(z - AXIS) < 60 && (x > 76 && x < 206 || x > 300 && x < 350) || Math.abs(z - AXIS + 4) < 28 && x > 76 && x < 350 ? 1 : 0),
  stage: { x: STAGE.x, y: STAGE.y, z: STAGE.z, r: 18 }, see: [[66, 62, 300]],
  kinds: { art: { sheet: artSheet }, paper: { sheet: artSheet, glow: 1 }, tiles: { sheet: tileSheet }, flag: { sheet: 'pave' }, stone: { sheet: stoneSheet }, plaster: { sheet: plasterSheet }, boards: { sheet: boardSheet } },
  ground: cut,
  build(K) { seed(41); const f = new Frame(K, 60, 60, 300) // the street's own zero
    const { dancer: d } = steps(K, f); f.box('wall', 36.4, 3.9, -2.5, 5.2, 7.5, 36.6, { tint: BONE, bare: 1 }); f.box('flag', 38.2, 7.95, -2.5, 9.6, 0.6, 37, { tint: [1.04, 1, 0.92], bevel: 0.04 }).box('wall', 33.6, 5.5, -13, 0.5, 5, 16, { tint: BONE, bevel: 0.06 }).box('wall', 33.6, 5.5, 9.3, 0.5, 5, 12, { tint: BONE, bevel: 0.06 })
    market(K, f); terraces(K); rows(K); wayside(K); corners(K); const h = heart(K); fill(K); lifts(K); teahouse(K); deck(K); gates(K); finds(K); season(K, f); if (RUN.event === 'snow') drifts(K); for (const [x, y, z, w, h, d] of HOLLOW) new Frame(K, x, y, z).box('plaster', 0, h / 2, 0, w, h, d, { tint: BONE, bevel: 0.04 }); K.understudy = { works: h.works, flight: h.flight, stage: STAGE, lamps: h.lamps }; return { ...h, kites: KITES, dancer: { at: [d.x, d.y, d.z], ry: d.ry } } },
  live(A, D) { // the sweeper whose shadow dances: dry floor in full sun, each about ten metres after a corner
    A.things.folk = { ...A.things.folk, roofs_: [{ who: 'cat', x: 119, y: 80.3, z: 273.5, yaw: 0 }, { who: 'cat', x: 227.6, y: 94.54, z: 268, yaw: -1.8 }, { who: 'birds', x: 113, y: 68.2, z: 304.5 }, { who: 'birds', x: 200, y: 85, z: 274 }, { who: 'tin', x: 80, y: 59.95, z: 268 }], roofs2: [{ who: 'light', x: 189.6, y: 82, z: 288, walk: [[189.6, 287], [189.6, 295.5]] }, { who: 'light', x: 319, y: 123, z: 322.5, walk: [[319, 325], [319, 319]] }], roofs: [{ who: 'roof', x: 100, y: 68.3, z: 304, walk: [[100, 304], [100, 308.5]] }, { who: 'roof', x: 107, y: 68.2, z: 267.5, walk: [[107, 267.5], [107, 264.5]], sees: [112.5, 70.4, 268] }, { who: 'roof', x: 213, y: 92.9, z: 295.5, walk: [[213, 295.5], [211.5, 295.5]] }] }
    dancer(A, new Frame(null, ...D.dancer.at, D.dancer.ry)); cloth(A, D.cloth, this.stage); swing(A, D.swing); walker(A, D.walker); airs(A, A.things.winds.filter(([x, z, R]) => R < 6 && x > 40 && x < 360 && Math.abs(z - AXIS) < 150)); canal(A); kites(A, D.kites); (A.things.twos ??= []).push(TWO); (A.things.slick ??= []).push(SLICK); if (RUN.event === 'snow') snowfall(A); else leaffall(A) } }
