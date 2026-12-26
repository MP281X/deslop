// the beast against a wall at every angle, low walls, and corners
import { load, mover, I, H } from './bench.mjs'
import { mount } from '../ride.js'
const L = load(), M = mover(L), m = M.me, hp = Math.hypot, P = Math.PI
for (const a of [0, 0.3, 0.6, 0.9, 1.2]) { M.put(61, 60, 262, P / 2 + a); mount(M, 12); let lo = 99, s = '', x = m.x, z = m.z, d = 0; for (let i = 0; i < 3 / H; i++) { M.step(H, I(P / 2 + a)); lo = Math.min(lo, m.v); d += hp(m.x - x, m.z - z); x = m.x; z = m.z; if (i % 60 === 0) s += m.v.toFixed(0) + ' ' } console.log('off', a, 'speed', s, 'slowest', lo.toFixed(1), 'way', d.toFixed(0), 'm end', m.x.toFixed(1), m.y.toFixed(1), m.z.toFixed(1), m.s) }
M.put(58, 60, 290, -P / 2); mount(M, 12); let hi = 0; for (let i = 0; i < 2 / H; i++) { M.step(H, I(-P / 2)); hi = Math.max(hi, m.y) } console.log('low wall at the edge: end', m.x.toFixed(1), m.y.toFixed(1), 'highest', hi.toFixed(1))
