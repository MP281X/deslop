// The hand and what it holds: five streets that rise like fingers round the square, bend at their joints and close above it, the palm between them, and city turned up all round so that nobody sees out
import { r, pick } from './kit.js'
import { Fold, plug, tent, house, lampPost, tree, gate, cube, BLUE, DEEP, PALE, BONE, WHITE, K2, PI } from './folded-kit.js'
import { STAGE as S, BASE } from './folded-land.js'
const RAD = PI / 180
// angle round the square, width, [length, slope] of each joint
export const HAND = [
  { k: 'thumb', q: 191, w: 12.4, L: [[7, 26], [18, 62], [18, 98], [15, 136]] },
  { k: 'one', q: 226, w: 17, L: [[9, 30], [27, 66], [23, 97], [20, 136], [16, 168]] },
  { k: 'two', q: 263, w: 19, L: [[9, 30], [31, 67], [27, 96], [23, 133], [20, 166]], water: 1 },
  { k: 'three', q: 300, w: 17, L: [[9, 30], [28, 66], [24, 97], [20, 134], [16, 168]] },
  { k: 'four', q: 336, w: 14, L: [[8, 30], [22, 64], [19, 96], [16, 132], [12, 164]] },
]
// the sheet itself: paving above, the printed map below, thick enough to be climbed
export const sheet = (f, w, l, o = {}) => { f.box('flag', 0, -0.25, -l / 2, w, 0.5, l, { tint: o.tint ?? [1.02, 1.0, 0.96], bevel: 0.05 }).box('fmap', 0, -0.9, -l / 2, w + 0.02, 0.8, l + 0.02, { tint: WHITE, bevel: 0.05 }); if (o.kerb !== 0) for (const q of [-1, 1]) f.box('fpap', q * (o.road ?? 2.6), 0.08, -l / 2, 0.3, 0.2, l, { tint: BONE, bevel: 0.03, air: 1 }) }
// one joint's houses, left and right of its road
export const rows = (f, w, l, o = {}) => { const road = o.road ?? 2.6, d = w / 2 - road - 0.7; for (const q of o.only ? [o.only] : [-1, 1]) { const end = o.bend ? 3 : 0; let z = o.from ?? (end || 1.2), n = 0; while (z < l - end - 4.4) { let a = r(5, 7.4); const last = l - end - z - a < 4.4; if (last) a = Math.min(8.6, l - end - z - 0.4); if (!o.bare && r() < 0.12) { tree(f, q * (road + d * 0.5), -z - a / 2, 1.5, {}); z += a + 0.5; continue } house(f.at(q * (road + 0.5 + d / 2), 0, -z - a / 2, -q * PI / 2), a, d, o.bend && (last || !n) ? r(3.4, 4.4) : r(...(o.h ?? [4.6, 10.5])), { near: o.near ?? 0 }); z += a + 0.03; n++ } } }
// a street of several joints. F: x, y, z, ry, w, L; plain: joints without houses
export const strip = (K, F) => { let f = Fold.put(K, F.x, F.y, F.z, F.ry, F.L[0][1] * RAD), out = []; const road = 2.6; F.L.forEach(([l, a], i) => { if (i) { f = Fold.put(K, ...f.p(0, 0, -F.L[i - 1][0]), F.ry, a * RAD); f.tube('fmap', [[-F.w / 2, -0.65, 0], [F.w / 2, -0.65, 0]], 0.64, { n: 8, tint: WHITE }) } out.push(f); sheet(f, F.w, l, { road, kerb: F.plain?.includes(i) ? 0 : 1 }); if (F.plain?.includes(i)) return
    if (F.water) f.box('fpap', 0, 0.05, -l / 2, 4.6, 0.12, l, { tint: BLUE, bevel: 0.02, air: 1 })
    if (l > 11) { rows(f, F.w, l, { h: i === 1 ? [4.6, 8] : [5, 10.5], bend: 1 }); for (const [q, k] of [[-1, 0.14], [1, 0.38], [-1, 0.62], [1, 0.86]]) lampPost(f, q * (road - 0.3), -l * k, 4.6, q > 0 ? PI : 0) } }); return out }
