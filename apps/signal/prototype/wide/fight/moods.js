// What the music does: beats a minute, scale, and for each eighth of a bar how hard. p: how often the melody speaks. Every place and every boss has one of its own: 'way:gardens', 'stage:mason'; where none is, the plain one plays
import { REGIONS } from './places.js'
export const YO = [0, 2, 5, 7, 9], IN = [0, 1, 5, 7, 8]
// n: eighths to a bar. clock: on the station's own beat, never on ours. fold: four notes, and the same four backwards. keys: wood instead of strings. climbs: the higher you are, the higher it plays
export const MOODS = {
  fall: { bpm: 80, S: YO, p: 0 }, none: { bpm: 90, S: YO, p: 0 },
  way: { v: 1.6, bpm: 88, S: YO, p: 0.42, o: 5, rest: 1, bass: [0.5, 0, 0, 0, 0, 0, 0, 0] }, night: { v: 1.7, bpm: 66, S: IN, p: 0.28, o: 3, rest: 1, drone: 1 },
  'way:folded': { v: 1.6, bpm: 84, S: YO, fold: 1, p: 0.62, o: 6, rest: 1 }, 'night:folded': { v: 1.6, bpm: 66, S: IN, fold: 1, p: 0.5, o: 4, rest: 1 },
  'way:gardens': { v: 1.6, bpm: 58, S: IN, p: 0.30, o: 4, rest: 1, drone: 1, bass: [0.4, 0, 0, 0, 0, 0, 0, 0] },
  'way:stacked': { v: 1.5, bpm: 100, n: 6, S: YO, p: 0.5, o: 3, keys: 1, climbs: 6, bass: [0.5, 0, 0, 0.25, 0, 0] }, 'night:stacked': { v: 1.5, bpm: 76, n: 6, S: IN, p: 0.32, o: 2, keys: 1, climbs: 6 },
  // chisels in the cut: two short, one long, and much room round them
  'way:quarry': { v: 1.5, bpm: 72, S: YO, p: 0.26, o: 3, rest: 1, drone: 1, clack: [0.5, 0.35, 0, 0.6, 0, 0, 0, 0], bass: [0.5, 0, 0, 0, 0, 0, 0, 0] }, 'night:quarry': { v: 1.5, bpm: 60, S: IN, p: 0.18, o: 2, rest: 1, drone: 1, clack: [0.3, 0, 0, 0.35, 0, 0, 0, 0] },
  'way:station': { v: 1.4, bpm: 120, clock: 1, S: YO, p: 0.34, o: 5, rest: 1, clack: [0, 0, 0.4, 0, 0, 0, 0.4, 0], bass: [0.6, 0, 0, 0, 0.4, 0, 0, 0] }, 'night:station': { v: 1.4, bpm: 120, clock: 1, S: IN, p: 0.2, o: 3, rest: 1, bass: [0.6, 0, 0, 0, 0, 0, 0, 0] },
  fight: { bpm: 116, S: IN, p: 0.12, o: 3, drum: [1, 0, 0, 0.5, 0, 0.7, 0, 0.35], bass: [0.8, 0, 0.5, 0, 0.7, 0, 0, 0.5] }, 'fight:station': { bpm: 120, clock: 1, S: IN, p: 0.12, o: 3, drum: [1, 0, 0.4, 0.5, 0.8, 0, 0.4, 0.35], bass: [0.8, 0, 0.5, 0, 0.7, 0, 0, 0.5] },
  chase: { bpm: 138, S: IN, p: 0.5, o: 5, drum: [1, 0, 0.5, 0.4, 0.8, 0, 0.5, 0.4], clack: [0, 0.6, 0, 0.6, 0, 0.6, 0, 0.6] },
  stage: { bpm: 120, S: IN, p: 0.18, o: 4, drum: [1, 0, 0.45, 0, 0.8, 0, 0.45, 0.55], bass: [0.9, 0, 0, 0.6, 0.7, 0, 0.6, 0], clack: [0, 0, 0.4, 0, 0, 0, 0.4, 0.3] },
  // knocks three times, and nobody opens
  'stage:doorman': { bpm: 108, S: IN, fold: 1, p: 0.3, o: 4, drum: [1, 0, 0.9, 0, 0.9, 0, 0, 0], bass: [0, 0, 0, 0, 0, 0.7, 0.5, 0.7], clack: [0, 0, 0, 0, 0, 0.35, 0, 0.35] },
  // long, low, and a second heart under the water
  'stage:stray': { bpm: 76, S: IN, p: 0.22, o: 3, drone: 1, drum: [1, 0.55, 0, 0, 0, 0, 0.4, 0], bass: [0.9, 0, 0, 0, 0.6, 0, 0, 0] },
  // to and fro
  'stage:plumb': { bpm: 112, n: 6, S: YO, p: 0.4, o: 4, keys: 1, drum: [1, 0, 0, 0.6, 0, 0.4], bass: [0.9, 0, 0.4, 0.6, 0, 0] },
  // one foot, the other foot, and a chisel
  'stage:mason': { bpm: 84, S: IN, p: 0.12, o: 2, drum: [1.2, 0, 0, 0, 1, 0, 0, 0.3], bass: [1, 0, 0, 0, 0.8, 0, 0, 0], clack: [0, 0, 0.6, 0.3, 0, 0, 0.6, 0] },
  'stage:conductor': { bpm: 120, clock: 1, S: IN, p: 0.2, o: 5, drum: [1, 0, 0.35, 0, 0.75, 0, 0.35, 0.3], bass: [0.9, 0, 0, 0.6, 0.7, 0, 0.6, 0], clack: [0.5, 0.25, 0.6, 0.25, 0.5, 0.25, 0.6, 0.25] },
  all: { bpm: 132, S: YO, p: 0.4, o: 5, drum: [0.9, 0, 0, 0.6, 0.7, 0, 0.5, 0], clack: [0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0.5], bass: [0.8, 0, 0.6, 0, 0.8, 0, 0.6, 0] }, laugh: { bpm: 150, S: YO, p: 0.8, o: 7, clack: [0.6, 0, 0.5, 0.5, 0.6, 0, 0.5, 0.5], bass: [0.8, 0, 0, 0, 0.8, 0, 0, 0] }, spoils: { bpm: 100, S: YO, p: 0.3, o: 5, drone: 1, clack: [0.5, 0, 0, 0.35, 0, 0, 0.5, 0] },
}
export const BASS = [0, 0, 3, 0, 1, 0, 4, 3]
export const mood = (m, p) => MOODS[m + ':' + p] ? m + ':' + p : m
// which place one is in, by its way; the station by its hall
export function placeOf(m) { if (m.x > 430 && m.x < 600 && m.z > -330 && m.z < -100) return 'station'; let q = 70, n = null; for (const R of REGIONS) for (const [x, , z] of R.way) { const d = Math.hypot(x - m.x, z - m.z); if (d < q) { q = d; n = R.name } } return n }
// how high up the way, 0 … 1
export const high = (m, p) => { const w = REGIONS.find((r) => r.name === p)?.way; return w ? Math.max(0, Math.min(1, (m.y - w[0][1]) / Math.max(8, w.at(-1)[1] - w[0][1]))) : 0 }
// ---- the gardens: water that falls, and frogs. They stop all at once when something large swims near: whoever listens knows it before the first ring in the water
const G = REGIONS.find((r) => r.name === 'gardens')
export class Wild {
  constructor(R = Math.random) { this.R = R; this.frogs = G.frogs.map(([x, z]) => ({ x, z, t: 2 * R(), own: Math.floor(R() * 5) })); this.fear = 0; this.falls = [0, 0] }
  // big: { x, z } or nothing. Answers [voice, how loud, where, which] for each frog that sings now; this.falls = [how loud, where]
  step(dt, m, eye, big, calm) { const pan = (x, z) => { const X = x - m.x, Z = z - m.z, d = Math.hypot(X, Z) || 1; return (X * Math.cos(eye) - Z * Math.sin(eye)) / d * Math.min(1, d / 8) }
    let s = 0, w = 0; for (const [x, y, z, k] of G.falls) { const d = Math.hypot(x - m.x, (y - m.y) * 1.4, z - m.z); if (d > 70) continue; const a = k * (1 - d / 70) ** 3; s += a; w += a * pan(x, z) } this.falls = [Math.min(1, s), s ? w / s : 0]
    const out = []; for (const f of this.frogs) { if (big && Math.hypot(big.x - f.x, big.z - f.z) < 40) { f.t = 5 + 4 * this.R(); continue } if ((f.t -= dt) > 0) continue; f.t = 0.7 + 3.2 * this.R(); const d = Math.hypot(f.x - m.x, f.z - m.z); if (d > 55 || d < 4) continue; out.push(['frog', calm * (1 - d / 55) ** 1.5, pan(f.x, f.z), f.own]) } return out }
}
