// What he carries. The shapes come out of Blender (tools/arms.py writes gear.js); here is what the body must know about them
import { HEAD, DATA } from './gear.js'
import { M24 } from './cut.js'
export const ARMS = ['blade', 'spear', 'shield', 'hook', 'hammer', 'umbrella']
// how far it reaches ahead of the fist and behind it, held in its middle
export const LONG = { blade: [1.27, 0.22], spear: [1.47, 0.66], shield: [0.37, 0.37], hook: [1.03, 0.33], hammer: [0.89, 0.40], umbrella: [1.12, 0.235] }
// balls along it that must stay out of the cape: [how far ahead, how thick]
export const THICK = { blade: [[0.23, 0.045], [0.43, 0.05], [0.64, 0.05], [0.84, 0.05], [1.05, 0.045], [1.27, 0.04], [-0.2, 0.045]], spear: [[-0.66, 0.065], [-0.58, 0.06], [-0.5, 0.055], [-0.3, 0.045], [-0.12, 0.045], [0.06, 0.045], [0.25, 0.045], [0.5, 0.045], [0.75, 0.06], [0.95, 0.06], [1.13, 0.09], [1.3, 0.06], [1.47, 0.04]], shield: [], hook: [[-0.33, 0.065], [-0.22, 0.06], [0.1, 0.05], [0.25, 0.05], [0.38, 0.05], [0.5, 0.055], [0.6, 0.06], [0.7, 0.065], [0.86, 0.12, 0], [0.86, 0.16, 0.20], [0.72, 0.05, 0.36]], hammer: [[-0.40, 0.065], [-0.28, 0.06], [0.1, 0.05], [0.25, 0.055], [0.38, 0.055], [0.5, 0.06], [0.72, 0.15, 0], [0.72, 0.15, 0.13], [0.72, 0.15, -0.13], [0.88, 0.05]], umbrella: [[-0.25, 0.06], [-0.2, 0.05], [0.25, 0.08], [0.45, 0.08], [0.7, 0.06], [0.95, 0.045], [1.12, 0.035]] }
let raw = null
// a shape as cut.js wants it. Its own colour is a red below nought, as strong as the light in that corner
export function shape(k) { if (!raw) { const s = atob(DATA); raw = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) raw[i] = s.charCodeAt(i) } const [at, n, m] = HEAD[k]; let o = at; const get = (T, c) => { const a = new T(raw.buffer, o, c); o += a.byteLength; return a }, L = get(Int16Array, m * 14), P = get(Int16Array, n * 9), U = get(Int16Array, n * 6), N = get(Int8Array, n * 3), T = get(Uint8Array, n * 9), E = get(Uint8Array, n), q = { p: Array.from(P, (v) => v / 8000), u: Array.from(U, (v, i) => (i % 2 ? M24 - v / 8000 : v / 8000)), n: [], t: [], e: [], l: [] }
  for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { q.n.push(N[i * 3] / 127, N[i * 3 + 1] / 127, N[i * 3 + 2] / 127); const own = E[i] & 2, t = i * 9 + j * 3; q.t.push(own ? -T[t] / 200 : T[t] / 200, own ? 0 : T[t + 1] / 200, own ? 0 : T[t + 2] / 200); q.e.push(E[i] & 1) }
  for (let i = 0; i < m; i++) q.l.push(Array.from(L.subarray(i * 14, i * 14 + 14), (v, j) => v / (j < 6 ? 8000 : 800))); return q }
