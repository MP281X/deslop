// Doors one goes through. Numbers only, also for node and for blows and friends: who crosses the front of one comes out of the front of the other, with their speed, turned as the doors are turned
// A gate: { a: [x, y, z, yaw], b: [x, y, z, yaw], w, h }. The point is the middle of its threshold; the front looks along (sin yaw, cos yaw). From behind it is an empty frame
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), PI = Math.PI
// where a point lies seen from a side: u to its right, y over the threshold, n in front of it
export const local = (s, x, y, z) => { const c = Math.cos(s[3]), q = Math.sin(s[3]), X = x - s[0], Z = z - s[2]; return [X * c - Z * q, y - s[1], X * q + Z * c] }
// a point from in front of `s` to behind `t` (and the other way): what lies n in front of the one lies n behind the other
export const carry = (s, t, x, y, z) => { const [u, v, n] = local(s, x, y, z), c = Math.cos(t[3]), q = Math.sin(t[3]), U = -u, N = -n; return [t[0] + U * c + N * q, t[1] + v, t[2] - U * q + N * c] }
export const turned = (s, t) => wrap(t[3] - s[3] + PI)
export const spin = (a, x, z) => { const c = Math.cos(a), s = Math.sin(a); return [x * c + z * s, z * c - x * s] }
// did the way from p to q go through the front of a side
export const crossed = (g, s, p, q) => { const A = local(s, ...p), B = local(s, ...q); if (A[2] <= 0 || B[2] > 0 || A[2] > 3) return false; const t = A[2] / (A[2] - B[2]), u = A[0] + (B[0] - A[0]) * t, v = A[1] + (B[1] - A[1]) * t; return Math.abs(u) < g.w / 2 && v > -0.5 && v < g.h }
// from: where somebody was a step ago. m: { x, y, z, vx, vz, yaw } is moved. Answers how far everything turns, or null
export function through(gates, from, m) { for (const g of gates) for (const [s, t] of [[g.a, g.b], [g.b, g.a]]) { if (g.shut || !crossed(g, s, from, [m.x, m.y, m.z])) continue; const a = turned(s, t);[m.x, m.y, m.z] = carry(s, t, m.x, m.y, m.z);[m.vx, m.vz] = spin(a, m.vx, m.vz); m.yaw = wrap((m.yaw ?? 0) + a); return { a, s, t, g } } return null }
