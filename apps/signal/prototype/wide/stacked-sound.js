// How the stacked city sounds: every step a wooden note, beams that groan when they tip, bricks that clatter, small bells of glass, and high above a breath of air each time her weight comes through the middle
import { VOICES as N } from '../feel-a/sound.js'
const hyp = Math.hypot, FIVE = [0, 2, 4, 7, 9, 12], up = (f, n) => f * 2 ** (n / 12)
Object.assign(N, {
  stack_key: (s, k) => { const i = Math.max(0, Math.floor(s.f ?? 0)), f = up(196, FIVE[i % 5] + 12 * Math.floor(i / 5)); s.tone(f, 0.42, 0.20 * k, f, 'sine'); s.tone(f * 3.93, 0.09, 0.07 * k, f * 3.9, 'sine'); s.puff(900, 1.4, 0.03, 0.22 * k, 500, { dry: 1 }) },
  stack_tip: (s, k) => { for (let i = 0; i < 5; i++) s.tone(118 + ((s.f ?? 0) % 5) * 9 - i * 7, 0.10, 0.06 * k, 96 - i * 5, 'sawtooth', { wait: i * (0.09 + i * 0.012) }); s.puff(260, 1.2, 0.7, 0.16 * k, 150, { in: 0.2 }) },
  stack_land: (s, k) => { s.tone(92, 0.24, 0.30 * k, 52, 'sine'); s.puff(700, 1.1, 0.06, 0.30 * k, 300, { dry: 1 }) },
  stack_fall: (s, k) => { for (let i = 0; i < 6; i++) { const f = 360 + (i * 233) % 300; s.tone(f, 0.08, 0.13 * k * (1 - i * 0.1), f * 0.8, 'triangle', { wait: 0.12 + i * 0.11 + (i % 2) * 0.05 }); s.puff(1300 + (i * 541) % 900, 1.6, 0.03, 0.2 * k * (1 - i * 0.1), 700, { wait: 0.12 + i * 0.11 + (i % 2) * 0.05, dry: 1 }) } },
  // iron against a house of wood, far off: a dull stroke and what rattles after it
  stack_blow: (s, k) => { s.tone(66, 1.5, 0.34 * k, 41, 'sine'); s.tone(131, 0.5, 0.13 * k, 92, 'triangle'); s.puff(240, 0.9, 0.5, 0.3 * k, 120); for (let i = 0; i < 4; i++) s.tone(210 - i * 21, 0.08, 0.06 * k, 160 - i * 14, 'triangle', { wait: 0.35 + i * 0.16 }) },
  stack_glass: (s, k) => { const f = up(1047, FIVE[Math.floor(s.f ?? 0) % 6]); s.tone(f, 1.3, 0.045 * k, f, 'sine'); s.tone(f * 2.4, 0.4, 0.014 * k, f * 2.4, 'sine') },
  stack_swing: (s, k) => { s.puff(150, 0.8, 3.4, 0.30 * k, 330, { in: 1.6 }); s.tone(55, 3.0, 0.07 * k, 49, 'sine', { in: 1.4 }) },
})
// what has happened since the last picture: [voice, how loud, x, y, z, which]
export const heard = []
export const cry = (n, k, x, y, z, f = 0) => { if (heard.length < 12) heard.push([n, k, x, y, z, f]) }
const W = Math.sqrt(9.8 / 72)
export function voice(A, at) { let was = 0, glass = 3, creak = 8, half = 0; const o = A.own(at, {}, (_, t) => { const dt = Math.min(0.1, Math.max(0, t - was)), p = window.play, S = p?.fight?.sound, m = p?.move?.me, e = window.eye; was = t; if (!S?.A || !m || !e) { heard.length = 0; return } const E = e.matrixWorld.elements, dice = Math.random, say = (n, k, x, y, z, f) => { const X = x - m.x, Z = z - m.z, d = hyp(X, y - m.y, Z), K = k * Math.max(0, 1 - d / 60) ** 1.5; if (K < 0.02) return; S.f = f; S.play(n, K, 0.75 * (X * E[0] + Z * E[2]) / (hyp(X, Z) + 1)) }
    for (const q of heard) say(...q); heard.length = 0; const far = hyp(m.x - at[0], m.z - at[2]), k = Math.max(0, Math.min(1, (150 - far) / 50)) * (1 - (p.fight.heat ?? 0)); if (k < 0.05) return
    const n = Math.floor(t * W / Math.PI); if (n !== half) { half = n; S.f = 0; S.play('stack_swing', k * 0.7, 0) }
    if ((glass -= dt) < 0) { glass = dice() < 0.4 ? 0.3 : 4 + 7 * dice(); S.f = dice() * 6; S.play('stack_glass', k * (0.35 + 0.4 * dice()), dice() * 1.4 - 0.7) } if ((creak -= dt) < 0) { creak = 9 + 12 * dice(); S.f = dice() * 5; S.play('stack_tip', k * 0.35, dice() - 0.5) } }); o.far = 1 }
