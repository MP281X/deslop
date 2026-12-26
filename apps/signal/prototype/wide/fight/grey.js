// The grey: the ink of those who are still at work. From the place of each it spreads the longer a run lasts, faster by night, and whoever is beaten loses all of it at once.
// What pushes it back: every enemy that falls in it a little, a lit lamp and a beaten small boss for good, in a circle round them. What it does: the shades rise in it by day as well, nothing mends there, and he who made it has so much more ink when you stand before him.
// When his fight begins he takes it all in, and lets it go again if you leave. Rules only; one number for each region, 0 to 1, the same for everybody
import { clamp, hyp, near } from './math.js'
export const START = 0.1, MINUTES = 24, NIGHT = 1.7, WIDE = 150, HARD = 0.65 // so much there is at the beginning; from there to all of it by day; by night; how far it reaches; so much more health
const PAYS = { blot: 0.008, choir: 0.006, thief: 0.02, stilts: 0.025, shade: 0.01 }
export class Grey {
  constructor(S, regions) { this.S = S; S.grey = this; this.free = []; this.list = regions.map((r) => { const [x, y, z] = r.way.at(-1); return { name: r.name, boss: r.boss, x, y, z, k: START, r: 0 } }); S.hears.push((e) => this.hear(e)) }
  begins() { this.free = []; for (const q of this.list) { q.k = this.S.run?.o?.grey || START; q.r = 0 } }
  of(name) { return this.list.find((q) => q.name === name) }
  // is this in the grey?
  at(p) { if (this.free.some((f) => hyp(f.x - p.x, f.z - p.z) < f.r && Math.abs(f.y - p.y) < 14)) return null; return this.list.find((q) => q.r > 3 && hyp(q.x - p.x, q.z - p.z, (q.y - p.y) * 0.55) < q.r) ?? null }
  // whose is it, in it or not: the nearest
  whose(p) { let b = null, d = 1e9; for (const q of this.list) { const e = hyp(q.x - p.x, q.z - p.z); if (e < d) { d = e; b = q } } return b }
  back(q, n) { if (q && q.k > 0) q.k = Math.max(0.02, q.k - n) }
  frees(o, r) { this.free.push({ x: o.x, y: o.y, z: o.z, r }); this.S.say('clears', null, { at: [o.x, o.y + 0.1, o.z], r }) }
  hear(e) { const f = e.foe; if (!this.S.run) return; if (e.t === 'dead' && f && !f.boss && !f.copy) { if (f.little) { this.back(this.of(f.region) ?? this.whose(f), 0.22); this.frees(f, 26) } else if (PAYS[f.kind]) this.back(this.at(f), PAYS[f.kind]) } else if (e.t === 'lamp') { this.back(this.whose(f), 0.05); this.frees(f, 15) } else if (e.t === 'loses') { const q = this.whose(e.who); if (q && q.k) q.k = Math.min(1, q.k + 0.03) } }
  // how much stronger he is
  get hard() { const R = this.S.run, q = R && this.of(R.region.name); return 1 + HARD * (q?.k ?? 0) }
  step(dt) { const R = this.S.run, p = R.phase, out = p === 'way' || p === 'choice', n = dt / (60 * MINUTES) * (1 + (NIGHT - 1) * R.night); for (const q of this.list) { const his = q.name === R.region.name && p === 'stage'; if (R.beaten.includes(q.boss) || p === 'north' || p === 'end') { q.k = Math.max(0, q.k - dt * 0.3); q.r *= 1 - near(1.2, dt); if (q.r < 0.5) q.r = 0; continue } if (out) q.k = Math.min(1, q.k + n * (1 - START)); const want = his ? 0 : 14 + (WIDE - 14) * q.k; q.r += (want - q.r) * near(his ? 1.6 : 0.8, dt) } }
}
void clamp
