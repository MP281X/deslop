// what the lens finds round one place while climbing there: node pocket.mjs x y z yawOfWall
import { load, mover, I, H } from './bench.mjs'
import { View } from '../eye.js'
const L = load(), M = mover(L), m = M.me, S = L.solid; const [X, Y, Z] = process.argv.slice(2).map(Number)
const V = new View({ play: { me: m, at: new Proxy(m, { get: (o, k) => (k === 'wy' ? M.wy ?? m.yaw : o[k]) }), solid: S, canvas: { clientWidth: 382, clientHeight: 678 }, hands: { device: 'touch' }, cut: 0 } }); M.put(X, Y, Z, 0); V.solid.around(m, 13); V.set(0); V.step(1 / 60)
for (const p of [-0.6, -0.3, 0.1, 0.5, 0.9]) console.log('pitch', p, Array.from({ length: 16 }, (_, i) => V.sweep(i * Math.PI / 8 - Math.PI, p, 8).toFixed(1).padStart(4)).join(' '))
console.log('yaw      ', Array.from({ length: 16 }, (_, i) => (i * Math.PI / 8 - Math.PI).toFixed(1).padStart(4)).join(' ')); S.take(X - 2, Y - 1, Z - 2, X + 2, Y + 3, Z + 2); for (const b of S.list) console.log(b.h?.map((v) => v.toFixed(2)).join('x'), 'x', b.x0.toFixed(1), b.x1.toFixed(1), 'z', b.z0.toFixed(1), b.z1.toFixed(1), 'y', b.lo.toFixed(1), b.hi.toFixed(1))
