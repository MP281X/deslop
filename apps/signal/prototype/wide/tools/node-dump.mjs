// my region alone, built in node: what is solid, without a browser
import fs from 'node:fs'
const R = new URL('../', import.meta.url).href
globalThis.self ??= globalThis
const { Land } = await import(R + 'land.js'), { Kit } = await import(R + 'rec.js'), { default: G } = await import(R + 'folded.js')
const land = new Land(), K = new Kit(land); G.ground(land); const D = G.build(K), T = K, doors = D.doors.map(([x, y, z, yaw]) => ({ x, y, z, yaw }))
const n = doors.length / 2; for (const d of doors) K.onBox(d.x - Math.sin(d.yaw) * 0.2, d.y + 2, d.z - Math.cos(d.yaw) * 0.2, 2.6, 4, 0.98, { ry: d.yaw })
const H = new Float32Array(land.H); fs.writeFileSync('land.json', JSON.stringify({ gates: D.gates, N: land.N, s: land.s, H: Buffer.from(H.buffer).toString('base64'), winds: T.winds, spots: [], trees: [], boxes: T.boxes.map((b) => ({ m: b.m && [...b.m].map((v) => +v.toFixed(6)), h: b.h, r: b.r, tri: b.tri, x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, lo: b.lo, hi: b.hi })) }))
fs.writeFileSync('gates.json', JSON.stringify([...D.gates])); fs.writeFileSync('doors.json', JSON.stringify(doors)); console.log('boxes', T.boxes.length, 'prims', K.prims.length)
