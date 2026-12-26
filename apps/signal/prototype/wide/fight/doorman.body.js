// The Doorman's bones, out of his rules: which of his poses fits what he is doing. ../foes/doorman.js dresses them
import { poseBoss, bonesBoss } from '../../feel-a/pose.js'
import { own, THREE } from '../scene.js'
const ROOM = { waits: 1 }, X = new THREE.Vector3(), A = new THREE.Vector3(), N = new THREE.Vector3(), v = (o, a) => o.set(a[0], a[1], a[2])
// light in his own doorway while one can go in: the same light as in the open doors of the square
let lit = null
export const light = () => (lit ??= (() => { const G = own([0, -999, 0], { glow: (P) => P.box(0, 0, 0, 1.34, 3.4, 0.02, { tint: [1.5, 1.32, 0.95], line: false }) }, () => {}).G; G.matrixAutoUpdate = false; G.visible = false; return G })())
const shine = (f, b) => { const G = light(), on = f.s === 'stuck' && !!f.b.reach; G.visible = on; if (!on) return; const d = b.bones.door; v(A, d.A); v(N, b.bones.face); X.copy(A).cross(N); G.matrix.makeBasis(X, A, N).setPosition(d.c[0] + N.x * 0.03, d.c[1] + N.y * 0.03, d.c[2] + N.z * 0.03); G.matrixWorldNeedsUpdate = true }
export function body(f, dt, t) { const b = (f.body ??= { sim: { time: 0, room: ROOM }, walk: 0, flinch: 0, y: 0, eyeing: 0 }), s = f.s, calm = s === 'works'; b.sim.time = t
  Object.assign(b, { x: f.x, z: f.z, base: f.y, yaw: f.yaw, face: f.face, t: f.t, k: f.k, i: f.blowN, b: f.b, back: f.back, how: f.how, vx: f.vx, vz: f.vz, walk: f.walk, worn: f.worn, dmg: f.face === 2 ? 1 : 0, fl: f.fl ?? 0, flPart: 'body', stop: f.stop, tgt: f.tgt, calm, s: calm ? 'wait' : s === 'home' || s === 'leaves' ? 'idle' : s, open: f.open > 0 || f.alone ? 1 : 0 })
  if (f.flinch_) { b.flinch = 1; f.flinch_ = 0 } b.flinch *= Math.exp(-9 * dt); b.eyeing += ((s === 'idle' ? 1 : 0) - b.eyeing) * Math.min(1, dt * 6); poseBoss(b, dt, t); b.bones = bonesBoss(b); shine(f, b); return b }
