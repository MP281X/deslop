// Plumb's work, seen from all over the land: a third tower beside the giants sinks slowly over towards her, until she winds up and knocks it upright with her weight. Every third time too hard: then it leans the other way.
// Numbers alone, from the clock, so that whoever draws the weight and whoever draws the tower agree
export const TOWER = { x: 272, y: 39.6, z: -431, n: 6, h: 19, w: [16, 15.4, 15, 14.4, 14, 13] }
const X = 200.5, L = 72, W = Math.sqrt(9.8 / L), P = 2 * Math.PI / W, C = 2 * P, T0 = P / 4, SOFT = 0.3, LOW = -17, cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), ease = (v) => v * v * (3 - 2 * v)
export const hard = (j) => ((j % 3) + 3) % 3 === 2
// how far the braid swings out (radians), to the east +
export const angle = (t) => { const j = Math.round((t - T0) / C), c = Math.cos(Math.PI / 2 * cl(Math.abs(t - T0 - j * C) / (0.95 * P))); return (SOFT + ((hard(j) ? 1.16 : 1.024) - SOFT) * c * c) * Math.sin(t * W) }
const touch = (t) => X + L * Math.sin(angle(t)) - 262
// the last blow: its number and how long ago
export const blow = (t) => { const j = Math.floor((t - T0) / C); return [j, t - T0 - j * C] }
// how far the tower stands out of the upright where the weight meets it, in metres, to the east +
export const lean = (t) => { const [j, s] = blow(t), S = hard(j) ? 14 : 0, E = touch(T0 + j * C), a = S + (E - S) * Math.exp(-0.55 * s) * Math.cos(1.1 * s) + 2 * Math.exp(-0.4 * s) * Math.sin(1.6 * s) + (LOW - S) * ease(cl((s - 6) / (C - 11))); return Math.max(a, touch(t)) }
// every brick tips over its own edge: [x, y, how far it is turned (east +)]. k 0: nobody works on it, it stands
const TURN = [0.25, 0.6, 0.95, 1.2, 1.35, 1.3]
export const bricks = (t, k = 1) => { const q = k * lean(t) / 82.7; let x = TOWER.x, y = TOWER.y, was = 0; return TURN.map((k, i) => { const a = q * k, up = Math.abs(a - was) * TOWER.w[i] / 2, o = [x + Math.sin(was) * up, y + Math.cos(was) * up, a]; x = o[0] + Math.sin(a) * TOWER.h; y = o[1] + Math.cos(a) * TOWER.h; was = a; return o }) }
