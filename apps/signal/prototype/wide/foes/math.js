// Numbers of the figures, without a picture: also for node
import * as THREE from '../../hero/three.module.js'
export const V3 = (...a) => new THREE.Vector3(...a)
export const PI = Math.PI, TAU = PI * 2, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, ease = (t) => t * t * (3 - 2 * t), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), near = (k, dt) => 1 - Math.exp(-k * dt)
export const E3 = (y, x = 0, r = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, r, 'YXZ')), at = (m, x, y, z) => V3(x, y, z).applyMatrix4(m), dir = (m, x, y, z) => V3(x, y, z).transformDirection(m)
export const looks = (o, z, up) => { const f = z.clone().normalize(), x = V3().crossVectors(up, f).normalize(); return new THREE.Matrix4().makeBasis(x, V3().crossVectors(f, x), f).setPosition(o) } // at o, its z along z
export const stands = (o, y, front) => { const u = y.clone().normalize(), x = V3().crossVectors(u, front).normalize(); return new THREE.Matrix4().makeBasis(x, u, V3().crossVectors(x, u)).setPosition(o) } // at o, its y along y
// two bones from a towards b, the joint on the side of pole
export const ik = (a, b, l1, l2, pole) => { const d = V3().subVectors(b, a), L = clamp(d.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.998); d.normalize(); const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize(), c = clamp((l1 * l1 + L * L - l2 * l2) / (2 * l1 * L), -1, 1); return [a.clone().addScaledVector(d, c * l1).addScaledVector(p, Math.sqrt(1 - c * c) * l1), a.clone().addScaledVector(d, L)] }
// poses are lists of [when, what differs]; between them everything glides
export const keys = (base, L) => L.map(([t, p]) => [t, { ...base, ...p }]), pose = (L, u, out) => { let i = 0; while (i < L.length - 2 && u > L[i + 1][0]) i++; const [a, A] = L[i], [b, B] = L[Math.min(i + 1, L.length - 1)], t = b > a ? clamp((u - a) / (b - a)) : 1, k = A.sharp || B.sharp ? t : ease(t); for (const q in A) if (q !== 'sharp') out[q] = lerp(A[q], B[q], k); return out }
// the same pose, left for right
export const mirror = (p) => { const o = {}; for (const k in p) { const f = k[0], g = f === 'R' ? 'L' : f === 'L' ? 'R' : f === 'l' && k !== 'le' && k !== 'lo' ? 'r' : f === 'r' && k !== 'ro' ? 'l' : f; const flip = ['Rx', 'Lx', 'Ra', 'La', 'mx', 'mY', 'mR', 'lx', 'rx', 'ltw', 'rtw', 'tw', 'ro', 'hx'].includes(k) ? -1 : 1; o[g + k.slice(1)] = typeof p[k] === 'number' ? p[k] * flip : p[k] } return o }
