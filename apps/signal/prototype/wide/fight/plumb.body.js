// Plumb's figure, out of her rules: where she sits, and above all where the weight on her braid is at every moment. ../foes/plumb.js draws her
import { swing } from '../foes/plumb.held.js'
import { clamp, lerp, ease, fx, fz } from './math.js'
const K = 5, HAUL = 0.9, TOP = 2.3
export function body(f, dt, t, floor) { const A = f.seat, B = f.bob, b = (f.body ??= { x: A.x, y: A.y, z: A.z, yaw: A.yaw, k: K, long: 7.5, wide: 0.5, floor }), s = f.s, L = f.b, u = f.t; const world = (a, h, c) => [A.x + a * fz(A.yaw) + c * fx(A.yaw), A.y + h, A.z - a * fx(A.yaw) + c * fz(A.yaw)]
  Object.assign(b, { s: s === 'idle' ? 'idle' : s, t: s === 'open' && f.pins ? u * 2.4 / 3.6 : u, side: f.side, pins: f.pins, move: L.move, blowN: f.blowN, stop: f.stop, b: { tell: L.tell, dur: s === 'blow' && f.k !== 'sweep' && f.k !== 'swat' ? L.at : L.dur, stay: L.stay } })
  // hanging before her knees, to and fro
  const hang = swing(b, t), high = world(-f.side * 6.5, 15, -3); let w = hang
  if (s === 'open') w = [B.x - fx(A.yaw) * Math.min(1.6, u * 3), Math.max(A.y - 9, B.y - 11 * u * u), B.z - fz(A.yaw) * Math.min(1.6, u * 3)]
  else if (s === 'blow' && f.k !== 'swat') { const from = (f.from_ ??= b.weight ?? hang), up = u / L.tell; if (up < 1) { const k = ease(clamp(up * 1.25)); w = from.map((v, i) => lerp(v, high[i], k)); w[1] += 5 * Math.sin(k * Math.PI) } else if (f.k === 'sweep') { const k = clamp((u - L.tell) / 0.12); w = [B.x, B.y + 3, B.z].map((v, i) => lerp(high[i], v, k)) } else if (B.s === 'stuck') w = [B.x, B.y + TOP, B.z]; else { const D = f.danger, k = clamp((u - L.tell) / L.at); w = D ? [lerp(high[0], D.x, k), lerp(high[1], D.y + TOP, k * k), lerp(high[2], D.z, k)] : hang } }
  else if (B.from && f.S.time - f.haul < HAUL) { const k = ease((f.S.time - f.haul) / HAUL); w = hang.map((v, i) => lerp(B.from[i] + (i === 1 ? TOP : 0), v, k)); w[1] += 3.5 * Math.sin(k * Math.PI) }
  if (s !== 'blow' || f.at_ !== f.blowN) { f.from_ = null; f.at_ = f.blowN } b.weight = w; return b }
// her weight is as large as a house in her own measure. Here it is half of that, so that one sees past it: drawn as large as it is solid
// Where it sticks, it stands on its point, leaning to her a little
export const lighter = (G, f, V = (lighter.V ??= G.bob.matrix.clone())) => { const M = G.bob.matrix, e = M.elements, B = f.bob; if (B.s === 'stuck') { const x = e[12], y = e[13], z = e[14], k = 0.22 * Math.exp(-B.t * 5) * Math.sin(B.t * 34); M.makeRotationY(f.yaw).multiply(V.makeRotationX(0.16 + k)).multiply(V.makeScale(K, K, K)).setPosition(x, y, z) } M.multiply(V.makeScale(0.5, 0.5, 0.5)); G.bob.matrixWorldNeedsUpdate = true }
// a bare floor in the air, until her place stands. things.plumb as the land will set it
export function trial(things, own, X = 32, Z = 464) { const y = things.floor(X, Z, 999) + 40, P = { seat: { x: X, y: y - 2.2, z: Z - 5.6, yaw: 0 }, stage: { y, w: 26, d: 20, gap: 5.6 } }, box = (x, h, z, a, b, c, tint) => { things.onBox(x, h, z, a, b, c, {}); own([x, h, z], { plain: (Q) => Q.box(0, 0, 0, a, b, c, { tint }) }, () => {}).far = 1 }, S = [0.86, 0.82, 0.74], D = [0.62, 0.58, 0.60]
  box(X, y - 1, Z + 10, 28, 2, 20, S); box(X - 13.6, y + 0.6, Z + 10, 0.8, 1.2, 20, D); box(X + 13.6, y + 0.6, Z + 10, 0.8, 1.2, 20, D); box(X, y + 0.6, Z + 20.4, 28, 1.2, 0.8, D); box(X, y - 7.2, Z - 11.6, 16, 10, 12, D); things.pack(); return P }
