// What only two reach: a sheet juts out of the sky square over nothing, and there a paper crane as large as a house carries a cage off, a little house with walls of red lattice. In it stands a chest, seen from all sides; the only way in is a hole in its floor, and a friend's hands throw one up through it
import { state } from './kit.js'
import { Fold, cube, BLUE, DEEP, PALE, BONE, WHITE, RED, REDD, K2 } from './folded-kit.js'
import { bigCrane } from './folded-yard.js'
import { TONGUE } from './folded-land.js'
// x, height of its floor, z, where it looks. Far from all doors and lamps: whoever climbs one of those glides 15 m
export const NEST = [100, 103.2, 5.4, 3.14], UNDER = TONGUE.y
const W = 5.2, D = 6.8, H = 3.0, LIP = 1.3, HOLE = [-0.1, 3.4]
// the sheet itself: a street with a soft kerb, two folds under it that carry it, its end hanging down
const tongue = (K) => { const { x, w, z0, z1, y } = TONGUE, f = Fold.put(K, x, y, z0), l = z1 - z0, W2 = w / 2, S = (k, L, o) => f.slab(k, L, 0.3, { bt: WHITE, back: 'fmap', ...o }); S('flag', [[-W2, 0, l], [W2, 0, l], [W2, 0, -0.4], [-W2, 0, -0.4]], { tint: [1.02, 1.0, 0.95], uv: [[-W2, 0], [W2, 0], [W2, l], [-W2, l]] }); S('fpap', [[-W2, -4.6, l + 2.4], [W2, -4.6, l + 2.4], [W2, 0, l], [-W2, 0, l]], { tint: PALE }); f.tube('fpap', [[-W2, -0.16, l], [W2, -0.16, l]], 0.17, { n: 6, tint: BONE, air: 1 })
  for (const u of [-1, 1]) { f.box('fpap', u * (W2 - 0.16), 0.13, l / 2, 0.32, 0.3, l, { tint: BLUE, bevel: 0.04 }); const A = [u * (W2 - 0.4), -0.28, -0.2], B = [u * (W2 - 0.4), -0.28, l - 2], C = [u * 0.4, -3.4, -0.2]; f.slab('fpap', u > 0 ? [A, B, C] : [C, B, A], 0.1, { tint: u > 0 ? BLUE : DEEP, bt: BONE }) } for (let i = 0; i < 2; i++) f.box('fpap', 0, 0.03, 3 + i * 2.6, 0.3, 0.05, 1.5, { tint: BLUE, bevel: 0.01, air: 1 }) }
