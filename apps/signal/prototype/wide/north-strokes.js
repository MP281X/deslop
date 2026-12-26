// Who paints the sheet, and with what: a blow is a bow of the brush and rays that fly three to five metres on; whoever is thrown leaves a long smear, whoever falls a great blot, and a roll through wet paint takes it along; whoever has struck drips for a few steps
import { STAGE } from './north-places.js'
const { sin, cos, atan2, hypot, abs, min } = Math, INK = [0.07, 0.06, 0.10]
export function strokes({ A, paint }) { const own = new Map() // each person: where they were, and the colour that drips off them
  const colour = (m) => { const F = m === window.play?.me ? window.play.F : m?.mate?.F; return F?.loud ?? (F?.mat ? F.mat.uniforms.uLoud.value.toArray() : INK) }, of = (m) => own.get(m) ?? (own.set(m, { x: m.x, z: m.z, run: 0, wet: null, left: 0 }), own.get(m)), here = (at, k = 7) => at && abs(at[1] - STAGE.y) < k && abs(at[0] - STAGE.x) < 26 && abs(at[2] - STAGE.z) < 26
  const by = (e) => (e.foe?.who ? colour(e.foe.who) : INK), way = (e, m) => (e.dir ? atan2(e.dir[0], e.dir[1]) : m?.yaw ?? 0), drip = (m, c, long, wide) => { const o = of(m); Object.assign(o, { x: m.x, z: m.z, run: 0, wet: c, left: long, full: long, wide }) }
  const bow = (c, m, k) => paint.add(c, m.x, m.z, m.yaw, k, 'cut'), rays = (c, x, z, a, long, wide) => paint.add(c, x + sin(a) * long / 2, z + cos(a) * long / 2, a, wide, 'fling', long / 2)
  const hear = (e) => { const m = e.who, at = e.at ?? (m && [m.x, m.y, m.z]); if (!m || !here(at)) return; const c = colour(m), a = way(e, m)
    if (e.t === 'miss') { bow(c, m, 3.2); rays(c, m.x + sin(m.yaw), m.z + cos(m.yaw), m.yaw, 4, 1.1); drip(m, c, 5, 0.34) }
    else if (e.t === 'hit' || e.t === 'shoved' || e.t === 'shut') { bow(c, m, e.big ? 4.6 : 3.6); rays(c, at[0], at[2], a, e.big ? 7 : 5.4, e.big ? 2.5 : 1.8); paint.add(c, at[0] + sin(a) * 1.4, at[2] + cos(a) * 1.4, a, e.big ? 3.4 : 2.5, 'splash'); drip(m, c, 5, 0.34); if (e.t === 'shoved' && e.q) drip(e.q, c, 8, 0.8) }
    else if (e.t === 'hurt') { paint.add(by(e), at[0], at[2], a, 2.8, 'splash'); drip(m, by(e), 8, 0.8) } else if (e.t === 'down') { paint.add(by(e), at[0], at[2], a, 5.2, 'fall'); drip(m, by(e), 5, 0.9) }
    else if (e.t === 'slam') { const c = by(e); paint.add(c, at[0], at[2], 0, 5, 'fall'); for (let i = 0; i < 4; i++) rays(c, at[0], at[2], i * 1.571 + 0.5, 5.5, 1.1) } }
  let S = null; return {
    tick() { const s = window.play?.fight?.S; if (!s) return; if (s !== S) { S = s; own.clear(); s.hears.push(hear) } for (const m of s.people) { if (!here([m.x, m.y, m.z], 1.9)) { own.delete(m); continue } const o = of(m), X = m.x - o.x, Z = m.z - o.z, d = hypot(X, Z); if (d > 4) { o.x = m.x; o.z = m.z; continue } if (d < 0.32) continue
      // a roll wets itself in whatever colour it goes through, and carries it on
      if (m.s === 'roll' && !(o.left > 0)) { const c = paint.at(m.x, m.z); if (c) Object.assign(o, { wet: c, left: 5, full: 5, wide: 0.5, run: 0 }) }
      if (o.left > 0) { const a = atan2(X, Z), l = d / 2 + 0.16; if (d > 0.05 && hypot(m.vx, m.vz) > 1.2) { paint.add(o.wet, o.x + X / 2, o.z + Z / 2, a, o.wide * (0.7 + 0.3 * min(1, o.left / 2)), 'smear', l, o.run, 0.9 * (1 - o.left / o.full)); o.run += 2 } o.left -= d } o.x = m.x; o.z = m.z } },
    torn() {}, colour } }

