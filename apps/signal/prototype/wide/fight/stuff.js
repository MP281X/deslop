// What finds.js decides, to be seen: chests whose lid flies open, charms that hang turning in the air, lamps that wait to be lit, and at night the shades
import { own, scene, solid, THREE } from '../scene.js'
import { inks } from '../kit.js'
import { Skin } from '../../look/cut.js'
import { tool, LONG } from '../../look/cast.js'
import { clamp, near, hyp } from './math.js'
const BONE = [1, 0.96, 0.88], RED = [1, 0.30, 0.13], K = [0.13, 0.10, 0.19], DARK = [0.30, 0.27, 0.38], FIRE = [1, 0.46, 0.20], PI = Math.PI
const thing = (parts) => { const G = own([0, -999, 0], parts, () => {}).G; for (const m of G.children) for (const l of [1, 2, 3]) m.layers.enable(l); return G }, soft = (v) => v * v * (3 - 2 * v)
export class ChestFigure {
  constructor(night) { const A = night ? K : RED, B = night ? DARK : BONE
    this.G = thing({ plain: (P) => { P.box(0, 0.29, 0, 1.08, 0.50, 0.70, { tint: A }).box(0, 0.045, 0, 1.16, 0.09, 0.78, { tint: K }); for (const x of [-1, 1]) { P.box(x * 0.42, 0.29, 0, 0.11, 0.54, 0.75, { tint: B, bevel: 0.02 }); P.tube([[x * 0.55, 0.40, -0.10], [x * 0.64, 0.33, -0.08], [x * 0.64, 0.33, 0.08], [x * 0.55, 0.40, 0.10]], 0.025, { tint: K, n: 6 }) } P.box(0, 0.552, 0, 0.94, 0.02, 0.56, { tint: K, bevel: 0.004, bare: 1 }) }, ...(night ? { glow: (P) => { for (const x of [-1, 1]) P.ball(x * 0.17, 0.32, 0.345, 0.055, { tint: [0.72, 0.80, 1], line: false }) } } : {}) })
    // the lid turns about its back edge. It is a face: two slits, and the lock is its tongue
    this.lid = thing({ plain: (P) => { for (let i = 0; i < 5; i++) { const a = PI * (i + 0.5) / 5, y = Math.sin(a) * 0.20 + 0.03, z = 0.36 + Math.cos(a) * 0.30; P.box(0, y, z, 1.10, 0.10, 0.27, { rx: PI / 2 - a, tint: B, bevel: 0.02 }) } for (const x of [-1, 1]) P.box(x * 0.42, 0.13, 0.36, 0.12, 0.27, 0.80, { tint: A, bevel: 0.03 }); P.box(0, -0.02, 0.73, 0.20, 0.24, 0.07, { tint: K, bevel: 0.02 }).box(0, -0.05, 0.775, 0.06, 0.09, 0.02, { tint: B, bevel: 0.005 }); for (const x of [-1, 1]) P.box(x * 0.20, 0.13, 0.725, 0.15, 0.045, 0.03, { rz: x * 0.25, tint: K, bevel: 0.005 }) } })
    this.G.add(this.lid); this.lid.position.set(0, 0.56, -0.36); this.v = 0; this.a = 0 }
  show(c, dt) { const G = this.G, u = c.shake ?? 0; G.position.set(c.x, c.y, c.z); G.rotation.set(0, c.yaw, u * 0.05 * Math.sin(u * 40)); G.scale.set(1 + 0.08 * u * Math.sin(u * 12), 1 - 0.12 * u * Math.sin(u * 12), 1); const h = Math.min(dt, 0.03), want = c.open ? 1.95 : u * 0.22 * Math.abs(Math.sin(u * 14)); this.v += ((want - this.a) * (c.open ? 150 : 900) - this.v * (c.open ? 9 : 40)) * h; this.a += this.v * h; this.lid.rotation.x = -this.a }
}
// each charm says what it does by its shape: a cut and its echo, a sun, a stone that falls, a foot that slips away, a nail, a ram's head, a claw
const SHAPE = {
  echo: (P) => { for (const [k, w, t] of [[0, 0.075, RED], [1, 0.045, BONE]]) P.tube(Array.from({ length: 9 }, (_, i) => { const a = -1.15 + 2.3 * i / 8, R = 0.30 - k * 0.02; return [Math.cos(a) * R - 0.08 - k * 0.17, Math.sin(a) * R, 0.02] }), (u) => 0.012 + w * Math.sin(u * PI), { tint: t, n: 7 }) },
  sun: (P) => { P.tube([[0, 0, -0.05], [0, 0, 0.05]], 0.155, { tint: RED, n: 14 }); for (let i = 0; i < 9; i++) { const a = i / 9 * PI * 2; P.box(Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0, 0.13, 0.055, 0.06, { rz: a, tint: BONE, bevel: 0.015 }) } },
  weight: (P) => { P.box(0, 0.04, 0, 0.36, 0.30, 0.24, { tint: RED, bevel: 0.06 }).box(0, -0.17, 0, 0.44, 0.11, 0.30, { tint: BONE, bevel: 0.03 }).tube([[-0.10, 0.18, 0], [-0.09, 0.30, 0], [0.09, 0.30, 0], [0.10, 0.18, 0]], 0.035, { tint: BONE, n: 7 }) },
  nail: (P) => { P.tube([[0, 0.22, 0], [0, -0.12, 0]], 0.062, { tint: BONE, n: 6 }).tube([[0, -0.12, 0], [0, -0.38, 0]], (u) => 0.062 * (1 - u) + 0.004, { tint: BONE, n: 6 }).box(0, 0.26, 0, 0.36, 0.10, 0.30, { tint: RED, bevel: 0.03 }).box(0.17, -0.30, 0, 0.17, 0.045, 0.05, { rz: 0.5, tint: K, bevel: 0.01 }).box(-0.17, -0.30, 0, 0.17, 0.045, 0.05, { rz: -0.5, tint: K, bevel: 0.01 }) },
  ram: (P) => { P.box(0, 0, 0, 0.24, 0.40, 0.24, { tint: RED, bevel: 0.05 }).box(0, -0.18, 0.05, 0.17, 0.16, 0.24, { tint: K, bevel: 0.03 }); for (const s of [-1, 1]) P.tube(Array.from({ length: 10 }, (_, i) => { const a = 1.9 - i * 0.52, R = 0.17 - i * 0.008; return [s * (0.21 + Math.cos(a) * R), 0.06 + Math.sin(a) * R, i * 0.012] }), (u) => 0.062 - 0.045 * u, { tint: BONE, n: 7 }) },
  claw: (P) => { P.box(0, -0.18, 0, 0.42, 0.17, 0.20, { tint: RED, bevel: 0.05 }); for (const [x, l] of [[-0.15, 0.9], [0, 1.05], [0.15, 0.9]]) P.tube(Array.from({ length: 7 }, (_, i) => { const u = i / 6; return [x + 0.02, -0.10 + 0.46 * l * u, 0.03 + 0.20 * u * u] }), (u) => 0.062 * (1 - u) + 0.006, { tint: BONE, n: 6 }) },
  step: (P) => { P.box(-0.05, 0.12, 0, 0.16, 0.30, 0.16, { rz: 0.15, tint: RED }).box(0.04, -0.09, 0, 0.36, 0.14, 0.18, { tint: RED }).box(0.04, -0.18, 0, 0.40, 0.05, 0.21, { tint: K, bevel: 0.015 }); for (let i = 0; i < 3; i++) P.box(-0.26 - i * 0.02, 0.16 - i * 0.12, 0, 0.18 - i * 0.03, 0.045, 0.05, { rz: -0.2, tint: BONE, bevel: 0.015 }) },
}
export class CharmFigure {
  constructor(k) { this.k = k; this.G = thing({ plain: SHAPE[k] }); }
  show(c, t) { const G = this.G, up = clamp(c.t / 0.3), y = c.rest ? 0.82 + 0.07 * Math.sin(t * 2.4) : 0.4; this.y = (this.y ?? y) + (y - (this.y ?? y)) * 0.12; G.position.set(c.x, c.y + this.y, c.z); G.rotation.set(0, c.rest ? t * 1.7 : c.t * 9, 0); G.scale.setScalar(1.25 * soft(up)) }
}
// a weapon stands on its end and turns: the very one the hero will hold
export class ArmFigure {
  constructor(F, k) { this.k = k; const s = (this.skin = new Skin(F.mat, F.skin.pen, inks)); s.part(0, tool(k)); s.done(); s.write([new THREE.Matrix4()]); this.G = new THREE.Group(); this.G.add(s.mesh); s.mesh.rotation.x = -PI / 2; solid.push(s.mesh); for (const l of [1, 2, 3]) s.mesh.layers.enable(l); s.lines.layers.enable(3); scene.add(this.G) }
  show(c, t) { const G = this.G, y = (c.rest ? 0.16 + 0.05 * Math.sin(t * 2.4) : 0.3) + (LONG[this.k]?.[1] ?? 0.3); this.y = (this.y ?? y) + (y - (this.y ?? y)) * 0.12; G.position.set(c.x, c.y + this.y, c.z); G.rotation.set(0, c.rest ? t * 1.3 : c.t * 9, c.rest ? 0.10 : c.t * 7); G.scale.setScalar(1.15 * soft(clamp(c.t / 0.25))) }
}
// a post with a paper lamp. Cold it is grey and hangs; a hit makes it smoulder, and then it stands bright
export class LampFigure {
  constructor() { const wood = K, paper = (P, tint, o = {}) => P.ball(0, 0, 0, 0.27, { tint, sq: 1.18, n: 14, ...o }); this.G = thing({ plain: (P) => P.box(0, 0.10, 0, 0.50, 0.24, 0.50, { tint: DARK }).tube([[0, 0.1, 0], [0.02, 1.3, 0], [0, 2.62, 0], [0.12, 2.80, 0], [0.42, 2.84, 0]], (u) => 0.062 - 0.022 * u, { tint: wood, n: 7 }).box(0.42, 2.80, 0, 0.09, 0.14, 0.09, { tint: RED, bevel: 0.02 }) })
    this.cold = thing({ plain: (P) => paper(P, [0.60, 0.58, 0.70]) }); this.hot = thing({ glow: (P) => paper(P, FIRE, { line: true }) }); this.caps = thing({ plain: (P) => { for (const y of [-1, 1]) P.tube([[0, y * 0.27, 0], [0, y * 0.34, 0]], 0.12, { tint: wood, n: 9 }); P.tube([[0, 0.33, 0], [0, 0.52, 0]], 0.014, { tint: wood, n: 5, line: false }).box(0, -0.42, 0, 0.05, 0.14, 0.05, { tint: RED, bevel: 0.01 }) } }); this.hang = this.caps; this.hang.add(this.cold, this.hot); this.cold.position.set(0, 0, 0); this.hot.position.set(0, 0, 0); this.G.add(this.hang) }
  // out again, for the next day
  dark(things) { if (!this.lamp) return; const i = things.lamps.indexOf(this.lamp); if (i >= 0) things.lamps.splice(i, 1); this.lamp = null; this.at = undefined }
  show(l, t, things) { const G = this.G, k = l.lit ? 1 : l.k, s = Math.sin(t * 1.9 + l.x) * 0.06 + (l.k && !l.lit ? 0.12 * Math.sin(t * 17) * (1 - l.k) : 0); G.position.set(l.x, l.y, l.z); G.rotation.y = l.yaw; this.hang.position.set(0.42, 2.26, 0); this.hang.rotation.set(s * 0.6, 0, s); this.cold.visible = !l.lit; this.hot.visible = k > 0.02; const q = l.lit ? 1 + 0.35 * Math.exp(-(t - (this.at ??= t)) * 5) : 0.25 + 0.78 * soft(k); this.hot.scale.setScalar(l.lit ? q : k > 0.93 ? 1.02 : q); if (l.lit && !this.lamp) things.lamps.push((this.lamp = [l.x + Math.cos(l.yaw) * 0.42, l.y + 2.2, l.z - Math.sin(l.yaw) * 0.42, '#ff9a48'])) }
}
// a lump of ink out of the last one, something of somebody stuck in it
export class LumpFigure {
  constructor(F, k) { this.ink = thing({ plain: (P) => { P.ball(0, 0.24, 0, 0.40, { tint: [0.10, 0.08, 0.15], sq: 0.72, n: 12 }).ball(0.30, 0.10, 0.12, 0.17, { tint: [0.10, 0.08, 0.15], sq: 0.7 }).ball(-0.26, 0.09, -0.16, 0.15, { tint: [0.10, 0.08, 0.15], sq: 0.7 }) } }); this.arm = new ArmFigure(F, k); this.G = new THREE.Group(); scene.add(this.G); this.G.add(this.ink, this.arm.G) }
  show(l, t) { const j = 1 + 0.05 * Math.sin(t * 5 + l.yaw * 3); this.ink.position.set(l.x, l.y, l.z); this.ink.scale.set(j, 2 - j, j); this.ink.rotation.y = l.yaw; const A = this.arm.G; A.position.set(l.x, l.y + 0.75, l.z); A.rotation.set(0.25, l.yaw + t * 0.4, 0.35); A.scale.setScalar(1.1) }
}
// a blow on its way from one to the other: a red clot with a bone heart, drawn long by its speed
export class PassFigure {
  constructor() { this.G = thing({ glow: (P) => { P.ball(0, 0, 0, 0.30, { tint: [0.96, 0.16, 0.06], sq: 0.9, n: 14, line: true }); for (const [x, z, r] of [[0.1, -0.42, 0.16], [-0.09, -0.68, 0.10], [0.03, -0.92, 0.06]]) P.ball(x, 0, z, r, { tint: [0.96, 0.16, 0.06], n: 9, line: true }); for (const x of [-1, 1]) P.ball(x * 0.10, 0.10, 0.23, 0.075, { tint: BONE, line: false }) } }) }
  show(p) { const G = this.G, x = p.x, y = p.y + 0.45, z = p.z, o = this.was === p ? this.at : [p.by.x, y, p.by.z], X = x - o[0], Y = y - o[1], Z = z - o[2]; if (hyp(X, Y, Z) > 0.02) { this.yaw = Math.atan2(X, Z); this.up = Math.atan2(-Y, hyp(X, Z)) } this.was = p; this.at = [x, y, z]; G.position.set(x, y, z); G.rotation.set(this.up ?? 0, this.yaw ?? 0, p.t * 14, 'YXZ'); const j = p.s === 'on' ? 1.35 : 1; G.scale.set(j, j, p.s === 'on' ? 2 : 1.3) }
}
// pictures for the rules: made when first needed, kept, used again
export class Stuff {
  constructor(finds, things, F) { this.F = F; this.finds = finds; this.things = things; this.of = new Map(); this.free = {}; const early = []; for (const p of finds.S.props) if (p.kind !== 'call' && p.kind !== 'screen') early.push(this.figure(p).G); for (const k of Object.keys(SHAPE)) { const f = new CharmFigure(k); f.G.visible = false; (this.free['charm' + k] ??= []).push(f); early.push(f.G) } for (const k of new Set(['blade', ...finds.S.props.map((p) => p.arm).filter(Boolean)])) { const f = new ArmFigure(this.F, k); f.G.visible = false; (this.free['charm' + k] ??= []).push(f); early.push(f.G) } { const f = new PassFigure(); f.key = 'pass'; f.G.visible = false; (this.free.pass ??= []).push(f); early.push(f.G) } this.early = early }
  figure(p) { let f = this.of.get(p); if (f) return f; const k = p.kind + (p.k && (p.kind === 'charm' || p.kind === 'lump') ? p.k : p.night ? 'n' : ''); f = this.free[k]?.pop() ?? (p.kind === 'chest' ? new ChestFigure(p.night) : p.kind === 'charm' ? (SHAPE[p.k] ? new CharmFigure(p.k) : new ArmFigure(this.F, p.k)) : p.kind === 'lump' ? new LumpFigure(this.F, p.k) : p.kind === 'lamp' || p.kind === 'wick' ? new LampFigure() : p.kind === 'pass' ? new PassFigure() : null); f.key = k; if (k.startsWith('charm')) f.y = undefined; this.of.set(p, f); return f }
  show(S, m, t, dt) { const seen = new Set(), one = (p) => { if (p.kind === 'call' || p.kind === 'screen') return; seen.add(p); const f = this.figure(p), far = hyp(p.x - m.x, p.z - m.z) > 180; f.G.visible = !far; if (far) return; if (p.kind === 'lamp') f.show(p, t, this.things); else if (p.kind === 'wick') { if (!p.lit) f.dark(this.things); f.show(p, t, this.things); f.G.rotation.x = 1.35 * p.tip } else if (p.kind === 'chest') f.show(p, dt); else f.show(p, t) }
    for (const p of S.props) one(p); for (const [p, f] of this.of) if (!seen.has(p)) { f.G.visible = false; f.dark?.(this.things); this.of.delete(p); (this.free[f.key] ??= []).push(f) } }
}
