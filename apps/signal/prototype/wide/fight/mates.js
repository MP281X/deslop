// The others: a body, a head of its own (minds.js) and the very same way to move as you. When people play together the head is a person and everything else stays
import { M, solid, scene, own } from '../scene.js'
import { HULL, U, Pile, inks } from '../kit.js'
import { Body } from '../../look/body.js'
import { Move, H } from '../move.js'
import { SAYS } from '../../look/says.js'
import { Mind } from './minds.js'
import { Kin } from './people.js'
import { asks } from './after.js'
import { clamp, hyp, near, wrap, gap } from './math.js'
export class Mate {
  // kin: 0 Magpie, 1 Lark, the two who are not with you
  constructor(S, play, i, kind = 'friend', kin = -1) { this.play = play; this.move = new Move(play.solid, { water: (x, z) => play.water(x, z), winds: () => play.things.winds }); this.t = i * 3.7; this.i = i; const n = solid.length
    this.F = new Body({ own, M, HULL, inks, solid, scene, U, Pile }, 3, { friend: true }).color(kin < 0 ? i : 6 + kin); if (kin >= 0) this.F.dress?.(kin ? 'lark' : 'magpie'); for (const m of solid.slice(n)) for (const q of [m, ...m.children]) { if (q === m) { q.layers.enable(1); q.layers.enable(2) } q.layers.enable(3) }
    this.m = S.join(this.move.me, { mate: this }); this.near(play.me); this.m.show = this.m.yaw; if (kin >= 0) S.folk.add(this.m, kin); this.mind = kin < 0 ? new Mind(S, this.m, kind, i + 5) : new Kin(S, this.m, i + 5); this.mind.lead = play.me; this.old = { ...this.m }; this.F.play('idle', 0, { dt: 1 / 60 }); this.base = { ...this.F.want } }
  // beside whoever they follow
  near(o) { const a = (o.yaw ?? 0) + 2.2 + this.i * 1.1, S = this.play.solid, x = o.x + Math.sin(a) * 2.6, z = o.z + Math.cos(a) * 2.6, y = S.floor(x, o.y + 1.2, z, 0.2, 0, 6); if (y > o.y - 4) this.move.put(x, y, z, o.yaw); else this.move.put(o.x, o.y, o.z, o.yaw); this.cold = true }
  step(S, h) { const m = this.m, o = this.play.me; if (m.s !== 'down' && !m.busy && o.ground && o.s !== 'fall' && (gap(m, o) > (m.rival ? 62 : 48) || m.lost && gap(m, o) > 14)) { this.play.puff(18, m.x, m.y + 1, m.z); this.near(o); this.play.puff(18, m.x, m.y + 1, m.z) } this.old.x = m.x; this.old.y = m.y; this.old.z = m.z; const I = asks(S, this.mind, m, this.mind.think(h)), stick = Math.min(1, hyp(I.mx, I.mz)); S.act(m, h, I, stick > 0.1 ? Math.atan2(I.mx, I.mz) : m.yaw, stick); if (m.stop > 0) return; I.yaw = m.eye ?? 0; I.held = !!I.jumpHeld; this.move.step(h, I); this.move.heard.length = 0 }
  hails(dt) { const h = this.m.hails; if (!h) return undefined; h.t += dt; if (h.t > SAYS[h.k]) this.m.hails = null; return h }
  draw(dt, k, pose) { const m = this.m, o = this.old, F = this.F, s = m.s, v = hyp(m.vx, m.vz), D = m.stop > 0 ? 0 : dt; this.t += dt; F.far = gap(m, this.play.me) > 16; if (hyp(m.x - o.x, m.y - o.y, m.z - o.z) > 3) { o.x = m.x; o.y = m.y; o.z = m.z } m.show += wrap((m.mood === 'bout' && m.s === 'run' ? m.eye : m.yaw) - m.show) * near(22, dt); F.place(o.x + (m.x - o.x) * k, o.y + (m.y - o.y) * k, o.z + (m.z - o.z) * k, m.show)
    // the same poses as yours (../play.js), and what two do together
    if (s === 'fall') m.open > 0.4 ? F.play('glide', m.t, { v: 9, turn: m.lean, pitch: 0, lift: 1, dt: D }) : F.play('dive', 1 + m.t, { vy: m.vy, v, dt: D })
    else if (pose) F.play(pose[0], pose[1], { ...pose[2], dt: D })
    else if (m.duo && F.knows?.(m.duo.k)) F.play(m.duo.k, m.duo.t, { ...m.duo, v: m.duo.v ?? m.v, turn: m.lean, pitch: m.pitch, lift: m.lift, dt: D })
    else if (s === 'glide') F.play('glide', m.t, { v: m.v, turn: m.lean, pitch: m.pitch, lift: m.lift, hand: m.hand, dt: D })
    else if (s === 'climb') F.play(m.spring > 0 ? 'leap' : 'climb', m.spring > 0 ? 0.42 - m.spring : m.t, { n: m.wall, up: m.up, side: m.side, vu: m.vu, vs: m.vs, dt: D })
    else if (s === 'over') F.play('over', m.t, { u: m.u, h: m.rise, edge: m.edge, n: m.wall, dt: D })
    else if (s === 'dive') F.play('dive', m.t, { vy: m.vy, v, dt: D })
    else if (s === 'slide') F.play('slide', m.t, { n: m.g, v, dt: D })
    else if (s === 'roll') F.play('dodge', m.t, { end: 0.6, dt: D })
    else if (m.wet) F.play(v > 0.6 ? 'swim' : 'idle', this.t, { v, dt: D })
    else if (!m.ground) F.play('air', m.t, { vy: m.vy, v, dt: D })
    else if (v > 0.35) F.play('run', this.t, { speed: v, bears: m.bears, lean: [0.1 * v / 8, -clamp(wrap(m.yaw - m.show) * 0.5, -0.2, 0.2)], dt: D })
    else F.play('idle', this.t, { says: m.says ?? this.hails(dt), bears: m.bears, dt: D }) }
}
void H
