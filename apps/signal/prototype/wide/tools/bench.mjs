// loads what tools/dump.mjs wrote: a land without pictures
import fs from 'node:fs'
import { Solid } from '../solid.js'
import { Move, H } from '../move.js'
export const load = (file = process.env.LAND ?? '/tmp/land.json') => { const o = JSON.parse(fs.readFileSync(file)), b = Buffer.from(o.H, 'base64'), N = o.N, s = o.s, A = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), c = (v, a, q) => Math.min(q, Math.max(a, v)); const land = { N, s, H: A, at(x, z) { const u = c((x + 800) / s, 0, N - 1.001), v = c((z + 800) / s, 0, N - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, d = v - j, o = j * N + i; return a + d < 1 ? A[o] + (A[o + 1] - A[o]) * a + (A[o + N] - A[o]) * d : A[o + N + 1] + (A[o + N] - A[o + N + 1]) * (1 - a) + (A[o + 1] - A[o + N + 1]) * (1 - d) } }
  const cells = new Map(); for (const b of o.boxes) for (let i = Math.floor((b.x0 - 0.5) / 12); i <= Math.floor((b.x1 + 0.5) / 12); i++) for (let j = Math.floor((b.z0 - 0.5) / 12); j <= Math.floor((b.z1 + 0.5) / 12); j++) { const k = i * 4096 + j; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(b) }
  const water = (x, z) => { const g = land.at(x, z); if (Math.abs(x + 520) < 95 && Math.abs(z + 430) < 95 && g < 36) return 36; return g < 20 && x > -630 && x < 330 && z < 240 ? 20 : -99 }; const slick = [...(o.slick ?? []), ...(process.env.SLICK ?? '').split(';').filter(Boolean).map((q) => q.split(',').map(Number))]; return { land, winds: o.winds, boxes: o.boxes, solid: new Solid(land, { cells, slick }, { solid: new Map(o.trees) }), water } }
export const mover = (L) => new Move(L.solid, { water: L.water, winds: () => L.winds ?? [] })
export const I = (dir, k = 1, o = {}) => ({ mx: Math.sin(dir) * k, mz: Math.cos(dir) * k, yaw: dir, jump: false, dodge: false, held: false, ...o })
export const rng = (a) => () => (a = (a * 48271) % 2147483647) / 2147483647
export { H }
