// Over the small seesaw hangs somebody's birdhouse with a chest in it. Alone one doesn't get in: the roof stands out on every side and nothing leads up. A friend who drops on the other end of the seesaw throws one up there, and so do a friend's hands
import { Stack, cube, wedge, weight, bob, BONE, MAL, DEEP, PALE, RED } from './stacked-kit.js'
// NEST: the middle of its floor. The opening under it lies before that, over the seesaw's end
export const NEST = { x: 192.0, y: 39.9, z: -313.1, ry: 0.5 }, ARM = { from: [177.5, 51.6, -316.4], to: [192.2, 51.6, -312.0] }
// the bars are freshly lacquered, no hand holds there
export const LACQUER = [NEST.x - Math.cos(NEST.ry) * 1.1, NEST.z + Math.sin(NEST.ry) * 1.1, 4.2, NEST.y - 2.6, NEST.y + 2.6]
export const nest = (K) => { const f = Stack.put(K, NEST.x, NEST.y, NEST.z, NEST.ry), A = -4.1, B = 1.9, W = 2.5, H = 2.7, M = (A + B) / 2, L = B - A, o = { tint: PALE, bevel: 0.03 }
  // floor and roof, bars all round. It is open only from below, in front, where the seesaw is
  cube(f, 0.75, -0.5, 0, 2.1, 0.5, W * 2 - 0.1, { t: BONE, c: MAL }); cube(f, M, H, 0, L + 1.6, 0.5, W * 2 + 1.6, { t: MAL, c: DEEP }); wedge(f, M, H + 0.4, 0, L + 1.6, 1.1, W * 2 + 1.4, { t: RED, c: PALE })
  for (const y of [-0.46, H - 0.12]) { for (const c of [-1, 1]) f.box('block', M, y, c * W, L + 0.2, 0.2, 0.2, { tint: RED, bevel: 0.03, air: 1 }); for (const x of [A, B]) f.box('block', x, y, 0, 0.2, 0.2, W * 2, { tint: RED, bevel: 0.03, air: 1 }) }
  const bar = (x, z, w) => f.box('block', x, H / 2 - 0.26, z, w, H + 0.52, w, { ...o, air: 1 }); for (let i = 0; i <= 10; i++) for (const c of [-1, 1]) bar(A + i * L / 10, c * W, i % 10 ? 0.09 : 0.2); for (let i = 1; i < 10; i++) for (const x of [A, B]) bar(x, -W + i * W / 5, 0.09)
  for (const c of [-1, 1]) f.solid(M, H / 2 - 0.26, c * W, L + 0.3, H + 0.52, 0.3, {}); for (const x of [A, B]) f.solid(x, H / 2 - 0.26, 0, 0.3, H + 0.52, W * 2 + 0.3, {})
  f.light(0.4, H - 0.3, 0, '#ffb560'); bob(f, -0.3, H - 0.02, 1.1, 0.35, 0.7, {}); { const [x, y, z] = f.p(0.95, 0.02, 0); K.chests.push([x, y, z, NEST.ry - Math.PI / 2]) }
  // the chain, the arm it hangs from, and at its other end the weight that holds the balance
  const top = ARM.to[1] - 0.3 - NEST.y, y0 = H + 1.4; for (let i = 0, n = Math.round((top - y0) / 0.62); i < n; i++) f.box('block', M, y0 + (i + 0.5) * (top - y0) / n, 0, i % 2 ? 0.10 : 0.34, 0.72, i % 2 ? 0.34 : 0.10, { tint: DEEP, bevel: 0.04, air: 1 })
  { const [a, b] = [ARM.from, ARM.to], l = Math.hypot(b[0] - a[0], b[2] - a[2]), g = Stack.put(K, (a[0] + b[0]) / 2, a[1], (a[2] + b[2]) / 2, -Math.atan2(b[2] - a[2], b[0] - a[0])); cube(g, 0, -0.35, 0, l, 0.7, 0.8, { t: BONE, c: DEEP }); weight(g, -l / 2 + 1.2, 0.3, 0, 1.5) } }
