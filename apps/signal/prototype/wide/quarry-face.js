// The face that is being cut out of the mountain, in any size: one height over a plane, a folded skin for the finished half, blocks for the other
import { r } from './kit.js'
const { abs, min, max, hypot, floor, round, ceil } = Math
const g = (x, w) => Math.exp(-(x / w) * (x / w)), cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), st = (a, b, x) => { const t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t) }
// how wide it is at each height, chin to crown
const JAW = [[0, 0.24], [0.02, 0.40], [0.06, 0.56], [0.12, 0.69], [0.20, 0.79], [0.30, 0.87], [0.42, 0.93], [0.55, 0.97], [0.70, 0.99], [1, 0.97]]
export const jaw = (v) => { for (let i = 1; i < JAW.length; i++) if (v <= JAW[i][0]) { const [a, b] = JAW[i - 1], [c, d] = JAW[i]; return b + (d - b) * (v - a) / (c - a) } return 0.97 }
// curves that belong to it: the brow, the two lids, the mouth. a: distance from the middle
export const brow = (a) => 0.578 + 0.030 * Math.sin(cl((a - 0.10) / 0.68) * Math.PI * 0.92) - 0.012 * st(0.55, 0.8, a), lidLow = (a) => 0.468 - 0.017 * Math.sin(cl((a - 0.17) / 0.46) * Math.PI) + 0.010 * st(0.4, 0.64, a), lidTop = (a) => 0.470 + 0.040 * Math.sin(cl((a - 0.16) / 0.48) * Math.PI) ** 0.8 + 0.010 * st(0.4, 0.64, a), lips = (a) => 0.222 + 0.010 * g(a - 0.10, 0.07) + 0.012 * st(0.22, 0.40, a)
// how far a point stands out of its wall, in halves of its width: u from -1 to 1, v from the chin (0) to the crown (1)
export const relief = (u, v, o = {}) => { const a = abs(u), j = jaw(v), e = 1 - (a / j) ** 2.4; if (e <= 0) return 0
  let d = 0.66 * e ** 0.5 * (0.84 + 0.16 * st(0, 0.10, v)) + 0.05 * st(0.60, 0.72, v)
  const B = brow(a), L = lidLow(a), T = lidTop(a), eye = st(0.13, 0.22, a) * st(0.68, 0.58, a)
  // the brow is an edge; under it the hollow, in it the ball under its lid
  d += 0.075 * st(B - 0.004, B + 0.010, v) * st(B + 0.10, B + 0.02, v) * st(0.86, 0.6, a) - 0.05 * g(a, 0.09) * g(v - 0.60, 0.03); d -= 0.150 * st(B + 0.004, B - 0.022, v) * st(L - 0.075, L - 0.015, v) * st(0.07, 0.20, a) * st(0.88, 0.62, a)
  { const c = (L + T) / 2, k = Math.max(0, 1 - ((a - 0.395) / 0.265) ** 2 - ((v - c + 0.004) / 0.048) ** 2); d += (o.open ? 0.10 : 0.155) * Math.sqrt(k) * 1.0 + eye * 0.035 * g(v - L, 0.006) - 0.03 * eye * g(v - L + 0.013, 0.007) }
  // the nose: a sharp back from the brow down, wings at its foot, cut off flat below
  { const k = st(0.575, 0.350, v), w = 0.075 + 0.075 * k, h = (0.075 + 0.33 * k) * st(0.322, 0.338, v); d += h * Math.max(0, 1 - (a / (w * 1.35)) ** 1.5) + 0.105 * g(a - 0.165, 0.062) * g(v - 0.352, 0.022) * st(0.322, 0.334, v) }
  // cheekbone, the fold beside the mouth, lips, chin
  d += 0.055 * g(a - 0.56, 0.18) * g(v - 0.385, 0.05) - 0.055 * g(a - (0.24 + (0.33 - v) * 1.0), 0.05) * st(0.35, 0.31, v) * st(0.19, 0.23, v)
  { const M = lips(a), m = st(0.41, 0.28, a), up = v - M, dn = M - v; d += 0.13 * (up > 0 ? st(0, 0.010, up) * st(0.045, 0.020, up) : 0) * m * (1 - 0.35 * g(a, 0.035)) + 0.155 * (dn > 0 ? st(0, 0.012, dn) * st(0.055, 0.026, dn) : 0) * st(0.36, 0.20, a) + 0.05 * g(v - M, 0.05) * st(0.5, 0.2, a) - 0.07 * g(v - M, 0.0035) * st(0.45, 0.38, a) } d += 0.12 * g(a, 0.22) * g(v - 0.075, 0.045) - 0.05 * g(v - 0.150, 0.016) * st(0.34, 0.1, a) - 0.04 * g(a, 0.04) * g(v - 0.285, 0.022)
  // a band round the brow, over it the mountain
  return d + 0.05 * st(0.745, 0.752, v) * st(0.86, 0.853, v) }
