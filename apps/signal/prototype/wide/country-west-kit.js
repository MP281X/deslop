// What the small places of the west share: hands to build with, parts that move, what is said when something rings. Runs in the worker (build) and on the page (live)
import { Block, shape, poly } from './block.js'
import { numberOf } from './regions.js'
import { r, seed } from './kit.js'
import { Frame, PI } from './roofs-kit.js'
export { Frame, PI, r, seed }
const { sin, cos, abs, min, max, hypot, round } = Math
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t) }, wrap = (a) => Math.atan2(sin(a), cos(a)), near = (a, b, k) => a + (b - a) * k, H = 1 / 120
export const BONE = [1, 0.97, 0.90], GREEN = [0.17, 0.52, 0.43], DEEP = [0.10, 0.30, 0.26], GOLD = [1, 0.74, 0.26], K2 = [0.2, 0.18, 0.24], WOOD = [0.62, 0.44, 0.34]
// a turned body: list of [radius, height]
export const lathe = (f, k, x, y, z, L, o = {}) => { const m = L.length - 1; return f.tube(k, L.map(([, h]) => [x, y + h, z]), (u) => L[round(u * m)][0], { n: 12, ...o }) }
// a round floor, its stones laid straight
export const disc = (f, k, y, R, n, o = {}) => f.face(k, [...Array(n)].map((_, i) => { const a = i / n * 2 * PI; return [sin(a) * R, y, cos(a) * R] }), [...Array(n)].map((_, i) => { const a = i / n * 2 * PI; return [sin(a) * R, cos(a) * R] }), o)
// scene.js asks for the regions first: fetched beside, not before
let sc, crowd, voices; if (globalThis.document) { import('./scene.js').then((m) => (sc = m)); import('./folk-crowd.js').then((m) => (crowd = m)); import('../feel-a/sound.js').then((m) => Object.assign((voices = m.VOICES), VOICE)) }
export const paper = () => sc?.LAND.one
// a K for shapes that are made on the page
export const easel = (B) => ({ p: (k) => { B.kd = numberOf(k) + 1; const P = { box: (...a) => (B.box(...a), P), tube: (...a) => (B.tube(...a), P), ball: (...a) => (B.ball(...a), P), tri: (...a) => (B.tri(...a), P), poly: (...a) => (poly(B, ...a), P), l: B.l }; return P }, solid() {}, lamp() {}, light() {} })
// one shape that stands still, only seen where the page wants it
export const still = (A, fn) => { const B = new Block(); fn(new Frame(easel(B), 0, 0, 0)); const { q, all } = shape(B.arrays(), sc.LAND.one); for (const w of all) q.add(w); return q }
// what is not near yet is still made in the first seconds, one place after the other, so nobody stumbles when they come there
const later = []; let wait = 0; export const early = () => { if (later.length && ++wait % 30 === 0 && later[0]() !== false) later.shift() }
// ---- parts that move: all of a place hang in one shape and one set of pen strokes. at: its middle, R: how far off it is seen
export function puppets(A, at, R) { const { THREE, things } = A, M4 = THREE.Matrix4, E = new THREE.Euler(0, 0, 0, 'YXZ'), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S1 = new THREE.Vector3(1, 1, 1), T = new M4(), L = new M4(), B = new Block(), bones = [], all = []; let n = 0, from = -1, mesh = null, on = true
  const part = (fn, o = {}) => { const p = { m: new M4(), n: ++n, on: o.on ?? true, night: o.night }, a = B.E.n; B.bone = p.n; fn(new Frame(easel(B), 0, 0, 0)); for (let i = a; i < B.E.n; i++) bones.push(p.n); all.push(p); return p }
  const set = (p, x, y, z, ry = 0, rx = 0, rz = 0, k = 1) => { p.m.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), k === 1 ? S1.set(1, 1, 1) : S1.set(k, k, k)); G.dirty = true; return p }
  // what of it is solid: boxes [x, y, z, w, h, d] in the part's own room; carried along, they say how fast they go
  const solid = (list) => list.map(([x, y, z, w, h, d]) => { const box = { m: new Array(16).fill(0), h: [w / 2, h / 2, d / 2], at: [x, y, z], x0: 1e9, x1: 1e9, z0: 1e9, z1: 1e9, lo: 0, hi: 0, vx: 0, vy: 0, vz: 0, q: 0 }; things.moving.push({ box }); return box })
  const carry = (m, S, dt, still) => { for (const b of S) { L.copy(m).multiply(T.makeTranslation(...b.at)); const e = L.elements, [w, h, d] = b.h, X = abs(e[0]) * w + abs(e[4]) * h + abs(e[8]) * d, Y = abs(e[1]) * w + abs(e[5]) * h + abs(e[9]) * d, Z = abs(e[2]) * w + abs(e[6]) * h + abs(e[10]) * d; if (b.p && dt && !still) { b.vx = (e[12] - b.p[0]) / dt; b.vy = (e[13] - b.p[1]) / dt; b.vz = (e[14] - b.p[2]) / dt } else b.vx = b.vy = b.vz = 0; b.p = [e[12], e[13], e[14]]; b.x0 = e[12] - X; b.x1 = e[12] + X; b.lo = e[13] - Y; b.hi = e[13] + Y; b.z0 = e[14] - Z; b.z1 = e[14] + Z; L.invert().toArray(b.m) } }
  const away = (S) => { for (const b of S) { b.x0 = b.x1 = b.z0 = b.z1 = 1e9; b.p = null } }
  const make = () => { const b = globalThis.beings; if (!b || !sc || !crowd) return false; if (from >= 0) return true; from = crowd.room(b, n + 1); const a = B.arrays(); a.b = new Float32Array(bones.length); for (let i = 0; i < bones.length; i++) a.b[i] = bones[i] + from; if (a.l) for (let i = 14; i < a.l.length; i += 15) a.l[i] += from; const { q, all: W } = shape(a, sc.LAND.one); q.name = 'qwest'; for (const l of [1, 2, 3]) q.layers.enable(l); for (const w of W) { if (!w.userData.ink) w.layers.enable(3); q.add(w) } mesh = q; sc.scene.add(q); q.visible = false; G.dirty = true; return true }; later.push(make)
  // once a step, after the parts were put: into the list the chip reads. d: how far one is
  const G = { all, part, set, solid, carry, away, dirty: true, write(d, dark) { if (d > R + 60) { if (mesh) mesh.visible = false; return } if (from < 0) { make(); if (from < 0) return } mesh.visible = d < R; if (!mesh.visible || !G.dirty && G.was === dark) return; G.dirty = false; G.was = dark; const N = globalThis.beings.D; for (const p of all) { const i = (from + p.n) * 16; if (p.on && (!p.night || dark)) N.set(p.m.elements, i); else N.fill(0, i, i + 16) } globalThis.beings.dirty = true } }; void on; return G }
