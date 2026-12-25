// The Stray's moves as numbers, for the picture and for the rules (runs in node). Lengths in its own measure: K metres each
export const K = 3
const PI = Math.PI, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, ease = (t) => t * t * (3 - 2 * t)
// what each blow is: tell and dur in seconds, what it covers in metres (from where it stands, ahead = yaw), up: jump over it, stuck: after it the beak sits in the ground and all lies open
export const BLOWS = {
  snap: { tell: 1.0, dur: 0.20, shape: { k: 'lane', w: 2.7, a: 0, l: 12 } },
  sweep: { tell: 0.95, dur: 0.42, up: 0.9, shape: { k: 'wedge', w: PI / 2, a: 0, l: 8.4, turn: PI / 2 } }, // to b.side: 1 its left
  stamp: { tell: 1.15, dur: 0.22, stuck: 1, shape: { k: 'lane', w: 2.4, a: 1, l: 11 } },
  breach: { tell: 1.3, dur: 0.75, stuck: 1, sure: 1, shape: { k: 'lane', w: 3.2, a: -4, l: 11 } }, // out of the deep: before it one sees the wave alone
  // the second half
  reap: { tell: 0.9, dur: 0.36, up: 0.9, shape: { k: 'wedge', w: 1.5, a: 0, l: 9.5 } },
  crash: { tell: 1.1, dur: 0.20, stuck: 1, shape: { k: 'lane', w: 2.6, a: 0, l: 11.5 } },
  flail: { tell: 1.1, dur: 0.95, up: 1.0, shape: { k: 'disc', l: 9.6 } }, // the lamp itself, once round
}
// h: keel over the ground, p: bow up, r: roll, yw: turned, fz: ahead, wf wa: how far bow and stern half stand open (-0.8 shut, 0 a boat, 1.2 flat), bend: the bow against the stern, lx ly lz: the lamp, lid: 1 shut
// oars: row (they pull), limp, out (straight up like posts), aL aR (a whole side lifted), sL sR (that side swung ahead or back), arm (the four in front reach), ax ay az (where to, from the bow half's root), bx by bz the second pair
export const BASE = { h: 0.62, p: 0, r: 0, yw: 0, fz: 0, wf: 0, wa: 0, bend: 0, sy: 0, lx: 0, ly: 2.55, lz: 3.1, lid: 0, row: 0, limp: 0, out: 0, aL: 0, aR: 0, sL: 0, sR: 0, arm: 0, ax: 1.2, ay: 1.5, az: 2.2, bx: 1.5, by: 0.9, bz: 1.8, cross: 0, spin: 0, shake: 0, trail: 0, deep: 0 }
export const REAR = { ...BASE, h: 1.42, r: PI, p: -0.02, wf: -0.20, wa: -0.18, bend: 1.22, ly: 2.2, lz: 2.3, arm: 1, ax: 1.15, ay: 1.7, az: 1.5, bx: 1.45, by: 1.05, bz: 1.15 }
const FLAT = { wf: 1.02, wa: 0.92, lid: 0, lx: 1.7, ly: 0.8, lz: 2.0 }, NOSE = { p: -0.62, h: 1.72, fz: 0.5 }, BACK = { p: -0.44, h: 1.18, fz: 0.3, r: PI * 2, bend: 0, limp: 1, arm: 0 }
// 0 to 1 the sign, 1 to 2 the blow, 2 to 3 back
const M = {
  snap: [[0, {}], [0.35, { fz: -0.30, wf: 0.55, wa: 0.35, p: 0.12, lid: 1, lz: 2.2, ly: 2.7 }], [0.85, { fz: -0.55, wf: 1.0, wa: 0.75, p: 0.24, h: 0.72, lid: 1, lz: 1.6, ly: 2.9 }], [1, { fz: -0.60, wf: 1.05, wa: 0.8, p: 0.25, h: 0.72, lid: 1, lz: 1.5, ly: 2.9 }], [1.7, { sharp: 1, fz: 1.05, wf: -0.44, wa: -0.46, p: -0.04, h: 0.55, lid: 1, lz: 2.4, ly: 2.7 }], [2, { fz: 1.10, wf: -0.45, wa: -0.48, p: -0.05, h: 0.52, lid: 1, lz: 3.0, ly: 2.6 }], [3, {}]],
  sweep: [[0, {}], [0.5, { r: -0.26, aL: 1, sL: 0.8, wf: 0.15, yw: -0.16, lx: -1.2, ly: 2.6, lz: 2.4 }], [1, { r: -0.32, aL: 1.15, sL: 1, wf: 0.18, yw: -0.22, h: 0.7, lx: -1.5, ly: 2.6, lz: 2.2, lid: 1 }], [1.18, { sharp: 1, r: 0.16, aL: 0.0, sL: 0.9, yw: -0.05, h: 0.5, lid: 1, lx: -0.6 }], [1.85, { sharp: 1, r: 0.18, aL: 0.0, sL: -1, yw: 0.28, h: 0.5, lid: 1, lx: 0.9 }], [2, { r: 0.12, sL: -1, yw: 0.30, h: 0.55, lx: 1.0 }], [3, {}]],
  stamp: [[0, {}], [0.55, { p: 0.62, h: 0.55, fz: -0.2, wf: 0.25, lid: 0.4, ly: 3.6, lz: 1.8, arm: 1, ax: 1.4, ay: 0.4, az: 2.3, bx: 1.7, by: 0.2, bz: 1.4 }], [1, { p: 0.78, h: 0.55, fz: -0.3, wf: 0.4, lid: 1, ly: 3.9, lz: 1.2, arm: 1, ax: 1.5, ay: 0.6, az: 2.5, bx: 1.8, by: 0.4, bz: 1.6 }], [1.75, { sharp: 1, p: -0.20, h: 0.60, fz: 0.5, wf: -0.2, lid: 1, ly: 1.6, lz: 3.5, arm: 0.4 }], [2, { p: -0.22, h: 0.56, fz: 0.52, wf: 0.1, lid: 1, ly: 1.2, lz: 3.5 }], [2.6, { ...NOSE, wf: 0.4, wa: 0.3, lid: 0.5, lx: 1.0, ly: 1.4, lz: 2.6 }], [3, { ...NOSE, ...FLAT }]],
  breach: [[0, { out: 1, p: 0.1, h: -1.4, wf: 1.2, wa: 1.1, ly: 1.4, lz: 1.9 }], [1, { out: 0.4, p: 0.75, h: -1.5, wf: 1.0, wa: 0.6, lid: 1, ly: 1.0, lz: 1.6, limp: 0.5 }], [1.4, { p: 0.5, h: 1.6, wf: 1.1, wa: 0.7, lid: 1, limp: 0.8, ly: 3.2, lz: 0.6 }], [1.75, { p: -0.10, h: 1.5, wf: 0.8, wa: 0.4, lid: 1, limp: 0.6, ly: 3.4, lz: 1.2 }], [2, { sharp: 1, p: -0.22, h: 0.42, wf: 0.6, wa: 0.4, lid: 1, ly: 1.0, lz: 3.2 }], [2.6, { ...NOSE, wf: 0.7, wa: 0.5, lid: 0.5, lx: 1.0, ly: 1.4, lz: 2.6 }], [3, { ...NOSE, ...FLAT }]],
  reap: [[0, {}], [0.5, { bend: 1.42, wf: 0.05, cross: -1, ax: 1.9, ay: 0.5, az: 2.4, bx: 2.0, by: 0.2, bz: 1.8, lz: 1.8, ly: 2.9 }], [1, { bend: 1.5, wf: 0.12, cross: -1, ax: 2.1, ay: 0.3, az: 2.6, bx: 2.2, by: 0.0, bz: 2.0, lz: 1.6, ly: 3.0, lid: 1 }], [1.7, { sharp: 1, bend: 0.98, wf: -0.35, cross: 1, ax: -0.4, ay: 2.4, az: -0.5, bx: -0.2, by: 2.3, bz: -0.8, lz: 2.6, ly: 2.0, lid: 1 }], [2, { bend: 0.95, wf: -0.35, cross: 1, ax: -0.7, ay: 2.1, az: -0.6, bx: -0.5, by: 2.0, bz: -0.9 }], [3, {}]],
  crash: [[0, {}], [0.6, { bend: 1.62, wf: 0.5, wa: -0.1, h: 1.55, lz: 1.0, ly: 3.7, ax: 1.7, ay: 0.4, az: 2.0, bx: 1.9, by: 0.2, bz: 1.5 }], [1, { bend: 1.74, wf: 0.75, wa: -0.1, h: 1.58, lz: 0.7, ly: 3.9, lid: 1, ax: 1.9, ay: 0.3, az: 2.2, bx: 2.1, by: 0.1, bz: 1.7 }], [1.8, { sharp: 1, bend: -0.16, wf: -0.40, wa: -0.2, h: 1.30, fz: 0.3, lid: 1, lz: 3.6, ly: 1.2, arm: 0.3 }], [2, { bend: -0.20, wf: -0.36, wa: -0.2, h: 1.25, fz: 0.3, lid: 1, lz: 3.6, ly: 0.8, arm: 0.2 }], [2.5, { bend: -0.05, r: PI * 1.55, h: 0.95, fz: 0.3, limp: 1, arm: 0, wf: 0.4, wa: 0.4, lz: 2.8, ly: 0.8 }], [3, { ...BACK, ...FLAT }]],
  flail: [[0, {}], [0.55, { bend: 1.35, wf: -0.44, lx: -2.6, ly: 1.4, lz: -0.6 }], [1, { bend: 1.30, wf: -0.45, yw: -0.25, lx: -3.0, ly: 1.0, lz: 0.2 }], [2, { sharp: 1, bend: 1.15, wf: -0.45, yw: 0.2, spin: 1, lx: -3.0, ly: 0.45, lz: 0.2 }], [3, { spin: 1 }]],
  hurt: [[0, { shake: 1, wf: 0.5, wa: 0.4, lx: -0.8, ly: 2.9, lz: 1.8, p: 0.12 }], [3, {}]],
  sees: [[0, { lid: 1, ly: 1.6, lz: 2.4 }], [0.7, { lid: 0, ly: 2.9, lz: 3.4 }], [3, {}]],
  // the beak sits in the ground, both halves have fallen open: white, and nothing between you and it
  stuck: [[0, { ...NOSE, ...FLAT }], [2.4, { ...NOSE, ...FLAT, h: 1.66, lx: 1.4, wf: 1.10 }], [2.7, { p: -0.30, h: 1.0, wf: 0.4, wa: 0.4, fz: 0.4, shake: 1 }], [3, {}]],
  stuck2: [[0, { ...BACK, ...FLAT }], [2.3, { ...BACK, ...FLAT, h: 1.12, lx: 1.4, wf: 1.10 }], [2.75, { h: 1.0, r: PI * 1.4, bend: 0.4, limp: 0.4, arm: 0.5, wf: 0.1, wa: 0.1 }], [3, {}]],
  // its half is over: it goes down, turns over, and what was the bottom is now its back
  turn: [[0, { shake: 1, wf: 0.8, wa: 0.7, h: 0.4 }], [0.6, { h: 0.12, wf: 0.95, wa: 0.9, limp: 0.7, ly: 1.2, lz: 2.4, lid: 1 }], [1.3, { h: 0.9, r: PI * 0.55, wf: 0.1, wa: 0.1, limp: 0.9, lid: 1, ly: 1.6, lz: 2.0, bend: 0.1 }], [1.9, { h: 1.3, r: PI, wf: -0.42, wa: -0.2, lid: 1, ly: 1.0, lz: 2.6, bend: 0.0, arm: 0.3 }], [2.35, { h: 1.35, r: PI, wf: -0.44, bend: 0.1, lid: 1, ly: 1.0, lz: 2.7, arm: 0.6 }], [2.7, { h: 1.45, r: PI, wf: 0.6, wa: 0.1, bend: 1.45, lid: 0, ly: 3.0, lz: 1.8, arm: 1, ax: 2.0, ay: 0.4, az: 2.4, bx: 2.2, by: 0.2, bz: 1.8 }], [3, REAR]],
  // in the end a boat like any other, and its lamp stays lit
  dead: [[0, { shake: 1, h: 0.5, wf: 0.9, wa: 0.9 }], [0.8, { h: 0.05, wf: 1.2, wa: 1.1, limp: 1, ly: 1.0, lz: 2.4 }], [2.2, { h: -0.1, wf: 0.5, wa: 0.5, limp: 0.3, trail: 0.7, ly: 1.6, lz: 1.6 }], [3, { h: -0.30, wf: 0, wa: 0, trail: 1, ly: 2.3, lz: 1.2 }]],
}
export const LONG = { hurt: 0.5, sees: 1.3, stuck: 2.9, turn: 3.4, dead: 5 }
const LISTS = {}, FLIP = { r: -1, yw: -1, sy: -1, lx: -1 }, other = (p) => { const o = { ...p }; for (const k in FLIP) if (k in p) o[k] = -p[k]; for (const [a, b] of [['aL', 'aR'], ['sL', 'sR']]) { if (a in p) o[b] = p[a]; if (b in p) o[a] = p[b]; else if (a in p) delete o[a] } return o }
// b: { s, t, move, face: 1 or 2, side, b: { tell, dur }, v } gives the pose, and its name
export const want = (b, t, W) => { const two = b.face === 2, base = two ? REAR : BASE, name = b.s === 'blow' ? b.move ?? 'snap' : b.s === 'stuck' && two ? 'stuck2' : b.s, L = M[name], u = b.t
  if (L) { const B = b.b ?? BLOWS[name] ?? {}, tell = B.tell ?? 1, dur = B.dur ?? 0.3, m = b.s === 'blow' ? (u < tell ? u / tell : u < tell + dur ? 1 + (u - tell) / dur : 2 + clamp((u - tell - dur) / 0.55)) : 3 * clamp(u / (LONG[b.s] ?? 1)), key = name + (two ? 2 : 1) + (b.side === -1 ? 'r' : ''), Q = (LISTS[key] ??= L.map(([a, p]) => [a, { ...(name === 'dead' || name === 'turn' ? BASE : base), ...(b.side === -1 ? other(p) : p) }])); let i = 0; while (i < Q.length - 2 && m > Q[i + 1][0]) i++; const [a, A] = Q[i], [c, C] = Q[i + 1], q = clamp((m - a) / (c - a)), k = C.sharp ? q : ease(q); for (const x in BASE) W[x] = lerp(A[x], C[x], k); W.m = m }
  else { Object.assign(W, base); W.m = 0; const s = Math.sin
    if (name === 'drift') Object.assign(W, { h: -0.30 + 0.02 * s(t * 1.1), p: 0.02 * s(t * 0.8), r: 0.035 * s(t * 0.9), limp: 0, row: 0, trail: 1, lx: 0.05 * s(t * 0.7), ly: 2.25, lz: 0.25 })
    else if (name === 'lurk') Object.assign(W, { h: 0.50, out: 1, wf: 1.40 + 0.04 * s(t * 0.9), wa: 1.42, lz: 2.3, deep: 1 })
    else if (name === 'swim') Object.assign(W, { h: -0.34, row: 1, p: 0.05, wf: -0.12, wa: -0.08, lz: 2.6, ly: 2.2 })
    else { const w = clamp((b.v ?? 0) / 3); W.h += 0.02 * s(t * 1.3); W.p += 0.015 * s(t * 1.1) + (two ? 0 : 0.03 * w); W.wf += 0.05 * s(t * 0.9); W.lx += 0.25 * s(t * 0.6); if (two) { W.sy = 0.12 * s(t * 0.7); W.bend += 0.05 * s(t * 1.0) - 0.12 * w; W.ay += 0.12 * s(t * 1.2); W.by += 0.12 * s(t * 1.2 + 1) } } }
  return name }
// what a blow covers now: for the ground, and for whoever stands there
export const danger = (b) => { if (b.s !== 'blow') return null; const n = b.move ?? 'snap', B = BLOWS[n], T = b.b ?? B, tell = T.tell ?? B.tell, dur = T.dur ?? B.dur; if (b.t > tell + dur) return null; const S = B.shape; return { k: S.k, w: S.w, a: S.a ?? 0, l: S.l, x: b.x, y: b.y, z: b.z, yaw: b.yaw + (S.turn ?? 0) * (b.side ?? 1), fill: clamp(b.t / tell), hot: b.t > tell - 0.1 } }
