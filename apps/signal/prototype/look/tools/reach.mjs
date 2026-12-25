// How far each weapon really gets, against what look/blows.js says: node look/tools/reach.mjs [weapon]     no browser
import * as THREE from '../../hero/three.module.js'
import { Body } from '../body.js'
import { ARMS, LONG, THICK } from '../arms.js'
import { BLOWS } from '../blows.js'
class Pile { box() { return this } mesh() { return { children: [{ material: { uniforms: {}, vertexShader: '', fragmentShader: '' } }] } } }
const V = (...a) => new THREE.Vector3(...a), U = { uT: { value: 0 }, uLoud: { value: new THREE.Color() } }, F = new Body({ M: { plain: { uniforms: {}, vertexShader: '', fragmentShader: '' } }, inks: [], solid: [], scene: { add() {} }, U, Pile }, 3, { sheet: [null, null] })
for (const k of process.argv[2] ? [process.argv[2]] : ARMS) { F.hold(k); for (const m of ['l1', 'l2', 'l3', 'h', 'a1', 'a2']) { const b = BLOWS[k][m[0] === 'a' ? 'air' : m]; F.last = null; F.named = null; for (let i = 0; i < 40; i++) { U.uT.value += 1 / 60; F.place(0, 0, 0, 0).play('idle', i / 60, { dt: 1 / 60 }) }
  let far = 0, front = 0, lo = 9, hi = -9, low = 9, top = 0; const Y = m[0] === 'a' ? 1.5 : 0; F.place(0, Y, 0, 0); F.last = null; for (let t = 0; t < b.end; t += 1 / 240) { U.uT.value += 1 / 240; F.place(0, Y, 0, 0).play(m, t, { at: b.at, end: b.end, dt: 1 / 240 }); if (!F.swing) continue; const T = F.bones[11], pts = k === 'shield' ? [0, 1, 2, 3, 4, 5, 6, 7].map((i) => V(-0.12, Math.cos(i * 0.785) * 0.37, Math.sin(i * 0.785) * 0.37)) : [V(0, 0, LONG[k][0]), ...(k === 'hammer' ? [V(0, 0.23, 0.72), V(0, -0.23, 0.72)] : k === 'hook' ? [V(0, 0.2, 1.0), V(0, 0.36, 0.8)] : [])]
    for (const p of pts) { p.applyMatrix4(T); const d = Math.hypot(p.x, p.z), a = Math.atan2(p.x, p.z); if (d > far) far = d; if (Math.abs(a) < 0.5) front = Math.max(front, d); if (d > 0.7) { lo = Math.min(lo, a); hi = Math.max(hi, a) } low = Math.min(low, p.y - Y); top = Math.max(top, p.y - Y) } }
  console.log(k.padEnd(9), m, 'drawn', far.toFixed(2), 'ahead', front.toFixed(2), 'from', lo.toFixed(2), 'to', hi.toFixed(2), 'height', low.toFixed(2), top.toFixed(2), '   table', b.reach, b.arc) } }