// ---- everybody who moves here, computer friends too
export const people = () => globalThis.play?.all ?? []
// a mesh with paint of its own is painted once at the start, wherever one is: so its shader is ready before anybody sees it
export const show = (m, on) => { if (m.userData.seen === undefined) { m.userData.seen = false; m.frustumCulled = false; m.onAfterRender = () => { m.userData.seen = true } } m.visible = on || !m.userData.seen }
// throws one up, as a bed does
export const toss = (M, vy, vx = 0, vz = 0) => { const m = M.me; m.vy = vy; m.vx += vx; m.vz += vz; m.y += 0.02; m.ground = false; m.on = null; M.dived = false; M.go('air'); M.say('bounce') }
// ---- what is heard: name, how loud, where, which
export const cry = (n, k, x, y, z, f = 0) => { const p = globalThis.play, S = p?.fight?.sound, m = p?.move?.me, e = globalThis.eye; if (!S?.A || !m || !voices) return; const X = x - m.x, Z = z - m.z, q = k * max(0, 1 - hypot(X, y - m.y, Z) / 90) ** 1.5; if (q < 0.02) return; const E = e.matrixWorld.elements; S.f = f; S.play(n, q, 0.75 * (X * E[0] + Z * E[2]) / (hypot(X, Z) + 1)) }
const up = (f, n) => f * 2 ** (n / 12), SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]
const VOICE = {
  // a step that was not there: a drop falls into still water, each a note higher
  west_drop: (s, k) => { const f = up(392, SCALE[(s.f ?? 0) % 11]); s.tone(f, 0.9, 0.12 * k, f * 1.01, 'sine'); s.tone(f * 2.02, 0.25, 0.05 * k, f * 2, 'sine'); s.puff(1800, 2, 0.04, 0.12 * k, 700) },
  // a bell that lay under water: its lowest tone first, the rest swims over it
  west_bell: (s, k) => { const f = [98, 116.5, 146.8][Math.floor(s.f ?? 0) % 3]; for (const [q, v, l] of [[1, 0.20, 3.2], [2, 0.12, 2.4], [2.4, 0.09, 1.9], [3, 0.06, 1.5], [4.5, 0.035, 0.9]]) s.tone(f * q, l, v * k, f * q * 0.998, 'sine'); s.puff(1400, 1.2, 0.05, 0.14 * k, 700, { dry: 1 }) },
  west_whole: (s, k) => { for (let i = 0; i < 9; i++) { const f = up(261, SCALE[i]); s.tone(f, 1.8, 0.07 * k, f, 'sine', { wait: i * 0.11 }) } s.puff(300, 0.8, 1.6, 0.16 * k, 900, { in: 1 }) },
  west_out: (s, k) => { s.puff(420, 0.7, 0.9, 0.34 * k, 1100, { in: 0.05 }); s.tone(180, 0.5, 0.08 * k, 420, 'sine') },
  // a lamp as tall as a house is lit; far over the water something opens
  west_lamp: (s, k) => { s.tone(65, 1.6, 0.22 * k, 98, 'sine', { in: 0.2 }); s.tone(196, 1.2, 0.07 * k, 294, 'triangle', { in: 0.4 }); s.puff(200, 0.7, 0.9, 0.2 * k, 1400, { in: 0.4 }) },
  west_open: (s, k) => { for (let i = 0; i < 5; i++) { const f = up(523, SCALE[i]); s.tone(f, 0.9, 0.08 * k, f, 'sine', { wait: i * 0.13 }) } },
  west_baa: (s, k) => { const f = [150, 178, 200, 168, 262][Math.floor(s.f ?? 0) % 5]; for (let i = 0; i < 6; i++) s.tone(f * (1 - i * 0.02), 0.10, 0.10 * k, f * 0.96, 'sawtooth', { wait: i * 0.075 }); s.puff(700, 1.4, 0.5, 0.10 * k, 420) },
  west_pin: (s, k) => { const f = 230 + (Math.floor(s.f ?? 0) * 47) % 210; s.tone(f, 0.12, 0.26 * k, f * 0.7, 'triangle'); s.tone(74, 0.2, 0.2 * k, 48, 'sine'); s.puff(1500, 1.3, 0.05, 0.34 * k, 500, { dry: 1 }) },
  west_roll: (s, k) => { s.puff(110, 0.9, 2.6, 0.5 * k, 190, { in: 0.5 }); s.tone(47, 2.4, 0.16 * k, 62, 'sine', { in: 0.4 }) },
  west_tock: (s, k) => { s.tone(520, 0.10, 0.16 * k, 470, 'triangle'); s.puff(1900, 1.6, 0.03, 0.14 * k, 900, { dry: 1 }) },
  west_cup: (s, k) => { for (let i = 0; i < 7; i++) { const f = 900 - i * 70; s.tone(f, 0.08, 0.10 * k, f * 0.9, 'triangle', { wait: i * 0.09 * (1 - i * 0.05) }) } },
  west_blow: (s, k) => { s.puff(160, 0.6, 1.8, 0.6 * k, 1500, { in: 0.08 }); s.tone(58, 0.9, 0.24 * k, 140, 'sine') },
  // the giant counts under its breath; it turns, and stone grinds on stone
  west_count: (s, k) => { const f = [82, 82, 92, 98, 110, 123, 130][Math.floor(s.f ?? 0) % 7]; s.tone(f, 0.26, 0.20 * k, f * 0.97, 'sawtooth', { in: 0.03 }); s.tone(f * 2, 0.18, 0.05 * k, f * 1.96, 'triangle') },
  west_turn: (s, k) => { s.puff(240, 1.6, 0.6, 0.5 * k, 420); for (let i = 0; i < 5; i++) s.tone(90 + i * 9, 0.09, 0.10 * k, 84, 'sawtooth', { wait: i * 0.1 }) },
  west_puff: (s, k) => { s.puff(500, 0.7, 0.8, 0.6 * k, 160, { in: 0.03 }) },
  // a horn as tall as a house: brass, with breath in it
  west_horn: (s, k) => { const f = up(98, SCALE[(s.f ?? 0) % 11]); s.tone(f, 1.1, 0.15 * k, f, 'sawtooth', { in: 0.03 }); s.tone(f * 2, 0.8, 0.08 * k, f * 2, 'triangle', { in: 0.04 }); s.tone(f * 3, 0.4, 0.03 * k, f * 3, 'sine'); s.puff(500, 0.8, 0.2, 0.14 * k, 260) },
  west_bloom: (s, k) => { for (const [i, w] of [[0, 0], [3, 0.05], [5, 0.1], [7, 0.18]]) { const f = up(98, SCALE[i]); s.tone(f, 2.6, 0.09 * k, f, 'sawtooth', { in: 0.12, wait: w }); s.tone(f * 2, 2.2, 0.06 * k, f * 2, 'triangle', { in: 0.12, wait: w }) } },
}
void min
