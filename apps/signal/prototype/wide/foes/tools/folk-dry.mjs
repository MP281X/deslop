import fs from 'fs'
const O = new URL('../../', import.meta.url).href
globalThis.fetch = async (u) => { const b = fs.readFileSync(new URL(u)); return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) } }
const THREE = await import(O + '../hero/three.module.js')
globalThis.things = { floor: () => 0, folk: null, spots: [] }
const { set, partsOf, KINDS } = await import(O + 'folk-pose.js'), { Folk } = await import(O + 'folk.js')
const D = new Float32Array(16*4); globalThis.beings = { D, tex: { dispose() {} } }
globalThis.eye = { position: new THREE.Vector3(0, 2, 8), getWorldDirection: (v) => v.set(0, 0, -1) }
const kinds = Object.keys(KINDS), me = { x: 0, y: 0, z: 9, v: 0, vx: 0, vz: 0, s: 'run', says: null }
const pen = new THREE.ShaderMaterial(), F = { skin: { pen } }, play = { me, fight: { S: { foes: [] } } }
const f = new Folk(F, play, { a: kinds.map((who, i) => ({ who, x: (i - 5) * 2.2, z: 0, y: 0, yaw: 0, walk: ['trunk', 'light', 'roof', 'beat', 'crate'].includes(who) ? [[(i-5)*2.2, 0], [(i-5)*2.2, -5]] : undefined })) })
await new Promise((r) => setTimeout(r, 400)); if (!f.groups.length) { console.log('no groups'); process.exit(1) }
let bad = {}, jumps = {}, prev = new Map(), t = 0; const dt = 1 / 60, max = {}
const test = (label, T, act) => { for (let u = 0; u < T; u += dt) { t += dt; act?.(u); f.step(t, dt); const B = globalThis.beings.D; for (const m of f.all) for (let i = 0; i < m.names.length; i++) { const o = (m.n + i) * 16, k = m.who + ':' + m.names[i] + i; for (let q = 0; q < 16; q++) if (!Number.isFinite(B[o + q])) bad[label + ' ' + k] = 1; if (B[o + 15] === 0) bad[label + ' never ' + k] = 1; const s = Math.hypot(B[o], B[o+1], B[o+2]); if (s > 0.01) { const p = [B[o+12], B[o+13], B[o+14]], w = prev.get(k); if (w) { const d = Math.hypot(p[0]-w[0], p[1]-w[1], p[2]-w[2]); if (d > 0.22) { const key = label + ' ' + k; jumps[key] = Math.max(jumps[key] ?? 0, +d.toFixed(2)) } } prev.set(k, p) } else prev.delete(k) } } }
test('work', 14)
for (const m of f.all) { me.x = m.x + 0.6; me.z = m.z + 1.4; test('greet ' + m.who, 4); me.s = 'cut'; test('tease ' + m.who, 0.2); me.s = 'run'; test('teased ' + m.who, 3.6); me.s = 'cut'; test('again ' + m.who, 0.2); me.s = 'run'; test('hid ' + m.who, 5); for (const k of ['wave','bow','dance','cheer','trophy','win','flop','laugh']) test(k + ' ' + m.who, 1.5, (u) => (me.says = { k, t: u })); me.says = null }
play.fight.S.foes = [{ x: 0, y: 0, z: 0, hp: 1, s: 'run' }]; test('foe', 4); play.fight.S.foes = []; test('calm', 5)
const J = Object.entries(jumps).filter(([k]) => { const [, a, b] = k.split(' '); return true }); console.log('bad', Object.keys(bad).slice(0, 20)); console.log('jumps', J.length); const by = {}; for (const [k, d] of J) { const l = k.split(' '), part = l.at(-1), w = l[0]; (by[part] ??= {})[w] = Math.max(by[part][w] ?? 0, d) } for (const k in by) console.log(k, JSON.stringify(by[k]))
const c0 = performance.now(); for (let i = 0; i < 2000; i++) { t += dt; f.step(t, dt) } console.log('ms a picture for', f.all.length, ((performance.now() - c0) / 2000).toFixed(3))
process.exit(0)
