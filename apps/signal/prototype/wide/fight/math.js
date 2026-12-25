// The few sums the fight needs. Nothing here or in rules.js knows about pictures: both run on the server too
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t, hyp = Math.hypot, near = (k, dt) => 1 - Math.exp(-k * dt)
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), fx = Math.sin, fz = Math.cos, ease = (k) => k * k * (3 - 2 * k), to = (a, b) => Math.atan2(b.x - a.x, b.z - a.z), gap = (a, b) => hyp(b.x - a.x, b.z - a.z)
// a long body is a line with a thickness: the place on it nearest to m (mid: so far ahead of f is its middle). Everybody else is where they are
export const spot = (f, m) => { if (!f.long) return f; const X = fx(f.yaw), Z = fz(f.yaw), o = f.mid ?? 0, u = clamp((m.x - f.x) * X + (m.z - f.z) * Z, o - f.long, o + f.long); return { x: f.x + X * u, z: f.z + Z * u } }
export const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
