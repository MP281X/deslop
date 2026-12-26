// How the small people hold themselves: from a handful of numbers to the place of every part. In metres, y up, z ahead, x to their left
import { V3, E3, clamp, lerp, stands, ik, PI, TAU } from './foes/math.js'
import * as THREE from '../hero/three.module.js'
import { MORE } from './folk-more.js'
export const KINDS = {
  roof: { l: 'R', H: 0.62, low: 0.10, high: 0.05, tool: ['broom'] },
  fold: { l: 'F', H: 0.62, low: 0.01, tool: [] },
  wave: { l: 'G', H: 0.60, low: 0.0, tool: ['rod'], tall: 1.28 },
  beat: { l: 'S', H: 0.66, low: 0.0, tool: ['case'] },
  crate: { l: 'C', H: 0.58, low: 0.0, tool: [] },
}
for (const k in MORE) KINDS[k] = MORE[k].kind
const TOWER = [0.40, 0.34, 0.30, 0.42, 0.26, 0.28], TURN = [0.1, -0.3, 0.25, 0.5, -0.2, 0.6], OUT = [0.02, -0.05, 0.05, 0.01, -0.06, 0.02], UP = 0.20, LO = 0.23, NONE = new THREE.Matrix4().makeScale(0, 0, 0)
// what one of this kind is made of, in the order of its numbers in the list
export const partsOf = (who) => { const { l, tool, tall, hat, extra } = KINDS[who]; return ['coat' + l, 'face', 'faceZ', hat ?? 'hat' + l, 'up' + l, 'lo' + l, 'up' + l, 'lo' + l, 'foot', 'foot', ...tool, ...(tall ? ['stilt', 'stilt'] : []), ...(who === 'beat' ? ['lampA', 'lampB'] : []), ...(extra ?? []), ...(who === 'crate' ? TOWER.map((_, i) => 'crate' + i) : [])] }
// at rest. lift, lean, roll, twist: the coat. hx, hy, hr: the head. L, R: where the hands are. fL, fR: the feet [x, y, z, pitch]. hat: lifted. sway, swing: the tower to its side and ahead. shut: eyes. hide: 1 = only the hat is left
export const rest = () => ({ lift: 0, lean: 0, roll: 0, twist: 0, hx: 0, hy: 0, hr: 0, L: [0.27, 0.40, 0.10, 0], R: [-0.27, 0.40, 0.10, 0], fL: [0.11, 0, 0.02, 0], fR: [-0.11, 0, 0.02, 0], hat: 0, tip: 0, shut: 0, hide: 0, squash: 0, sway: 0, swing: 0, lit: 0, work: 0, cane: 0, dip: 0, ring: 0, pole: 0, x: [0, 0, 0, 0], tr: [-0.15, -0.92, 0], eyes: [0, 0, 1, 1], tool: null })
export const blend = (a, b, k) => { for (const q in a) { const v = b[q]; if (v === null || v === undefined || a[q] === null) a[q] = v; else if (Array.isArray(v)) for (let i = 0; i < a[q].length; i++) a[q][i] += ((v[i] ?? 0) - a[q][i]) * k; else a[q] += (v - a[q]) * k } return a }
const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z), S = (x, y, z) => new THREE.Matrix4().makeScale(x, y, z), at = (m, x, y, z) => V3(x, y, z).applyMatrix4(m)
// O: where one stands. sink: how far below that the hat comes to rest (stilts: the water). Gives the parts to put(i, matrix)
export const set = (who, p, O, sink, put) => { const K = KINDS[who], tall = K.tall ?? 0, h = clamp(p.hide), inn = clamp(h * 1.25), H = K.H, l = K.l, X = MORE[who], O0 = X?.under ? O.clone() : O; if (X?.under) X.under(p, O); let i = 0; const next = (m) => put(i++, m ? m.premultiply(O) : NONE)
  // the head goes down to the ground with its hat; the coat shuts under it like a lantern
  const y0 = 0.16 + tall + p.lift, ground = -sink, drop = lerp(y0, ground, h ** 0.8), slim = lerp(1, 0.52, inn), C = T(0, drop, 0).multiply(E3(p.twist * (1 - h), p.lean * (1 - h), p.roll * (1 - h))).multiply(S(slim, Math.max(0.02, 1 - 0.98 * h), slim)), top = at(C, 0, H + 0.02, 0)
  next(h > 0.985 ? null : C.clone()); const Hd = T(top.x, top.y, top.z).multiply(E3(p.hy, p.hx * (1 - h), p.hr)), crown = lerp(0.265, 0, h); const head = Hd.clone().multiply(T(0, lerp(0, -0.27, h), 0)); next(p.shut > 0.5 || h > 0.93 ? null : head.clone()); next(p.shut > 0.5 && h <= 0.93 ? head.clone() : null)
  const hat = Hd.clone().multiply(T(0, crown + p.hat + (K.high ?? 0) + K.low * h, 0)).multiply(E3(0, -0.06 + p.tip, 0)).multiply(S(1 + p.squash * 0.35, 1 - p.squash, 1 + p.squash * 0.35)); next(hat.clone())
  const out = h < 0.6, M = []; for (const [s, q] of [[1, p.L], [-1, p.R]]) { const a = at(C, s * 0.135, H - 0.06, 0), b = V3(q[0], q[1] + y0 - 0.16, q[2]).lerp(V3(s * 0.1, drop + 0.2, 0), inn), [e, w] = ik(a, b, UP, LO, V3(s * 0.9, -0.5, -0.5)), f = V3(s * 0.3, 0, 1); next(out ? stands(a, V3().subVectors(e, a), f) : null); const lo = stands(e, V3().subVectors(w, e), f); next(out ? lo.clone() : null); M.push(w) }
  for (const q of [p.fL, p.fR]) next(h > 0.75 ? null : T(q[0], (tall ? tall + 0.045 : 0) + q[1] + (tall ? 0 : h * 0.1), q[2]).multiply(E3(0, q[3])))
  if (K.tool.length) { const t = p.tool; next(t ? T(...t.at).multiply(t.turn) : l === 'S' ? (h > 0.5 ? T(0.42, 0.36, 0.05) : T(M[0].x, M[0].y, M[0].z).multiply(E3(p.twist * 0.5 + 0.1, p.L[3] ?? 0))) : null) }
  if (tall) for (const [s, q] of [[1, p.fL], [-1, p.fR]]) { const k = h ** 1.5, foot = V3(q[0] + s * 0.03, q[1] - 0.0, q[2] - 0.045), topP = V3(s * 0.17, tall + 0.35, -0.06); topP.lerp(V3(s * 1.7, 0.02 - sink, 0.4 * s), k); foot.lerp(V3(s * 0.25, 0.02 - sink, -0.2 * s), k); next(stands(foot, V3().subVectors(topP, foot), V3(0, 0, 1))) }
  if (who === 'beat') { next(p.lit > 0.5 ? null : hat.clone()); next(p.lit > 0.5 ? hat.clone() : null) }
  // the tower: every crate leans a little more than the one below
  X?.parts(p, O, (m) => put(i++, m ?? NONE), { hat, L: M[0], R: M[1], O0 })
  if (who === 'crate') { const m = Hd.clone().multiply(T(0, crown + 0.06 * (1 - h) + p.hat, 0)); for (let q = 0; q < 6; q++) { m.multiply(T(OUT[q] * 0.8, 0, 0)).multiply(E3(0, p.swing * 0.30, -p.sway * 0.30)); next(m.clone().multiply(E3(TURN[q] + p.sway * 0.1 * (q % 2 ? 1 : -1)))); m.multiply(T(0, TOWER[q] + 0.002, 0)) } } }
export { PI, TAU }
