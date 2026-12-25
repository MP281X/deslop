// runs from a into the wall in direction yaw and says what the lens does: into.mjs x z yaw [secs]
import { load, mover, I, H } from './bench.mjs'
const { View } = await import(process.env.EYE ?? '../eye.js')
const [x, z, dir, secs = 1.6] = process.argv.slice(2).map(Number), L = load(), M = mover(L), m = M.me, play = { me: m, at: new Proxy(m, { get: (o, k) => (k === 'wy' ? M.wy ?? m.yaw : o[k]) }), solid: L.solid, canvas: { clientWidth: 382, clientHeight: 678 }, hands: { device: 'touch' }, cut: 0 }, V = new View({ play })
M.put(x, L.solid.floor(x, L.land.at(x, z) + 6, z, 0.2, 0, 40), z, dir); V.set(dir + Math.PI)
for (let f = 0; f < secs * 60; f++) { for (let k = 0; k < 2; k++) M.step(H, I(dir, 1, { yaw: V.yaw })); V.step(1 / 60); if (!(f % 4)) console.log((f / 60).toFixed(2), m.s, m.x.toFixed(1), m.y.toFixed(1), m.z.toFixed(1), 'boom', V.boom.toFixed(1), 'way', V.way, 'rise', V.rise.toFixed(2), 'pitch', V.pitch.toFixed(2), 'plain', V.sweep(V.yaw, V.pitch, 8).toFixed(1), 'now', V.sweep(V.yaw, V.pitch + V.rise, 8).toFixed(1), 'c', L.solid.gap(V.cx, V.cy, V.cz).toFixed(2), 'waits', V.waits, 'f', V.f?.map?.((v) => v.toFixed(1)).join()) }
