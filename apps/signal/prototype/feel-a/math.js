export const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }
export const wrap = (a) => { a = (a + Math.PI) % TAU; return (a < 0 ? a + TAU : a) - Math.PI }
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt)), hyp = Math.hypot
export const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
// forward is (sin y, cos y), right is (-cos y, sin y): how the camera and every figure see it
export const fx = Math.sin, fz = Math.cos, rx = (y) => -Math.cos(y), rz = (y) => Math.sin(y)
// vectors
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }, mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
export const bend = (a, b, l1, l2, hint) => { let d = sub(b, a), l = len(d); const m = (l1 + l2) * 0.999; if (l > m) { d = mul(d, m / l); l = m } const x = (l1 * l1 - l2 * l2 + l * l) / (2 * l || 1), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)), u = unit(d); const q = unit(sub(hint, mul(u, dot(hint, u)))); return [add(add(a, u, x), q, h), add(a, d)] }
