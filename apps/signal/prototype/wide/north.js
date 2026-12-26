// The north: the great mask in a lake of ink, and the white sheet it holds over the edge of the cliff. Here a run ends
import { r, seed } from './kit.js'
import { STAGE, LAKE, WINDS, SCREENS, STEPS, WATCHERS, shore, on } from './north-places.js'
import { SOLIDS } from './north-tear.js'
import { hyp, ss, lerp } from './land.js'
import { city as live } from './north-live.js'
const BONE = [1, 0.97, 0.90], BLACK = [0.17, 0.15, 0.22]
export default {
  name: 'north', at: [-20, -720], reach: 230, stage: { ...STAGE, r: 22 }, see: [[306, 131, 296]],
  town: (x, z) => z < -630 && shore(x, z) < 1 || on(x, z, 9), sunny: (x, z) => (on(x, z, 14) ? 1 : 0),
  ground(L) { const { N, s, H } = L; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const X = i * s - 800, Z = j * s - 800, k = j * N + i; if (Math.abs(X + 20) > 190 || Z > -540) continue
    // the lake lies level, its shore a little higher than the ink, wherever the land was lower
    if (Z < -600) { const q = shore(X, Z); if (q < 26) { const e = LAKE.y + 0.5 * ss(0.5, 5, q), h = H[k]; H[k] = q < 1 ? LAKE.y : lerp(e, h, ss(h < e ? 9 : 3, 26, q)) } }
    // the nose of rock that carries the sheet, and air on its three sides
    // it fills the sheet to its edge, there it breaks off, so that whoever climbs up comes over the hanging edge and never under it
    const e = hyp(Math.max(0, Math.abs(X - STAGE.x) - 20), Math.max(0, Z - STAGE.z - 20)) - 2; if (Z > -634 && Math.abs(X - STAGE.x) < 70) { const face = e < -1 ? STAGE.y - 1.3 : e < 1 ? STAGE.y - 9.5 : lerp(STAGE.y - 24, 62, ss(2, 15, e)), cut = ss(-634, -622, Z) * ss(66, 44, Math.abs(X - STAGE.x)); H[k] = e < 1 ? (Z > -630 ? face : Math.min(H[k], face)) : lerp(H[k], Math.min(H[k], face), cut) } } },
  build(K) { seed(31); const L = K.land, W = K.p('wall'), P = K.p('plain'), D = K.p('dark'), { x, y, z, w, d } = STAGE
    // two black blocks beside the mask, they belong to its outline from afar; stones that stick out of the ink
    W.box(-148, LAKE.y + 34, -738, 62, 84, 44, { rz: 0.16, ry: 0.2, tint: BLACK, bevel: 1.6 }).box(114, LAKE.y + 22, -740, 66, 62, 48, { rz: -0.24, ry: -0.25, tint: BLACK, bevel: 1.6 })
    for (let i = 0; i < 16; i++) { const a = i % 2 ? 1 : -1, X = -20 + a * r(50, 100), Z = r(-722, -656), h = r(4, 17); W.box(X, LAKE.y + h / 2 - 2, Z, r(2.4, 5), h, r(2.4, 5), { ry: r(0, 3), rz: r(-0.25, 0.25), rx: r(-0.2, 0.2), tint: BLACK, bevel: 0.4 }) }
    // the way through the ink: broken plates of bone, and the stakes of those who came before
    for (const [X, Z, l, ry, up] of STEPS) { P.box(X, LAKE.y + up - 0.6, Z, l, 1.2, l * 0.72, { ry, rz: 0.02, tint: BONE, bevel: 0.16 }); if (up < 0.5) P.box(X + l * 0.62, LAKE.y + 0.05, Z - l * 0.45, l * 0.3, 0.5, l * 0.24, { ry: ry + 0.7, rz: 0.1, tint: BONE, bevel: 0.08 }) }
    for (const [X, Z, h, lean] of WATCHERS) W.box(X, LAKE.y + h / 2 - 0.6, Z, 0.34, h + 1.2, 0.34, { rz: lean, ry: 0.4, tint: BLACK, bevel: 0.06 })
    // what one stands on, without a picture: five pieces of paper, so that a corner can be torn away. The fingers move, they are in north-hands.js
    for (const s of SOLIDS) K.solid(s.x, s.y, s.z, s.w, s.h, s.d, s)
    for (const [X, Z, R] of WINDS) K.wind(X, Z, R, 60, 108); K.spot({ x, y, z, R: 46, boss: 1 }); void P; void D
    return { screens: SCREENS } },
  live,
}
