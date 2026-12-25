// The third tower, as the page draws it: six bricks as high as houses that tip over their edges as stacked-work.js says
import { Stack, cube, side, win, banner, balcony, wedge, bob, SETS, BONE, MAL, DEEP, RED, PALE } from './stacked-kit.js'
import { big } from './stacked-square.js'
import { TOWER, bricks, blow, hard } from './stacked-work.js'
// a Stack draws into a region's book; this one draws into meshes of its own
const book = (Pile) => { const L = {}, K = { ox: 0, oy: 0, oz: 0, floors: [], solid() {}, onTri() {}, tuft() {}, light() {}, p: (k) => (L[k] ??= new Pile()) }; return [K, () => Object.fromEntries(Object.entries(L).map(([k, l]) => [k, (Q) => Object.assign(Q, l)]))] }
const LOOK = [[BONE, RED, 'scale'], [MAL, BONE, 'fish'], [BONE, DEEP, 'bob'], [MAL, BONE, 'bird'], [BONE, RED, 'house'], [MAL, DEEP, 'snail']]
export function tower(A, own, steps) {
  const B = LOOK.map(([t, c, pic], i) => { const w = TOWER.w[i], h = TOWER.h, [K, parts] = book(A.Pile), g = Stack.put(K, 0, 0, 0, (i % 2 ? 1 : -1) * 0.05), b = cube(g, 0, 0, 0, w, h, w, { t, c, e: 1.5, in: 0.3 })
    for (const s of 'frlb') { const F = side(b, s), front = s === 'f' || s === 'b'; if (front) big(pic)(F, w, h); for (const q of [-1, 1]) for (let j = 0; j < 4; j++) if (front ? j === 0 || j === 3 : true) win(F, q * w * 0.27, -h / 2 + 3.6 + j * 4.1, { h: 2.4, on: (i * 7 + j * 3 + q) % 5 < 3 ? 1 : 0, near: front && j ? 1 : 0 }); if (s === 'f' && i % 2 === 0) banner(F, w * 0.34, 5.4, 2.4, 8); if (s === 'r') balcony(F, 0, -h / 2 + 7.2, 6, 2.2, { c: DEEP }) }
    if (i === 5) { wedge(g, 0, h, 0, w + 2, 6.5, w + 1.4, { t: RED, c: BONE }); g.tube('dark', [[0, h + 6, 0], [0, h + 12, 0]], 0.16, { n: 6 }).drape('sheet', 2.6, h + 11.8, 0, 5, 3, { tint: RED, deep: 0.3 }) }
    const o = own([TOWER.x, TOWER.y + i * h, TOWER.z], parts(), [[0, h / 2, 0, w, h - 0.02, w]], 1); return o })
  let clock = 0, was = null, k = 1; const place = (t) => { const P = bricks(t, k), N = bricks(t + 0.01, k); B.forEach((b, i) => { const [x, y, a] = P[i]; b.put(x, y, TOWER.z, 0, -a, 0, -(N[i][2] - a) / 0.01); for (const q of b.b) { q.vx = 0; q.vy = 0 } }) }
  // while she fights below, or is beaten, nobody swings: it stands upright
  steps.push((h) => { const q = globalThis.afar?.L[0].idle ? 0 : 1; k += Math.max(-h / 3, Math.min(h / 8, q - k)); clock += h; place(clock) })
  // the picture's clock is the one Plumb swings by. A blow carries over the land, later the farther away
  const o = A.own([TOWER.x, TOWER.y, TOWER.z], {}, (_, t) => { clock = t; place(t); const [j, s] = blow(t), p = window.play, S = p?.fight?.sound, m = p?.move?.me; if (!m) return; const d = Math.hypot(m.x - TOWER.x + 8, m.y - 134, m.z - TOWER.z), late = d / 340; if (was === null) was = s < late ? j - 1 : j; if (j !== was && s >= late) { was = j; if (k < 0.9) return; const loud = 0.9 * Math.max(0, 1 - d / 900) ** 1.5 * (1 - 0.7 * (p.fight.heat ?? 0)); if (S?.A && loud > 0.02 && s < late + 1) { const E = window.eye?.matrixWorld.elements, pan = E ? 0.6 * ((TOWER.x - m.x) * E[0] + (TOWER.z - m.z) * E[2]) / d : 0; S.f = 0; S.play('stack_blow', loud, pan); if (hard(j)) S.play('stack_fall', loud * 0.4, pan) } } }); o.far = 1
}
void SETS; void PALE; void bob
