// The ground of the drowned gardens: round terraces above a landing, a paved bottom under shallow water, the lake. Everything else asks here how high a place is
export const C = [-262, 176], LOW = 19.15, QUAY = 20.7, PI = Math.PI
// from the middle outwards: where a terrace ends and how high it lies
export const RING = [[22, LOW], [34, QUAY], [46, 25.2], [58, 30.2], [70, 35.4], [80, 40.6], [96, 46]]
export const A0 = 48 / 180 * PI, A1 = 132 / 180 * PI, ends = (i) => (i <= 1 ? 0.32 : 0)
const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), ss = (a, b, x) => { const t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t) }, hyp = Math.hypot
// the glass house: its front door's middle on the water, and which way it looks (towards the landing)
export const HOUSE = { x: -308, z: 156, ry: Math.atan2(46, 20), w: 8, l: 40 }
const hc = Math.cos(HOUSE.ry), hs = Math.sin(HOUSE.ry)
export const inHouse = (x, z) => { const X = x - HOUSE.x, Z = z - HOUSE.z; return [X * hc - Z * hs, X * hs + Z * hc] }
// the way on through the lake: the palm house's back door, a round temple with a hole in its floor, the reed gate, the round floor where the Stray hunts
// a small temple on a stem in the lake, for two only: [x, floor, z, yaw]
export const STEM = [-260.6, 24.05, 181.4, 0.5]
export const WAY = [[-343, 141.4], [-358, 104], [-374.2, 89.2]], TEMPLE = { x: -358, z: 104, R: 10, hole: 3 }, FIGHT = { x: -404, z: 62, R: 26 }, DRIFTS = [-366.3, 87.1]
const seg = (x, z, [a, b], [c, d]) => { const u = c - a, v = d - b, t = cl(((x - a) * u + (z - b) * v) / (u * u + v * v)); return hyp(x - a - u * t, z - b - v * t) }
// how far outside the paved floor of the lake's way, negative on it
export const beyond = (x, z) => { const t = hyp(x - TEMPLE.x, z - TEMPLE.z); return Math.max(TEMPLE.hole - t, Math.min(seg(x, z, WAY[0], WAY[1]) - 4, seg(x, z, WAY[1], WAY[2]) - 4, t - TEMPLE.R, hyp(x - FIGHT.x, z - FIGHT.z) - FIGHT.R)) }
// how deep one is over the paved bottom: 1 on it, 0 beside. The round basin, the way to the house, its floor
export const paved = (x, z) => { const d = hyp(x - C[0], z - C[1]), [u, v] = inHouse(x, z); return Math.max(ss(24, 23.4, d), v > -2 && v < 40 ? ss(4.6, 4, Math.abs(u)) : 0, v < 1 && v > -43 ? ss(12.4, 11.8, Math.abs(u)) : 0, ss(0.3, -0.3, beyond(x, z))) }
export function cut(land) { const { N, s, H, road } = land; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = i * s - 800, z = j * s - 800; if (x < -450 || x > -150 || z < 20 || z > 290) continue; const o = j * N + i, X = x - C[0], Z = z - C[1], d = hyp(X, Z), a = Math.atan2(Z, X); let h = H[o]
  // the terraces, melting into the slope at both ends
  if (Z > 0) { let y = LOW - 0.6; for (const [R, Y] of RING) { y = Y; if (d < R + 2.95) break } const w = d < 35.4 ? 0.34 : 0, e = ss(A0 - w - 0.16, A0 - w, a) * ss(A1 + w + 0.16, A1 + w, a) * ss(98, 84, d); if (d > 22) { h += (y - 0.05 - h) * e; if (e > 0.6 && d < 35) road[o] = 1 } }
  // the shallows: a table of stone under the water, sand sloping away from it
  { const [u, v] = inHouse(x, z), t = Math.min(d - 24, Math.max(Math.abs(u) - 5, -v - 2, v - 40), Math.max(Math.abs(u) - 13, v - 1, -43 - v)); if (t < 14 && (d < 23.4 || Z < 0 || d > 34 && a > 2.2 || t < 0)) { const k = ss(14, 0, t); h += ((t < 2 ? LOW : LOW - 0.5 - t * 0.12) - h) * k } }
  // out in the lake: tables of stone with steep sides
  { const t = beyond(x, z); if (t < 1.2) h = LOW; else if (h < 19 && t < 7) h = Math.max(h, LOW - 3.0 - (t - 1.2) * 1.4); if (hyp(x - TEMPLE.x, z - TEMPLE.z) < TEMPLE.hole - 0.6) h = 15.5 }
  H[o] = h } }
export const polar = (R, a, y = 0) => [C[0] + Math.cos(a) * R, y, C[1] + Math.sin(a) * R]
