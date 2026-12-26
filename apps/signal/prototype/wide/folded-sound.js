// How the folded city sounds: paper that settles, small bells under the eaves, a low breath out of every red door that grows as you come near, and a latch and two notes when you step through
import { VOICES as N } from '../feel-a/sound.js'
import { local } from './folded-gates.js'
const hyp = Math.hypot, FIVE = [0, 2, 5, 7, 9]
Object.assign(N, {
  // a sheet gives way: a few dry cracks, then it slides
  fold_paper: (s, k) => { const n = 3 + Math.floor((s.f ?? 0) % 4); for (let i = 0; i < n; i++) s.puff(2300 + (i * 977) % 1900, 3.5, 0.03, 0.20 * k, 1500, { wait: i * 0.055 + (i % 2) * 0.03, dry: 1 }); s.puff(1500, 0.9, 0.5, 0.10 * k, 700, { in: 0.2, wait: 0.12 }) },
  // a whole street leans: low, slow, far away
  fold_lean: (s, k) => { s.tone(74, 1.9, 0.16 * k, 62, 'triangle', { in: 0.6 }); for (let i = 0; i < 4; i++) s.tone(170 - i * 14, 0.09, 0.07 * k, 140 - i * 10, 'sawtooth', { wait: 0.25 + i * 0.27 }); s.puff(320, 1.2, 1.7, 0.15 * k, 180, { in: 0.8 }) },
  fold_bell: (s, k) => { const f = 1174 * 2 ** (FIVE[Math.floor(s.f ?? 0) % 5] / 12); s.tone(f, 1.5, 0.05 * k, f * 0.999, 'sine'); s.tone(f * 2.76, 0.5, 0.016 * k, f * 2.75, 'sine') },
  // a door breathes: air that comes from another place
  fold_air: (s, k) => { s.puff(420, 1.6, 1.5, 0.15 * k, 560, { in: 0.7, dry: 1 }); s.tone(147, 1.5, 0.035 * k, 148, 'sine', { in: 0.7 }) },
  fold_through: (s, k) => { const f = 294 * 2 ** (FIVE[Math.floor(s.f ?? 0) % 5] / 12); s.tone(1100, 0.03, 0.10 * k, 800, 'square', { dry: 1 }); s.puff(500, 0.9, 0.42, 0.5 * k, 2600, { in: 0.10 }); s.tone(f, 0.7, 0.16 * k, f, 'triangle', { wait: 0.05 }); s.tone(f * 1.5, 0.9, 0.12 * k, f * 1.5, 'triangle', { wait: 0.15 }) },
})
const say = (S, n, k, pan, f) => { S.f = f; S.play(n, k, pan) }
// once a picture. In a fight, or with danger near, the city holds its breath; only the doors still sound
export function voice(A, gates, at) { let last = null, paper = 2, lean = 6, bell = 3, air = 0, was = 0; const sides = gates.flatMap((g, i) => [[g, g.a, g.b, i], [g, g.b, g.a, i]]), o = A.own(at, {}, (_, t) => { const dt = Math.min(0.1, Math.max(0, t - was)), p = window.play, S = p?.fight?.sound, m = p?.move?.me, e = window.eye; was = t; if (!S?.A || !m || !e) { last = null; return } const E = e.matrixWorld.elements, pan = (x, z) => { const X = x - m.x, Z = z - m.z, d = hyp(X, Z) || 1; return 0.75 * (X * E[0] + Z * E[2]) / d }, dice = Math.random
    if (last && hyp(m.x - last[0], m.y - last[1], m.z - last[2]) > 2.2) for (const [g, s, q, i] of sides) if (!g.shut && hyp(last[0] - s[0], last[1] - s[1], last[2] - s[2]) < 2.5 && hyp(m.x - q[0], m.y - q[1], m.z - q[2]) < 2.5) { say(S, 'fold_through', 1, 0, i); break } last = [m.x, m.y, m.z]
    if ((air -= dt) < 0) { let best = 13, B = null; for (const S of sides) { const d = hyp(S[1][0] - m.x, S[1][1] + 1.5 - m.y, S[1][2] - m.z); if (!S[0].shut && d < best && local(S[1], m.x, m.y, m.z)[2] > -0.5) { best = d; B = S } } air = B ? 1.0 : 0.4; if (B) say(S, 'fold_air', (1 - best / 13) ** 1.3, pan(B[1][0], B[1][2]), 0) }
    const far = hyp(m.x - at[0], m.z - at[2]), k = Math.max(0, Math.min(1, (150 - far) / 50)) * (1 - (p.fight.heat ?? 0)); if (k < 0.05) return
    if ((paper -= dt) < 0) { paper = 2.5 + 5 * dice(); say(S, 'fold_paper', k * (0.35 + 0.4 * dice()), dice() * 1.4 - 0.7, dice() * 9) } if ((bell -= dt) < 0) { bell = dice() < 0.5 ? 0.25 + 0.3 * dice() : 4 + 6 * dice(); say(S, 'fold_bell', k * (0.4 + 0.5 * dice()), dice() * 1.4 - 0.7, dice() * 5) } if ((lean -= dt) < 0) { lean = 11 + 12 * dice(); say(S, 'fold_lean', k * 0.8, dice() - 0.5, 0) } }); o.far = 1 }
