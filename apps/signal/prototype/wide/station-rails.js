// The lines outside the hall: the long bridge over the land, the yard behind, the mouths of the tunnels
import { r, pick } from './kit.js'
import { hyp, lerp, RAILY } from './land.js'
import { MOUTHS, FLOOR, X, W, PI, CROSS } from './station-land.js'
import { LINES, ENDS } from './station-beat.js'
import { Frame, arch, track, beam, YEL, IRON, K2, BONE, CREAM } from './station-kit.js'
const STONE = [0.88, 0.80, 0.78], DARKS = [0.80, 0.72, 0.72]
export function rails(K) { const L = K.land, P = K.p('wall'); K.rail = []
  // the arches from one end of the land to the other; inside the hall it is iron and stands in station-hall
  const l = LINES[0], n = Math.round(l.L / 34), pts = [...Array(n + 1)].map((_, i) => { const q = l.at(i / n * l.L); return [q.x, q.z] })
  const [w0, e0] = ENDS[0], wst = l.at(w0, {}), est = l.at(e0, {}); for (let i = 0; i < n; i++) { let [x, z] = pts[i], [a, b] = pts[i + 1]; if ((i + 1) / n * l.L < w0 + 2) continue; if (i / n * l.L < w0) { x = wst.x; z = wst.z } if (a > X + W + 2) { if (x < X + W + 2) { x = X + W + 2.2; z = CROSS; const d = hyp(est.x - x, est.z - z); track(new Frame(K, x, RAILY, z, -Math.atan2(est.z - z, est.x - x)), d) } continue } if (x > X - W - 3 && a < X + W + 3) continue; if (a > X - W - 2 && x < X - W - 2) { a = X - W - 2.2; b = CROSS }
    const ry = -Math.atan2(b - z, a - x), d = hyp(a - x, b - z), g = L.at(x, z), low = Math.max(Math.min(g, RAILY - 6), 8), h = RAILY - 3 - low, mx = (x + a) / 2, mz = (z + b) / 2, c = Math.cos(ry), s = -Math.sin(ry); // the collar of a pier: where the ground comes close under it, it goes down into it, so that nobody slides into the wedge
    const high = Math.max(...[-5, 0, 5].flatMap((u) => [-5, 0, 5].map((v) => L.at(x + u, z + v)))), foot = high > RAILY - 12.4 ? Math.min(RAILY - 10, high - 4) : RAILY - 10; if (g < RAILY + 12 && x < X) P.box(x, low + h / 2 - 2, z, 6.5, h + 4, 8, { ry, tint: DARKS, bevel: 0.3 }).box(x, (RAILY - 8 + foot) / 2, z, 9, RAILY - 8 - foot, 9.6, { ry, tint: DARKS, bevel: 0.3 })
    P.box(mx, RAILY - 1.7, mz, d + 1, 3.4, 9, { ry, tint: STONE, bevel: 0.25 }); for (const q of [-1, 1]) P.box(mx + s * -q * 4.2, RAILY + 0.5, mz + c * q * 4.2, d, 1, 0.6, { ry, tint: STONE, bevel: 0.1 }); for (const q of [-1, 1]) for (let k = 0; k < 3; k++) { const u = q * (d / 2 - 4.4 - k * 3.6); if (d < 26) break; P.box(mx + c * u, RAILY - 4.6 + k * 0.9, mz + s * u, 4.2, 4.6 - k * 1.5, 7.4, { ry, rz: q * (0.75 - k * 0.24), tint: DARKS, bevel: 0.15, air: 1 }) }
    if (x > 330 && a < 600) track(new Frame(K, x, RAILY, z, ry), d); else for (const q of [-0.72, 0.72]) K.p('dark').box(mx - s * q, RAILY + 0.18, mz + c * q, d, 0.16, 0.12, { ry, bevel: 0.02, air: 1 }) }
  // the lines on the ground, sleepers and rails, piece by piece along the bends
  for (const [q, a, b] of [[1, 138, 220], [2, 0, 26], [2, 86, 147], [3, 0, 176]]) { const m = LINES[q], k = Math.ceil((b - a) / 6); for (let i = 0; i < k; i++) { const A = m.at(a + (b - a) * i / k, {}), B = m.at(a + (b - a) * (i + 1) / k, {}); track(new Frame(K, A.x, FLOOR - 0.12, A.z, -Math.atan2(B.z - A.z, B.x - A.x)), hyp(B.x - A.x, B.z - A.z)) } }
  // mouths: an arch of dressed stone, black behind
  for (const [x, z, ry, y] of MOUTHS.slice(2)) { const f = new Frame(K, x, y - 0.2, z, ry); arch(f, 'rwbrick', -6.5, 6.5, -2, 9.2, 0, 3.2, 4.6, 1.6, { ring: 0.8, n: 12, back: 0 }); f.box('plain', 0, 4, -1.7, 7, 9.5, 0.3, { tint: [0.09, 0.075, 0.12], bare: 1 }).box('rwbrick', 0, 3.6, -3.6, 12.9, 11.2, 3.6, { tint: DARKS, bevel: 0.1 }).box('plain', 0, 9.4, -1.9, 13.8, 0.7, 5.4, { tint: BONE, bevel: 0.1 }).box('plain', 0, 8.9, 0.12, 13.2, 0.36, 0.5, { tint: YEL, bevel: 0.05, air: 1 }) }
  void r; void pick; void lerp; void beam; void IRON; void K2; void CREAM; void PI }
