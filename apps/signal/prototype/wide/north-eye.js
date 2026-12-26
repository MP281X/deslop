// The lens for the four seconds in which the mask moves (north-live.js: at .45 s it begins to move, at 2.75 it stands, at 2.95 its eyes open, at 3.55 they blink, from 3.3 the ink runs).
// It sinks behind the friends until they stand small and dark against the sheet, follows the head up while the picture grows wide, stands quite still when the eyes open, goes a little nearer for the blink, and gives you your own lens back, which by then looks at the mask too
//   wake(play) once, when the ending is decided
import { STAGE, FACE } from './north-places.js'
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), ss = (v) => { v = clamp(v); return v * v * (3 - 2 * v) }, mix = (a, b, k) => a + (b - a) * k, { sin, hypot, max, min, abs, PI } = Math, LONG = 4.6
export const wake = (play) => {
  const L = play.lens; if (!L?.to) return; const was = L.to, from = L.t; let S = null, turned = false
  // where to stand: behind the middle of them all, to the south, with no paper screen before the lens
  const stands = () => { const all = [play.me, ...(play.fight?.mates ?? []).map((q) => q.m)].filter((m) => abs(m.x - STAGE.x) < 26 && abs(m.z - STAGE.z) < 26), n = all.length || 1, X = all.length ? all.reduce((a, m) => a + m.x, 0) / n : play.me.x, Z = all.length ? all.reduce((a, m) => max(a, m.z), -1e9) : play.me.z, z = min(STAGE.z + 24, Z + 6.2), cover = (play.things.north?.cover ?? []).filter((c) => !c.broken)
    const free = (x) => cover.every((c) => { const d = clamp((z - c.z) / max(0.1, z - Z + 1)); return hypot(x - c.x, z - c.z) > 3.2 && !(c.z < z && c.z > Z - 1 && abs(mix(x, X, d) - c.x) < 2.6) }), x = [0, 2, -2, 4, -4, 6, -6].map((d) => mix(X, STAGE.x, 0.2) + d).find(free) ?? X; return { x, y: max(STAGE.y, play.me.y) + 0.85, z } }
  L.to = (c) => { was.call(L, c); const t = L.t - from; if (t > LONG) { L.to = was; return } S ??= stands(); if (t > 1.6 && !turned) { turned = true; L.set(0, 0.06) }
    const k = ss(t / 0.75) * (1 - ss((t - LONG + 0.75) / 0.75)), slim = c.aspect < 0.9, up = ss((t - 0.55) / 2.2), near = ss((t - 2.95) / 0.35) - ss((t - 3.62) / 0.5), roll = t > 0.45 && t < 2.8 ? sin((t - 0.45) / 2.35 * PI) : 0, q = c.quaternion.clone(), f = c.fov
    // it shakes with the weight of the head, not after it stands
    const a = 0.045 * roll, y = S.y + 0.5 * up; c.position.set(mix(c.position.x, S.x, k) + a * sin(t * 71), mix(c.position.y, y, k) + a * sin(t * 93), mix(c.position.z, S.z - 0.7 * near, k)); const x = c.position.x, z = c.position.z
    const high = mix(slim ? 0.10 : 0.07, slim ? 0.235 : 0.20, up) + 0.02 * near, d = abs(FACE.near.z - z); c.lookAt(mix(FACE.x, x, 0.25), c.position.y + d * high, FACE.near.z); const b = c.quaternion.clone(); c.quaternion.copy(q).slerp(b, k)
    c.fov = mix(f, mix(slim ? 50 : 38, slim ? 66 : 47, up) - 5 * near, k) } }
