// The beat, heard: an iron tick for the great clock, bright on four and heavy on one; bars, belt, arms and the turntable fall in with it; trains puff, rumble, and whistle before they come
import { VOICES as N } from '../feel-a/sound.js'
import { CARS, place, next, MID } from './station-beat.js'
import { SQUARE, LIFT } from './station-way.js'
import { BELT } from './station-dress.js'
import { PATH } from './station-land.js'
import { JET } from './station-jet.js'
const hyp = Math.hypot
Object.assign(N, {
  rw_tick: (s, k) => { s.tone(1240, 0.045, 0.10 * k, 1120, 'triangle'); s.puff(3800, 3, 0.02, 0.10 * k, 3000) },
  rw_four: (s, k) => { s.tone(1660, 0.10, 0.11 * k, 1640, 'triangle'); s.tone(2490, 0.16, 0.035 * k, 2480) },
  rw_one: (s, k) => { s.tone(207, 0.5, 0.20 * k, 205, 'triangle'); s.tone(523, 0.9, 0.05 * k, 521); s.tone(88, 0.16, 0.30 * k, 60); s.puff(1500, 2, 0.03, 0.14 * k, 900) },
  rw_open: (s, k) => { s.puff(1800, 1.6, 0.10, 0.14 * k, 3400, { in: 0.02 }); s.tone(330, 0.10, 0.06 * k, 520, 'triangle') },
  rw_shut: (s, k) => { s.tone(150, 0.14, 0.30 * k, 90, 'triangle'); s.puff(900, 1.2, 0.05, 0.26 * k, 400); s.puff(1300, 2, 0.03, 0.10 * k, 900, { wait: 0.10 }) },
  rw_turn: (s, k) => { s.puff(260, 1.1, 0.5, 0.26 * k, 170, { in: 0.08 }); s.tone(64, 0.5, 0.20 * k, 50, 'triangle', { in: 0.05 }); s.tone(420, 0.05, 0.12 * k, 300, 'triangle', { wait: 0.58 }) },
  rw_belt: (s, k) => { s.puff(520, 1.8, 0.42, 0.13 * k, 330, { in: 0.12 }) },
  rw_arm: (s, k) => { s.tone(700, 0.05, 0.10 * k, 460, 'triangle'); s.puff(2200, 2, 0.03, 0.12 * k, 1500) },
  rw_puff: (s, k) => { s.puff(620, 0.7, 0.34, 0.34 * k, 260, { in: 0.02 }); s.puff(1900, 0.8, 0.12, 0.10 * k, 900) },
  rw_roll: (s, k) => { s.tone(52, 0.7, 0.30 * k, 46, 'triangle', { in: 0.12 }); for (const w of [0.18, 0.27, 0.62, 0.71]) s.puff(1400, 2.2, 0.03, 0.10 * k, 800, { wait: w }) },
  rw_jet: (s, k) => { s.puff(700, 0.8, 1.7, 0.30 * k, 1500, { in: 0.1 }); s.tone(70, 0.4, 0.25 * k, 120, 'triangle', { in: 0.05 }) },
  ...Object.fromEntries([392, 440, 494, 587, 659, 784, 880, 988].map((f, i) => ['rw_key' + i, (s, k) => { s.tone(f, 0.9, 0.16 * k, f * 0.998, 'triangle'); s.tone(f * 2, 0.5, 0.05 * k, f * 2); s.puff(2400, 2, 0.03, 0.12 * k, 1600) }])),
  rw_whistle: (s, k) => { for (const f of [587, 740, 880]) { s.tone(f * 0.97, 0.34, 0.045 * k, f, 'triangle', { in: 0.05 }); s.tone(f * 0.98, 0.95, 0.045 * k, f * 0.96, 'triangle', { wait: 0.44, in: 0.05 }) } s.puff(2600, 0.8, 1.2, 0.05 * k, 2200, { in: 0.1 }) },
})
// Each stroke is ordered a little ahead, so that it falls on the beat and not on the next picture
export function voice({ own, U }) { let done = null; const P = [0, 1, 2, 3, 4, 5].map((k) => PATH[Math.round((k + 0.5) / 6 * (PATH.length - 1))]), heads = CARS.filter((c) => c.i === 0).map((c) => ({ ...c }))
  own([510, 60, -180], {}, () => { const p = window.play, S = p?.fight?.sound, m = p?.move?.me, e = window.eye; if (!S?.A || !m || !e) return; const t = U.uT.value, n = Math.floor(t + 0.14); if (n === done) return; const first = done === null || Math.abs(n - done) > 1; done = n; if (first || hyp(m.x - 505, m.z + 100) > 330) return
    const E = e.matrixWorld.elements, at = S.A.currentTime + Math.max(0, n - t), say = (name, x, y, z, R, k = 1) => { const X = x - m.x, Z = z - m.z, d = hyp(X, y - m.y, Z); if (d >= R) return; const f = 1 - d / R; S.play(name, k * f * f, 0.7 * (X * E[0] + Z * E[2]) / (hyp(X, Z) || 1) * Math.min(1, d / 6), at) }, q = ((n % 4) + 4) % 4, i = ((n % 12) + 12) % 12, low = p.fight.on || p.fight.foes?.some?.((b) => b.awake) ? 0.55 : 1
    // the clock is heard in the hall and on the square alike; the tower answers it outside
    const near = Math.min(hyp(m.x - 510, m.z + 185) / 1.5, hyp(m.x - SQUARE.x, m.z - SQUARE.z), hyp(m.x - 450, m.z)), c = Math.max(0, 1 - near / 130) * low; S.play(q === 0 ? 'rw_one' : q === 3 ? 'rw_four' : 'rw_tick', c, 0, at)
    if (q === 3) say('rw_open', 510, 97, -109, 34); if (q === 0) say('rw_shut', 510, 97, -109, 34); if (q === 2) say('rw_jet', JET.x, JET.y, JET.z, 70); say('rw_turn', SQUARE.x, 96, SQUARE.z, 36, 0.9); say('rw_belt', BELT.x, 86, -145, 34); say('rw_belt', LIFT.x, m.y, LIFT.z, 18, 0.9); for (const [k, [x, z]] of P.entries()) if (i % 6 === k) say('rw_arm', x, 90, z, 30)
    for (const h of heads) { const g = place(h, n); if (g.on) { say('rw_puff', g.x, g.y + 3, g.z, 90); say('rw_roll', g.x - g.vx * 1.4, g.y, g.z - g.vz * 1.4, 60) } }
    // two beats before a train is in the middle, where one could stand in its way
    for (const [r, x, y, z] of [[0, 510, 75, -177], [1, 498, 52, -221], [2, 510, 52, -221], [3, 522, 52, -221]]) { const w = next(r, MID[r], n); if (w > 2 && w <= 3) say('rw_whistle', x, y, z, 95, 0.9) } }).far = 1 }
