// The Conductor's moves as numbers, for the picture and for the rules (runs in node). Lengths in her own measure: K metres each
export const K = 3, BEAT = 1
const PI = Math.PI, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, ease = (t) => t * t * (3 - 2 * t)
// what each blow is: tell and dur in seconds, what it covers in metres (from where she stands, ahead = yaw), up: jump over it, stuck: after it the dial has turned over white and hangs low, go: metres she herself moves ahead during the blow (the rules move her), turns: after it she goes round like a falling coin, this fast, until her face is at you
// a tell is a whole number of beats, so that every blow lands on one
export const BLOWS = {
  call: { tell: 2, dur: 0.25 }, // the baton points at a track, b.side -1 her right, 0 ahead, 1 her left: the train itself is the station's
  lash: { tell: 1, dur: 0.22, shape: { k: 'lane', w: 1.8, a: 1, l: 10 } }, // she turns her side to you: a line, not a disc
  fan: { tell: 2, dur: 1.0, up: 1.3, shape: { k: 'disc', l: 6.0 } }, // she bows, and the six arms go round over the floor
  stomp: { tell: 2, dur: 0.2, stuck: 1, shape: { k: 'disc', l: 5.2 } }, // up on her mast, and down with the whole dress
  // the second half
  roll: { tell: 1, dur: 1.0, go: 18, stuck: 1, turns: 9,  shape: { k: 'lane', w: 2.4, a: 0, l: 22 } },
  drop: { tell: 2, dur: 0.25, shape: { k: 'disc', l: 5.0, ahead: 4.8 } }, // the wheel falls on its face; between the spokes one can stand
  whip: { tell: 1, dur: 0.6, up: 1.0, shape: { k: 'disc', l: 8.4 } }, // the wagon goes once round her on its rod
}
// w: waist over the floor, fx fz: the waist beside its wagon, bow: from the waist, cy cp cr: the clock turned, nodding, tilted, wide: hem of the dress, white: the flaps turned over, spin: the arms once round, a0..5 the arms (0 up, + to her right hand's side), r0..5: 1 the red side, bt: the baton against its arm
// q: 0 a lady, 1 a wheel. th: the wheel's turn, lie: the wheel tipped, + on its face, hub: its middle over the floor, wag: the wagon's place round her, hand: the clock hands hang, shake
export const BASE = { w: 1.86, fx: 0, fz: 0, bow: 0, cy: 0, cp: 0.16, cr: 0, wide: 0.86, white: 0, spin: 0, a0: 0.95, a1: -1.15, a2: 2.05, a3: -2.05, a4: 2.58, a5: -2.58, r0: 0, r1: 0, r2: 0, r3: 0, r4: 0, r5: 0, bt: 0.9, q: 0, th: 0, lie: 0, hub: 1.60, wag: 0, wags: 0, hang: 0, shake: 0, aim: 0 }
const A = (...a) => Object.fromEntries(a.map((v, i) => ['a' + i, v])), R = (...a) => Object.fromEntries(a.map((v, i) => ['r' + i, v])), RED = R(1, 1, 1, 1, 1, 1), SPOKES = A(PI / 6, -PI / 6, PI / 2, -PI / 2, PI * 5 / 6, -PI * 5 / 6)
export const WHEEL = { ...BASE, ...SPOKES, q: 1, cp: 0, bt: 2.9 }
// the curtsy: the mast has gone down, the dress lies round her, the dial hangs at a man's height
const LOW = { w: 0.62, wide: 1.2, cp: 0.10, white: 1, hang: 1, fz: 0.12, ...A(1.95, -1.9, 2.15, -2.1, 2.35, -2.35), bt: 0.5 }, FLAT = { lie: -1.02, hub: 0.98, white: 1, hang: 1 }
// 0 to 1 the sign, 1 to 2 the blow, 2 to 3 back
const M = {
  call: [[0, {}], [0.4, { w: 2.1, ...A(0.15, -0.5, 2.3, -2.3, 2.6, -2.6), bt: 0.2, cp: 0.05 }], [0.9, { w: 2.2, ...A(-0.1, -0.35, 2.45, -2.45, 2.65, -2.65), bt: 0.05, cp: 0 }], [1, { w: 2.2, ...A(-0.12, -0.35, 2.45, -2.45, 2.65, -2.65), r0: 1, bt: 0 }], [1.6, { sharp: 1, w: 1.8, fx: -0.16, cr: 0.16, ...A(1.60, -0.95, 1.95, -2.3, 2.3, -2.6), r0: 1, r2: 1, bt: 0, cp: 0.1 }], [2, { w: 1.78, fx: -0.18, cr: 0.18, ...A(1.62, -1.0, 1.92, -2.3, 2.25, -2.6), r0: 1, r2: 1, bt: 0 }], [3, {}]],
  callmid: [[0, {}], [0.9, { w: 2.2, ...A(0.12, -0.12, 0.7, -0.7, 1.3, -1.3), bt: 0.1, cp: 0 }], [1, { w: 2.22, ...A(0.12, -0.12, 0.7, -0.7, 1.3, -1.3), r0: 1, r1: 1, bt: 0.1, cp: 0 }], [1.6, { sharp: 1, w: 1.5, ...A(2.75, -2.75, 2.35, -2.35, 1.95, -1.95), r0: 1, r1: 1, bt: 0, cp: 0.3 }], [2, { w: 1.52, ...A(2.75, -2.75, 2.35, -2.35, 1.95, -1.95), r0: 1, r1: 1, bt: 0, cp: 0.3 }], [3, {}]],
  // as a wheel she stops counting, and the spoke with the baton swings to the track
  call2: [[0, {}], [0.5, { hub: 1.95, bt: 1.2 }], [1, { hub: 2.0, bt: 0.2, r0: 1, r2: 1, r1: 1 }], [1.6, { sharp: 1, hub: 1.60, bt: 0, aim: 1, r0: 1, r2: 1, r1: 1 }], [2, { bt: 0, aim: 1, r0: 1, r2: 1, r1: 1, shake: 0.4 }], [2.4, { bt: 0, aim: 1, r0: 1 }], [3, { aim: 1 }]],
  // edge on: the disc becomes a line, and the line comes down
  lash: [[0, {}], [0.55, { w: 1.75, fz: -0.25, cy: 1.35, cp: 0, ...A(-0.35, -2.3, -0.62, -2.7, -0.9, -3.1), r0: 1, r2: 1, r4: 1, bt: -0.4 }], [1, { w: 1.70, fz: -0.32, cy: PI / 2, cp: 0, ...A(-0.55, -2.3, -0.85, -2.7, -1.15, -3.1), r0: 1, r2: 1, r4: 1, bt: -0.6 }], [1.75, { sharp: 1, w: 1.15, fz: 0.45, cy: PI / 2, cp: 0, ...A(2.02, -2.2, 1.70, -2.6, 1.38, -3.0), r0: 1, r2: 1, r4: 1, bt: 0 }], [2, { w: 1.12, fz: 0.45, cy: PI / 2, cp: 0, ...A(2.04, -2.2, 1.74, -2.6, 1.44, -3.0), r0: 1, r2: 1, r4: 1, bt: 0 }], [3, {}]],
  fan: [[0, {}], [0.45, { w: 1.5, wide: 1.0, bow: -0.18, ...A(PI / 6, -PI / 6, PI / 2, -PI / 2, PI * 5 / 6, -PI * 5 / 6), bt: 0.3 }], [0.8, { w: 0.62, wide: 1.2, bow: 1.25, cp: 0, ...SPOKES, bt: 2.6 }], [1, { w: 0.50, wide: 1.25, bow: PI / 2, cp: 0, spin: -0.08, ...SPOKES, bt: 2.9 }], [2, { sharp: 1, w: 0.50, wide: 1.25, bow: PI / 2, cp: 0, spin: 1, ...SPOKES, bt: 2.9 }], [3, { spin: 1 }]],
  stomp: [[0, {}], [0.3, { w: 1.5, wide: 1.0 }], [0.75, { w: 2.95, wide: 0.55, ...A(0.35, -0.35, 0.75, -0.75, 1.15, -1.15), bt: 0.2, cp: 0.35 }], [1, { w: 3.05, wide: 0.5, ...A(0.25, -0.25, 0.6, -0.6, 0.95, -0.95), ...RED, bt: 0.1, cp: 0.4 }], [1.8, { sharp: 1, w: 0.70, wide: 1.25, ...A(1.75, -1.75, 2.0, -2.0, 2.25, -2.25), ...RED, cp: 0.2 }], [2, { w: 0.56, wide: 1.32, ...A(1.95, -1.95, 2.15, -2.15, 2.35, -2.35), ...RED, cp: 0.25, bt: 0.5, shake: 1 }], [2.5, { ...LOW, white: 0.4 }], [3, LOW]],
  roll: [[0, {}], [0.5, { cy: 1.35, ...RED, cr: 0.0, th: -0.6 }], [1, { cy: PI / 2, ...RED, th: -1.6 }], [2, { sharp: 1, cy: PI / 2, ...RED, th: 3.9 }], [2.35, { cy: 1.1, th: 4.6, lie: 0.3, shake: 1, ...RED }], [3, { th: PI * 5 / 3, ...FLAT }]],
  drop: [[0, {}], [0.6, { lie: -0.30, hub: 1.85, ...RED }], [1, { lie: -0.36, hub: 1.95, ...RED }], [1.85, { sharp: 1, lie: PI / 2, hub: 0.22, ...RED, fz: 1.6 }], [2, { lie: PI / 2, hub: 0.22, ...RED, fz: 1.6, shake: 1 }], [2.4, { lie: PI / 2, hub: 0.22, fz: 1.6 }], [3, {}]],
  whip: [[0, {}], [0.6, { wag: -0.8, wags: 1, cr: 0.08, r2: 1, r3: 1 }], [1, { wag: -1.0, wags: 1, cr: 0.12, r2: 1, r3: 1 }], [2, { sharp: 1, wag: PI * 2 - 0.3, wags: 1, cr: -0.1, r2: 1, r3: 1 }], [3, { wag: PI * 2, wags: 0 }]],
  hurt: [[0, { shake: 1, bow: -0.22, cr: -0.16 }], [3, {}]],
  sees: [[0, { cy: 0.5, cp: 0 }], [0.8, { cp: 0.36, w: 1.95, ...A(0.75, -0.95, 1.7, -1.7, 2.3, -2.3) }], [1.8, { cp: 0.36, w: 1.95, ...A(0.75, -0.95, 1.7, -1.7, 2.3, -2.3) }], [3, {}]],
  // the clock has stopped: hands down, twelve white flaps, low enough for any blade
  stuck: [[0, LOW], [2.35, { ...LOW, fx: 0.05, cr: 0.05 }], [2.6, { ...LOW, white: 0.1, hang: 0, shake: 1 }], [3, {}]],
  stuck2: [[0, FLAT], [2.3, { ...FLAT, cr: 0.06 }], [2.6, { ...FLAT, white: 0.1, hang: 0, shake: 1 }], [3, {}]],
  // the dress flies up, hoop after hoop, and closes round the arms
  turn: [[0, { ...LOW, shake: 1, white: 0.3 }], [0.6, { ...LOW, w: 0.5, white: 0, cp: 0.7, ...A(2.3, -2.3, 2.5, -2.5, 2.7, -2.7) }], [1.1, { w: 2.4, wide: 1.3, hang: 0, cp: -0.2, ...SPOKES, ...RED, bt: 1.5 }], [2.0, { w: 2.4, q: 0.85, hub: 2.4, cp: 0, ...SPOKES, ...RED, bt: 2.9 }], [2.3, { q: 1, hub: 2.4, cp: 0, ...SPOKES, ...RED, bt: 2.9 }], [2.55, { sharp: 1, ...WHEEL, ...RED, shake: 1, th: 0 }], [3, WHEEL]],
  // in the end the wheel lies in the hall, and the clock goes on
  dead: [[0, { shake: 1, th: -0.4 }], [0.8, { cr: 0.35, th: 0.8, lie: -0.3, hub: 1.5 }], [1.7, { lie: -1.35, hub: 0.55, white: 1, hang: 1, th: 1.2, wags: 0 }], [1.95, { lie: -1.18, hub: 0.7, white: 1, hang: 1, th: 1.3 }], [2.2, { lie: -PI / 2, hub: 0.30, white: 1, hang: 1, th: 1.35 }], [2.7, { lie: -PI / 2, hub: 0.30, white: 1, hang: 1, th: 1.35 }], [3, { lie: -PI / 2, hub: 0.30, white: 0, hang: 0, th: 1.35 }]],
}
export const LONG = { hurt: 0.5, sees: 1.4, stuck: 3.0, turn: 3.6, dead: 5 }
const LISTS = {}, other = (p) => { const o = { ...p }; for (const k of ['fx', 'cr']) if (k in p) o[k] = -p[k]; return o }
// b: { s, t, move, face: 1 or 2, side, b: { tell, dur }, v, beat: seconds of the hall's clock } gives the pose, and its name
export const want = (b, t, W) => { const two = b.face === 2, base = two ? WHEEL : BASE; let name = b.s === 'blow' ? b.move ?? 'lash' : b.s === 'stuck' && two ? 'stuck2' : b.s; if (name === 'call') name = two ? 'call2' : b.side ? 'call' : 'callmid'; const L = M[name], u = b.t, T = b.beat ?? t
  if (L) { const B = b.b ?? BLOWS[b.move] ?? {}, tell = B.tell ?? 1, dur = B.dur ?? 0.3, m = b.s === 'blow' ? (u < tell ? u / tell : u < tell + dur ? 1 + (u - tell) / dur : 2 + clamp((u - tell - dur) / 0.55)) : 3 * clamp(u / (LONG[b.s] ?? 1)), left = name === 'call' && b.side === 1, key = name + (two ? 2 : 1) + (left ? 'l' : ''), Q = (LISTS[key] ??= L.map(([a, p]) => [a, { ...(name === 'dead' ? WHEEL : name === 'turn' ? BASE : base), ...(left ? other(p) : p) }])); let i = 0; while (i < Q.length - 2 && m > Q[i + 1][0]) i++; const [a, P] = Q[i], [c, C] = Q[i + 1], k0 = clamp((m - a) / (c - a)), k = C.sharp ? k0 : ease(k0); for (const x in BASE) W[x] = lerp(P[x], C[x], k); W.m = m; if (name === 'call2') W.th = W.aim * [-PI / 3, -PI * 5 / 6, PI * 2 / 3][(b.side ?? 0) + 1]
    // to the other side she points with the same baton, across herself
    if (left) { const q = m < 1 ? ease(clamp(m)) : m < 2 ? 1 : 1 - ease(clamp(m - 2)), z = m <= 1 ? 0 : clamp((m - 1) / 0.6); W.a0 = lerp(W.a0, lerp(0.12, -1.62, z), q); W.a1 = lerp(W.a1, lerp(0.35, -1.95, z), q); W.a2 = lerp(W.a2, 1.1, q); W.r1 = W.r2; W.r2 = 0 } }
  else { Object.assign(W, base); W.m = 0; const s = Math.sin, f = ((T / BEAT) % 1 + 1) % 1, bar = ((Math.floor(T / BEAT) % 4) + 4) % 4, big = name === 'beat' ? (bar === 0 ? 1 : 0.62) : 0.30, up = f < 0.16 ? 1 - ease(f / 0.16) : ease((f - 0.16) / 0.84) // down on the beat, up slowly
    if (!two) { const d = up * big, side = bar === 1 ? -0.5 : bar === 2 ? 0.6 : 0; W.a0 = 1.45 - 1.05 * d + side * big * 0.4; W.a1 = -1.45 + 0.95 * d + side * big * 0.3; W.w += 0.16 * d - 0.05 * big; W.bt = 0.75 - 0.55 * up * big; W.cr = 0.05 * side + 0.03 * s(t * 0.9); W.cp += 0.05 * big * (1 - up); if (name === 'beat') { const e = bar === 0 ? up : 0; W.a2 = 2.05 - 0.75 * e; W.a3 = -W.a2; W.a4 = 2.58 - 0.6 * e; W.a5 = -W.a4 } W.fx = 0.05 * s(t * 0.8); W.wide += 0.05 * d }
    else { const n = Math.floor(T / BEAT), z = f < 0.2 ? ease(f / 0.2) : 1; if (!((b.v ?? 0) > 0.3)) W.th = 0; W.tick = (n + z) * PI / 3; W.cr = 0.02 * s(t * 1.1); W.hub += 0.03 * (1 - z) } }
  return name }
// what a blow covers now: for the ground, and for whoever stands there. A call covers nothing: its train does
export const danger = (b) => { if (b.s !== 'blow') return null; const n = b.move ?? 'lash', B = BLOWS[n], T = b.b ?? B, tell = T.tell ?? B.tell, dur = T.dur ?? B.dur, S = B.shape; if (!S || b.t > tell + dur) return null; const d = S.ahead ?? 0; return { k: S.k, w: S.w, a: S.a ?? 0, l: S.l, x: b.x + Math.sin(b.yaw) * d, y: b.y, z: b.z + Math.cos(b.yaw) * d, yaw: b.yaw, fill: clamp(b.t / tell), hot: b.t > tell - 0.1 } }