const ROWS = [0, 0.012, 0.03, 0.055, 0.085, 0.115, 0.140, 0.153, 0.168, 0.182, 0.198, 0.212, 0.222, 0.233, 0.246, 0.262, 0.285, 0.308, 0.322, 0.330, 0.340, 0.355, 0.375, 0.400, 0.425, 0.444, 0.455, 0.463, 0.470, 0.482, 0.497, 0.510, 0.524, 0.540, 0.556, 0.572, 0.584, 0.598, 0.615, 0.64, 0.675, 0.71, 0.744, 0.753, 0.80, 0.852, 0.862, 0.91, 0.96, 1], COLS = [0, 0.03, 0.07, 0.115, 0.16, 0.205, 0.25, 0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60, 0.66, 0.73, 0.80, 0.87, 0.94, 1]
export const grid = () => [ROWS, COLS]
// the finished half, folded out of flat pieces. f: middle of the chin's foot, looks along +z. W: half its width, H its height. q: which side (1 or -1)
export const visage = (f, W, H, q, o = {}) => { const C = COLS, R = ROWS, tint = o.tint ?? [1.03, 1.02, 0.99], k = o.k ?? 'chalk', base = o.base ?? 0, pt = (i, j) => { const v = R[j], u = C[i] * jaw(v); return [q * u * W, v * H, max(base, relief(u, v, o) * W)] }, n = C.length, V = [], N = []; for (let j = 0; j < R.length; j++) for (let i = 0; i < n; i++) V.push(f.p(...pt(i, j))); const st_ = o.step ?? 4
  for (let j0 = 0; j0 < R.length - 1; j0 += st_) for (let i0 = 0; i0 < n - 1; i0 += st_) { const F = []; for (let j = j0; j < min(R.length - 1, j0 + st_); j++) for (let i = i0; i < min(n - 1, i0 + st_); i++) { const a = j * n + i, b = a + 1, c = b + n, d = a + n; if ([a, b, c, d].every((s) => pt(s % n, floor(s / n))[2] <= base)) continue; const x = hypot(...V[a].map((v, s) => v - V[c][s])) < hypot(...V[b].map((v, s) => v - V[d][s])), t = x ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]; F.push(...(q > 0 ? t : t.map((s) => [...s].reverse()))) } if (!F.length) continue; const used = [...new Set(F.flat())], at = new Map(used.map((v, s) => [v, s])); f.P(k, q * W * C[i0] * jaw(R[j0]), 0).poly(used.map((v) => V[v]), F.map((t) => t.map((v) => at.get(v))), tint, 0, 1) }
  // the lines a pen would draw: brow, lids, nose, mouth, the side of the jaw
  const line = (L, w, fat) => f.tube('plain', L.map(([a, v]) => [q * a * W, v * H, relief(a, v, o) * W + w * 0.25]), (u) => w * (0.25 + 0.75 * Math.sin(Math.PI * cl(u * 0.92 + 0.04)) ** 0.6) * (fat?.(u) ?? 1), { tint: [0.17, 0.14, 0.21], n: 5, air: 1, line: false }), run = (a, b, m, F) => [...Array(m + 1)].map((_, i) => { const t = a + (b - a) * i / m; return [t, F(t)] }), w = W * 0.0125 * (o.pen ?? 1)
  line(run(0.12, 0.78, 14, brow), w * 1.15); line(run(0.165, 0.635, 14, lidLow), w * 1.7); line(run(0.19, 0.62, 12, (a) => lidTop(a) + 0.010), w * 0.8); line(run(0, 0.40, 10, lips), w * 1.5); line([[0.0, 0.326], [0.06, 0.324], [0.12, 0.327], [0.18, 0.330], [0.225, 0.345], [0.222, 0.363], [0.195, 0.374]], w * 1.1); line([[0.235, 0.338], [0.28, 0.31], [0.32, 0.28], [0.345, 0.25]], w * 0.7); line(run(0.05, 0.20, 5, () => 0.166), w * 0.7); for (const v of [0.752, 0.853]) line(run(0, 0.955, 14, () => v), w * 0.8)
  return f }
// the other half: still blocks, as deep as the face will be there, and a hand more. Cells of about s metres
export const roughface = (f, W, H, q, s, put, gone) => { const n = floor(W * 0.98 / s), m = round(H / s); for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { let d = 0; for (const a of [0.1, 0.5, 0.9]) for (const b of [0.1, 0.5, 0.9]) d = max(d, relief(min(0.99, (i + a) * s / W), (j + b) / m) * W); if (d <= 0 || gone?.((i + 0.5) * s / W, (j + 0.5) / m)) continue; put(f, q * (i + 0.5) * s, j * H / m, ceil(d / (s * 0.5) + (r() < 0.25 ? 0.5 : 0)) * s * 0.5 + 0.4, s, H / m) } return f }
void abs
