// The marks: strokes of a brush, ink with a bone edge and a hair of ink round it, so they read on dark, bright, painted and grey ground. One canvas over the page, nothing else.
const hyp = Math.hypot, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), ease = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }, rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
export const INK = '#080706', BONE = '#f2ecdd', RED = '#d8210f'
// spines in a square of 256, with the weight of the hand at each point: [x, y, weight]
const S = {
  stroke: [[[12, 128, 12], [44, 122, 40], [110, 126, 40], [180, 131, 20], [246, 129, 3]]],
  hit: [[[22, 226, 10], [58, 186, 46], [116, 122, 70], [184, 66, 50], [240, 22, 6]], [[156, 170, 4], [194, 132, 22], [236, 90, 4]], [[30, 150, 3], [56, 120, 12], [92, 88, 3]]],
  jump: [[[112, 242, 12], [116, 190, 50], [126, 124, 56], [132, 66, 36], [128, 14, 6]], [[38, 134, 6], [76, 82, 34], [128, 26, 14]], [[222, 122, 6], [182, 80, 30], [132, 28, 14]]],
  dodge: [[[14, 86, 6], [70, 74, 42], [144, 88, 58], [204, 130, 46], [240, 190, 6]], [[24, 146, 4], [80, 138, 26], [142, 158, 28], [190, 196, 4]], [[60, 202, 3], [102, 200, 15], [146, 220, 3]]],
  hold: [[[10, 128, 5], [54, 62, 34], [128, 40, 50], [202, 62, 34], [246, 128, 5]], [[24, 128, 4], [70, 176, 13], [122, 232, 5]], [[232, 128, 4], [186, 176, 13], [134, 232, 5]]],
  beast: [[[104, 104, 24], [40, 92, 30], [22, 44, 18], [54, 4, 3]], [[152, 104, 24], [216, 92, 30], [234, 44, 18], [202, 4, 3]], [[128, 92, 44], [128, 124, 92], [128, 178, 62], [128, 250, 6]]],
  down: [[[128, 14, 6], [132, 70, 34], [126, 140, 32], [128, 214, 4]], [[52, 172, 3], [84, 200, 17], [122, 232, 5]], [[204, 168, 3], [174, 200, 17], [134, 232, 5]]],
  across: [[[10, 150, 5], [70, 112, 40], [150, 108, 52], [244, 140, 6]], [[188, 84, 4], [218, 110, 20], [246, 140, 6]], [[182, 190, 4], [214, 168, 20], [246, 142, 6]]],
  look: [[[16, 128, 5], [70, 74, 22], [128, 58, 26], [186, 74, 22], [240, 128, 5]], [[16, 128, 5], [70, 180, 18], [128, 196, 20], [186, 180, 18], [240, 128, 5]], [[104, 128, 30], [128, 126, 52], [152, 128, 30]]],
  lock: [[[60, 40, 5], [18, 92, 22], [14, 164, 26], [58, 222, 6]], [[196, 40, 5], [238, 92, 22], [242, 164, 26], [198, 222, 6]], [[92, 14, 4], [128, 30, 26], [164, 14, 4]]],
  // what you find
  door: [[[58, 240, 8], [56, 140, 26], [60, 28, 16]], [[48, 34, 12], [128, 26, 26], [208, 34, 12]], [[196, 28, 16], [200, 140, 26], [198, 240, 8]], [[132, 214, 8], [138, 150, 44], [130, 92, 10]]],
  step: [[[132, 14, 4], [104, 84, 40], [112, 158, 96], [142, 178, 92]], [[196, 86, 3], [212, 120, 20], [218, 150, 4]], [[30, 214, 3], [118, 238, 18], [226, 214, 3]]],
  throw: [[[34, 214, 34], [44, 206, 40], [36, 200, 34]], [[64, 156, 4], [98, 82, 26], [168, 56, 30], [214, 98, 10]], [[222, 34, 6], [226, 92, 30], [222, 122, 14]], [[160, 128, 4], [196, 122, 22], [230, 116, 12]]],
  echo: [[[92, 66, 40], [100, 60, 44], [92, 70, 38]], [[92, 118, 20], [86, 168, 50], [84, 222, 26]], [[176, 52, 6], [206, 66, 14], [196, 104, 10], [186, 122, 14], [214, 170, 16], [206, 232, 6]], [[144, 44, 4], [164, 72, 9], [150, 112, 7], [162, 168, 10], [154, 228, 4]]],
  weight: [[[128, 12, 8], [128, 58, 13]], [[104, 62, 12], [128, 46, 14], [152, 62, 12], [150, 88, 12], [128, 98, 10], [106, 88, 12], [104, 66, 10]], [[92, 126, 40], [128, 122, 46], [164, 126, 40]], [[70, 200, 58], [128, 194, 72], [186, 200, 58]]],
  sun: [[[128, 128, 74], [138, 122, 78], [120, 134, 74]], [[128, 58, 16], [128, 8, 5]], [[128, 198, 16], [128, 248, 5]], [[58, 128, 16], [8, 128, 5]], [[198, 128, 16], [248, 128, 5]], [[78, 78, 14], [44, 42, 4]], [[178, 178, 14], [214, 214, 4]], [[178, 78, 14], [214, 42, 4]], [[78, 178, 14], [42, 214, 4]]],
  ring: [[[44, 196, 4], [30, 128, 26], [66, 62, 30], [128, 40, 4]], [[196, 88, 4], [224, 150, 24], [168, 214, 28], [104, 224, 4]]],
  splash: [[[128, 128, 44], [140, 118, 46], [120, 140, 40]], [[128, 100, 14], [118, 52, 9], [104, 16, 3]], [[156, 128, 14], [206, 122, 10], [242, 104, 3]], [[136, 156, 14], [156, 206, 10], [160, 242, 3]], [[100, 140, 14], [56, 160, 9], [16, 158, 3]], [[152, 104, 10], [192, 66, 6], [214, 38, 2]], [[104, 152, 10], [70, 196, 6], [52, 226, 2]]],
}
// what is written on a key, and the things that have no letter
const G = {
  W: [[[46, 66, 14], [82, 190, 24], [128, 96, 20], [174, 190, 24], [212, 62, 12]]], A: [[[60, 198, 14], [128, 56, 26], [198, 198, 14]], [[88, 150, 14], [168, 148, 14]]], S: [[[190, 78, 12], [120, 56, 24], [76, 98, 24], [136, 130, 24], [184, 164, 24], [128, 202, 24], [64, 176, 10]]], D: [[[80, 56, 20], [82, 200, 20]], [[72, 60, 14], [172, 76, 24], [188, 150, 26], [74, 200, 14]]],
  X: [[[70, 60, 14], [130, 128, 26], [190, 200, 12]], [[190, 58, 12], [126, 130, 24], [66, 200, 14]]], B: [[[80, 54, 20], [82, 202, 20]], [[74, 58, 12], [168, 74, 22], [150, 122, 18], [84, 126, 12]], [[84, 126, 12], [186, 146, 24], [160, 196, 22], [76, 202, 12]]], Q: [[[128, 52, 18], [62, 92, 26], [78, 184, 26], [172, 186, 26], [194, 96, 26], [128, 52, 14]], [[146, 156, 12], [208, 216, 18]]],
  Y: [[[62, 56, 14], [126, 130, 24]], [[194, 54, 12], [128, 130, 22], [122, 206, 18]]], L: [[[88, 48, 16], [84, 196, 22]], [[78, 198, 16], [188, 196, 12]]],
  F: [[[84, 54, 20], [82, 206, 16]], [[74, 60, 16], [184, 58, 12]], [[80, 128, 14], [160, 126, 10]]],
  E: [[[84, 54, 20], [82, 202, 20]], [[74, 60, 16], [184, 58, 12]], [[80, 128, 14], [160, 126, 10]], [[74, 198, 16], [188, 198, 12]]], R: [[[78, 54, 20], [80, 204, 18]], [[74, 58, 12], [172, 74, 22], [152, 122, 18], [82, 130, 12]], [[116, 132, 14], [190, 204, 14]]], LB: [[[44, 60, 16], [46, 194, 18], [102, 196, 10]], [[146, 60, 14], [148, 198, 16]], [[142, 62, 10], [206, 82, 18], [196, 118, 14], [148, 128, 10]], [[150, 128, 10], [220, 150, 18], [198, 192, 16], [144, 198, 10]]], LT: [[[44, 60, 16], [46, 194, 18], [102, 196, 10]], [[134, 62, 12], [226, 60, 12]], [[180, 62, 16], [180, 200, 14]]],
  shift: [[[52, 134, 12], [128, 50, 26], [204, 134, 12]], [[128, 70, 24], [128, 206, 24]]], bar: [[[60, 116, 10], [62, 158, 20], [128, 164, 24], [194, 158, 20], [196, 116, 10]]], stick: [[[128, 128, 60], [132, 124, 62], [126, 132, 58]]],
}
function line(P, seed) {
  const r = rng(seed), N = 30, A = []; for (let i = 0; i <= N; i++) { const x = i / N * (P.length - 1), k = Math.min(P.length - 2, x | 0), f = x - k, a = P[Math.max(0, k - 1)], b = P[k], d = P[k + 1], e = P[Math.min(P.length - 1, k + 2)]; A.push([0, 1, 2].map((j) => 0.5 * (2 * b[j] + (d[j] - a[j]) * f + (2 * a[j] - 5 * b[j] + 4 * d[j] - e[j]) * f * f + (3 * b[j] - a[j] - 3 * d[j] + e[j]) * f ** 3))) }
  let u = 0, v = 0; return A.map((p, i) => { const q = A[Math.min(N, i + 1)], o = A[Math.max(0, i - 1)], l = hyp(q[0] - o[0], q[1] - o[1]) || 1; u = u * 0.6 + (r() - 0.5) * 0.42; v = v * 0.5 + (r() - 0.5) * 0.42; const w = Math.max(1, p[2] / 2); return [p[0], p[1], -(q[1] - o[1]) / l, (q[0] - o[0]) / l, w * (1 + u), w * (1 + v)] })
}
const LINES = {}; { let n = 0; for (const [K, tag] of [[S, ''], [G, '#']]) for (const k in K) LINES[tag + k] = K[k].map((P) => line(P, ++n * 7)) }
export class Ink {
  constructor(over) { const c = (this.cv = document.createElement('canvas')); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:5'; (over ?? document.body).append(c); this.c = c.getContext('2d'); this.w = this.h = 0 }
  begin() { const w = innerWidth, h = innerHeight, d = Math.min(devicePixelRatio || 1, 2); if (w !== this.w || h !== this.h || d !== this.d) { this.w = w; this.h = h; this.d = d; this.cv.width = w * d; this.cv.height = h * d } this.c.setTransform(1, 0, 0, 1, 0, 0); if (this.any) this.c.clearRect(0, 0, this.cv.width, this.cv.height); this.any = false }
  // one mark: kind, middle, half sizes in points, turn, and which part of the stroke is there: from .. to, 0 .. 1
  put(kind, x, y, hx, hy = hx, turn = 0, to = 1, from = 0, ink = INK, rim = BONE) {
    if (to - from < 0.02) return; this.any = true; const c = this.c, L = LINES[kind], n = L.length, cs = Math.cos(turn), sn = Math.sin(turn), P = (px, py) => { const X = (px / 128 - 1) * hx, Y = (py / 128 - 1) * hy; return [x + X * cs - Y * sn, y + X * sn + Y * cs] }; c.setTransform(this.d, 0, 0, this.d, 0, 0); c.lineJoin = 'round'
    const path = new Path2D(); L.forEach((A, j) => { const N = A.length - 1, a = clamp(from * n - j), b = clamp(to * n - j); if (b <= a) return; const i0 = Math.round(a * N), i1 = Math.round(b * N); if (i1 - i0 < 1) return; for (let i = i0; i <= i1; i++) { const e = A[i]; path[i === i0 ? 'moveTo' : 'lineTo'](...P(e[0] + e[2] * e[4], e[1] + e[3] * e[4])) } for (let i = i1; i >= i0; i--) { const e = A[i]; path.lineTo(...P(e[0] - e[2] * e[5], e[1] - e[3] * e[5])) } path.closePath() })
    c.strokeStyle = INK; c.lineWidth = 7; c.stroke(path); c.strokeStyle = rim; c.lineWidth = 4.6; c.stroke(path); c.fillStyle = ink; c.fill(path)
  }
  // a stroke of the brush from here to there
  trail(x0, y0, x1, y1, w = 24, to = 1, from = 0, ink) { this.put('stroke', (x0 + x1) / 2, (y0 + y1) / 2, hyp(x1 - x0, y1 - y0) / 2 + w * 0.5, w * 2.4, Math.atan2(y1 - y0, x1 - x0), to, from, ink) }
  // a key, cut out of paper: k is what is written on it
  key(k, x, y, s, down = 0, seed = 1, wide = 1) {
    const c = this.c, r = rng(seed * 31 + 5), round = k === 'X' || k === 'B' || k === 'Y' || k === 'L' || k === 'Rs' || k === 'stick' || (k === 'A' && wide === 0), W = (wide || 1) * s, n = round ? 14 : 12; this.any = true; c.setTransform(this.d, 0, 0, this.d, 0, 0); y += down * 3; const path = new Path2D(); for (let i = 0; i < n; i++) { const a = i / n * 6.283 + 0.26, q = round ? 1 : 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.86, j = 0.95 + r() * 0.1; path[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * q * W * j, y + Math.sin(a) * q * s * j) } path.closePath()
    c.lineJoin = 'round'; c.strokeStyle = BONE; c.lineWidth = 7; c.stroke(path); c.strokeStyle = INK; c.lineWidth = 4; c.stroke(path); c.fillStyle = down ? RED : BONE; c.fill(path); if (k === 'mouse' || k === 'mouse2' || k === 'mouse3') { c.strokeStyle = INK; c.lineWidth = 2.4; c.beginPath(); c.moveTo(x - W, y - s * 0.1); c.lineTo(x + W, y - s * 0.14); c.moveTo(x + 0.6, y - s); c.lineTo(x, y - s * 0.12); c.stroke(); if (k !== 'mouse3') { c.fillStyle = INK; c.beginPath(); const e = k === 'mouse' ? -1 : 1; c.moveTo(x + e * 2, y - s * 0.86); c.lineTo(x + e * W * 0.82, y - s * 0.8); c.lineTo(x + e * W * 0.84, y - s * 0.24); c.lineTo(x + e * 2, y - s * 0.24); c.fill() } return }
    const g = '#' + (k === 'Rs' ? 'R' : k); if (!LINES[g]) return; c.fillStyle = INK; for (const A of LINES[g]) { c.beginPath(); const h = s * 0.92, f = (e, q) => [x + ((e[0] + e[2] * q) / 128 - 1) * h, y + ((e[1] + e[3] * q) / 128 - 1) * h]; A.forEach((e, i) => c[i ? 'lineTo' : 'moveTo'](...f(e, e[4]))); for (let i = A.length - 1; i >= 0; i--) c.lineTo(...f(A[i], -A[i][5])); c.fill() }
  }
}
export { clamp, ease }