export const nest = (K) => { const q = state(); tongue(K); const [x, y, z, a] = NEST, f = Fold.put(K, x, y, z, a), n0 = K.casters.length, w = W / 2, d = D / 2, o = w + LIP, e = d + LIP
  // the floor stands out all round; its front half is open
  const plate = (x0, x1, z0, z1) => f.box('fpap', (x0 + x1) / 2, -0.2, (z0 + z1) / 2, x1 - x0, 0.4, z1 - z0, { tint: BONE, bevel: 0.04 }); plate(-o, o, -e, HOLE[0]); plate(-o, -w, HOLE[0], HOLE[1]); plate(w, o, HOLE[0], HOLE[1]); plate(-o, o, HOLE[1], e); for (const [X, Z, A, B] of [[0, HOLE[0] + 0.03, W, 0.1], [0, e + 0.03, 2 * o, 0.1], [0, -e - 0.03, 2 * o, 0.1], [o + 0.03, 0, 0.1, 2 * e], [-o - 0.03, 0, 0.1, 2 * e]]) f.box('plain', X, -0.2, Z, A, 0.22, B, { tint: RED, bevel: 0.02, air: 1 })
  for (const v of [-1, 1]) { f.box('plain', 0, -0.14, v * (e + 0.09), 2 * o - 0.8, 0.035, 0.02, { tint: WHITE, bevel: 0.005, air: 1, thin: 1 }); f.box('plain', v * (o + 0.09), -0.14, 0, 0.02, 0.035, 2 * e - 0.8, { tint: WHITE, bevel: 0.005, air: 1, thin: 1 }) }
  for (const u of [-1, 1]) for (const v of [-1, 1]) f.face('plain', [[u * o, 0.01, v * (e - 1)], [u * (o - 1), 0.01, v * e], [u * (o + 0.05), 0.42, v * (e + 0.05)]], null, { tint: u * v > 0 ? BLUE : PALE, both: 1, pen: 0.8 })
  // the lattice: one leaf a side, bars of paper
  for (const [X, Z, l, t] of [[0, d, W, 0], [0, -d, W, 0], [w, 0, D, 1], [-w, 0, D, 1]]) { const g = f.at(X, 0, Z, t ? Math.PI / 2 : 0), n = Math.round(l / 0.85); g.solid(0, H / 2, 0, l, H, 0.16); for (let i = 1; i < n; i++) g.box('plain', -l / 2 + i * l / n, H / 2, 0, 0.1, H, 0.12, { tint: i % 2 ? RED : REDD, bevel: 0.02, air: 1 }); for (const k of [0.1, 0.78, 1.9, H - 0.08]) g.box('plain', 0, k, 0, l, 0.12, 0.14, { tint: RED, bevel: 0.02, air: 1 }) }
  for (const u of [-1, 1]) for (const v of [-1, 1]) f.box('plain', u * w, H / 2, v * d, 0.24, H, 0.24, { tint: K2, bevel: 0.03 })
  // the roof: a lid and one sheet with a fold
  f.box('fpap', 0, H + 0.12, 0, W + 0.5, 0.24, D + 0.5, { tint: BONE, bevel: 0.04 }); { const a1 = w + 0.6, b1 = d + 0.6, y0 = H + 0.24, T = 1.7; f.slab('fscale', [[a1, y0, b1], [a1, y0, -b1], [0, y0 + T, -b1], [0, y0 + T, b1]], 0.12, { tint: BLUE, bt: BONE, back: 'plain' }).slab('fscale', [[0, y0 + T, b1], [0, y0 + T, -b1], [-a1, y0, -b1], [-a1, y0, b1]], 0.12, { tint: DEEP, bt: BONE, back: 'plain' }); for (const v of [-1, 1]) f.face('fpap', v > 0 ? [[-a1 + 0.2, y0, b1 - 0.2], [a1 - 0.2, y0, b1 - 0.2], [0, y0 + T - 0.1, b1 - 0.2]] : [[a1 - 0.2, y0, 0.2 - b1], [0.2 - a1, y0, 0.2 - b1], [0, y0 + T - 0.1, 0.2 - b1]], null, { tint: WHITE, pen: 0.8 }); f.box('plain', 0, y0 + T + 0.08, 0, 0.26, 0.16, 2 * b1 + 0.1, { tint: BONE, bevel: 0.03 }) }
  cube(f, 0, 2.4, -1.8, 0.26); for (const u of [-1, 1]) cube(f, u * (o - 0.3), -0.85, e - 0.3, 0.24)
  // the bird, and what it holds it by
  { const c = f.at(0, 9.0, 0, Math.PI); c.m.scale({ x: 1.9, y: 1, z: 1.4 }); bigCrane(c, 4.6) } for (const u of [-1, 1]) for (const v of [-1, 1]) f.tube('dark', [[u * 0.3, 9.2, v * 0.5], [u * (o - 0.3), 0.02, v * (e - 0.3)]], 0.04, { n: 4, air: 1 })
  K.chests.push([...f.p(0, 0, -2.3), f.yaw]); K.casters.length = n0; K.cast(x, z, o, e, y + 4, a); state(q) }
// where a friend stands with folded hands, which way the throw goes, how high the floor is
const S = 2.2; export const hands = [NEST[0] + Math.sin(NEST[3]) * S, UNDER, NEST[2] + Math.cos(NEST[3]) * S, NEST[3] + Math.PI, NEST[1]]
// its rims and bars are freshly lacquered, no hand holds there
export const wet = [NEST[0], NEST[2], 6.2, NEST[1] - 1.2, NEST[1] + 5]