const spot = (q, R) => [S.x + Math.cos(q * RAD) * R, S.z + Math.sin(q * RAD) * R], face = (q) => Math.atan2(-Math.cos(q * RAD), -Math.sin(q * RAD))
// what holds a street up that leans: a block under it, so that there is no slit to get stuck in
const under = (K, q, w, l, a) => { const c = l * Math.cos(a * RAD), t = l * Math.sin(a * RAD), d = c * 0.5 + 0.4, [x, z] = spot(q, 27.6 + c * 0.5 + 0.9 + d / 2); Fold.put(K, x, S.y, z, face(q)).box('fmap', 0, t * 0.25 - 1, 0, w - 0.2, t * 0.5 + 2, d, { tint: WHITE, bevel: 0.08 }) }
export const hand = (K) => { const n = K.casters.length, out = HAND.map((F) => { const [x, z] = spot(F.q, 28); return strip(K, { ...F, x, z, y: S.y, ry: face(F.q) }) }); K.casters.length = n; for (const F of HAND) { const [x, z] = spot(F.q, 40); K.cast(x, z, F.w / 2, 7, S.y + 26, face(F.q)) }
  // corners between them
  for (const [q, w, R, h = 8.6, d = 3.4] of [[20, 4.6, 30.5], [20, 8, 36, 11, 6], [44, 4.4, 30.2, 6.9], [68, 4.6, 30.7], [92, 4.6, 30.8, 6.9], [115.6, 4.6, 30.3], [175.4, 6, 31.3], [245, 4.4, 30.7], [318, 4.4, 30.7]]) { const [x, z] = spot(q, R), f = Fold.put(K, x, S.y, z, face(q)); plug(f, 0, 0, w, d, h); if (h > 8 && d < 4) { tent(f.at(0, h + 0.1, 0), w, d, { h: 2.4, tint: q % 2 ? DEEP : BLUE }); f.at(0, 0, d / 2).pic('lit' + Math.round(q) % 5, 0, 6.6, 0.03, 1.1, 1.5, { k: 'paper', tint: [1, 0.9, 0.74], pen: 0 }) } }
  // the palm: paving that goes on to where the fingers begin
  const P = Fold.put(K, S.x, S.y, S.z), R0 = 22, R1 = 29.4, m = 24; for (let i = 0; i < m; i++) { const a = i / m * PI * 2, b = (i + 1) / m * PI * 2, e = (t, R) => [Math.cos(t) * R, 0.015, Math.sin(t) * R]; P.face('flag', [e(a, R1), e(a, R0), e(b, R0), e(b, R1)], null, { tint: i % 2 ? [1.02, 1, 0.96] : [0.95, 0.96, 1.0], pen: 0.7, edges: [1, 0, 0, 1] }).solid(Math.cos((a + b) / 2) * 25.7, -0.49, Math.sin((a + b) / 2) * 25.7, 7.9, 1, 7.9, { ry: -(a + b) / 2 }) }
  // city turned up round the rest. Towards the landing it stands steep, elsewhere it lies back
  const nn = K.casters.length; for (const [q, w, l, a, h] of [[8, 12.5, 15, 52, [3.4, 6]], [32, 12.5, 15, 56, [3.2, 5]], [56, 12.5, 14, 64, [3, 4.6]], [80, 12.5, 12, 80, [2.4, 3.4]], [104, 12.5, 12, 82, [2.4, 3.4]], [127, 10.5, 12, 74, [2.4, 3.6]], [163, 6.4, 12, 66, 0], [245, 3.4, 9, 66, 0], [282, 3.6, 9, 66, 0], [318, 3.2, 9, 66, 0], [353, 4.5, 9, 60, 0], [208.5, 4.6, 9, 66, 0]]) { const [x, z] = spot(q, 27.6), f = Fold.put(K, x, S.y, z, face(q), a * RAD); sheet(f, w, l, { road: 1.5, kerb: h ? 1 : 0 }); if (q > 74 && q < 176) under(K, q, w, l, a); if (a > 76) f.box('fmap', 0, -1.4, -l / 2 + 0.2, w - 0.3, 0.3, l - 0.8, { tint: [0.62, 0.74, 0.98], bevel: 0.06 }); if (h) { rows(f, w, l, { road: 1.5, h, from: 5.8, bare: 1 }); lampPost(f, 0, -l * 0.55, 3.4, r(0, 6)) } }
  K.casters.length = nn; for (const q of [104, 127, 80]) { const [x, z] = spot(q, 29); K.cast(x, z, 6, 1, S.y + 11, face(q)) }
  // his six doors stand round the floor, shut
  const doors = [20, 68, 115.6, 175.4, 245, 318].map((q, i) => { const [x, z] = spot(q, [28.2, 28.2, 27.8, 28.8, 28.2, 28.2][i]), f = Fold.put(K, x, S.y, z, Math.atan2(S.x - x, S.z - z)); gate(f, 2.6, 4.0, { leaf: 0 }); for (const e of [-1, 1]) f.box('plain', e * 1.46, 2, -0.46, 0.3, 4, 0.54, { tint: [0.2, 0.18, 0.24], bevel: 0.03 }); return [x, S.y, z, f.yaw] })
  for (const q of [44, 92, 212, 282]) { const [x, z] = spot(q, 26.2), f = Fold.put(K, x, S.y, z, face(q)); lampPost(f, 0, 0, 5.2, PI / 2) }
  return { doors, out } }
void [pick, cube, DEEP, PALE, K2, BASE]
