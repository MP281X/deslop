// What starts the friends' gestures (../look/says.js draws them). No new button: a tap with nothing to hit and a friend in sight waves; tap on and it is a bow, then a dance. Rules only: it writes m.says = { k, t, aim } on everybody
import { SAYS } from '../look/says.js'
const hyp = Math.hypot, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), ROW = ['wave', 'bow', 'dance'], AWAY = 14
export class Talk {
  constructor(play) { this.play = play; this.still = this.calm = 0; this.last = -9; this.n = 0; this.t = 0; this.wait = []; this.charms = 0 }
  start(m, k, aim = null) { m.says = { k, t: 0, aim } }
  // once a picture, before the rules. I: the hands, W: what waits for the next step. A tap that says something hits nothing
  step(dt, I, W) {
    const M = this.play.fight.S.moment; if (M && !M.done) { this.wait.length = 0; return } // the moment after a big fight speaks for everybody (moment.js)
    const P = this.play, m = P.me, S = P.fight.S, stick = hyp(I.mx, I.mz) > 0.1, tap = I.hit || W.hit, stand = m.s === 'run' && m.ground && !m.wet && !m.busy && !(m.stop > 0) && hyp(m.vx, m.vz) < 0.35; this.t += dt
    const L = (P.fight.mates ?? []).filter((f) => !f.m.rival && f.m.s !== 'down'), foe = S.foes.some((f) => f.hp > 0 && f.solid !== false && hyp(f.x - m.x, f.z - m.z) < AWAY); this.still = stand && !stick ? this.still + dt : 0; this.fought = foe ? (this.fought ?? 0) + dt : this.fought
    // a fight is over and you stand: bow to each other
    this.calm = foe ? 0 : this.calm + dt; const won = this.fought > 3 && this.calm > 0.8; if (this.calm > 6) this.fought = 0
    const stop = !stand || stick || foe || I.jump || I.dodge || W.jump || W.dodge; if (stop) { if (m.says) this.last = this.t; m.says = null } else if (m.says && (m.says.t += dt) > SAYS[m.says.k]) { m.says = null; this.last = this.t }
    for (const f of L) this.mate(f.m, dt, foe, m)
    const n = m.charms?.length ?? 0; if (n > this.charms && stand && !foe) this.start(m, 'show'); this.charms = n; if (stop) { if (stick) this.wait.length = 0; return }
    const sees = L.filter((f) => hyp(f.m.x - m.x, f.m.z - m.z) < 25 && Math.abs(f.m.y - m.y) < 6 && Math.abs(wrap(Math.atan2(f.m.x - m.x, f.m.z - m.z) - P.lens.yaw)) < (hyp(f.m.x - m.x, f.m.z - m.z) < 4 ? 1.4 : 0.6)), near = (R) => (S.props ?? []).some((p) => !p.open && !p.lit && hyp(p.x - m.x, p.z - m.z) < R && Math.abs(p.y - m.y) < 2) || (S.crew ?? []).some((p) => p !== m && p.s === 'down' && hyp(p.x - m.x, p.z - m.z) < R + 1)
    const to = sees.sort((a, b) => hyp(a.m.x - m.x, a.m.z - m.z) - hyp(b.m.x - m.x, b.m.z - m.z))[0], turn = (k) => { if (to) m.yaw += wrap(Math.atan2(to.m.x - m.x, to.m.z - m.z) - m.yaw) * (1 - Math.exp(-k * dt)) }
    if (tap && this.still > 0.6 && (to || this.aimed()) && !near(3)) { I.hit = false; W.hit = null; const far = this.aimed(); if (far && !m.says) this.start(m, 'point', far); else if (to) { this.n = m.says || this.t - this.last < 1.5 ? (this.n + 1) % 3 : 0; this.start(m, ROW[this.n]); this.ask(L, ROW[this.n]) } return }
    if (won && this.still > 0.8 && to && !m.says) { this.fought = 0; this.n = 1; this.start(m, 'bow'); this.ask(L, 'bow') }
    // standing about: turn to whoever stands with you; where a lamp burns, sit down together
    const by = to && hyp(to.m.x - m.x, to.m.z - m.z) < 5; if (m.says?.aim) this.faces(m, dt); else if (m.says && m.says.k !== 'point' && m.says.k !== 'sit') turn(9); else if (!m.says && by && this.still > 2.5) turn(3); if (m.says || this.still < 4) return
    const lamp = (S.props ?? []).find((p) => p.kind === 'lamp' && p.lit && hyp(p.x - m.x, p.z - m.z) < 4 && Math.abs(p.y - m.y) < 1.5); if (lamp && by) { const a = [lamp.x, lamp.y + 1, lamp.z]; this.start(m, 'sit', a); this.ask(L, 'sit', a) }
  }
  // the chest nobody has opened or the master of the place, if you look straight at it and see it
  aimed() { const P = this.play, m = P.me, S = P.fight.S, l = P.lens, x = l.x, y = l.y, z = l.z, ok = (p, h) => { const X = p.x - x, Y = p.y + h - y, Z = p.z - z, d = hyp(X, Y, Z), D = hyp(p.x - m.x, p.z - m.z); return D > 6 && D < 90 && Math.abs(wrap(Math.atan2(X, Z) - l.yaw)) < 0.14 && P.solid.cast(x, y, z, X / d, Y / d, Z / d, d, 0.05) > d - (p.boss ? 6 : 1.5) }; for (const p of S.props ?? []) if (p.kind === 'chest' && !p.open && !p.night && ok(p, 0.4)) return [p.x, p.y + 0.4, p.z]; for (const f of S.foes) if (f.boss && f.hp > 0 && ok(f, 2)) return [f.x, f.y + 2, f.z]; return null }
  // the arm and the head reach about 50 degrees to the side by themselves, the rest is a turn of the feet
  faces(m, dt) { const [x, , z] = m.says.aim, d = wrap(Math.atan2(x - m.x, z - m.z) - m.yaw), o = Math.abs(d) - 0.8; if (o > 0) m.yaw += Math.sign(d) * o * (1 - Math.exp(-9 * dt)) }
  // friends answer, each after a moment of their own; who dances dances the same beat
  ask(L, k, aim = null) { this.wait = L.filter((f) => hyp(f.m.x - this.play.me.x, f.m.z - this.play.me.z) < 25).map((f, i) => ({ m: f.m, k, aim, at: this.t + 0.4 + ((i * 0.37 + this.t) % (k === 'bow' ? 0.3 : 0.5)) })) }
  mate(q, dt, foe, m) { const v = hyp(q.vx, q.vz), w = this.wait.find((o) => o.m === q); if (w && this.t > w.at) { if (v < 0.35 && q.s === 'run' && q.ground && !q.busy && !foe) this.start(q, w.k, w.aim); if (q.says || this.t > w.at + 2) this.wait.splice(this.wait.indexOf(w), 1) } const s = q.says; if (!s) return; s.t += dt; if (s.k === 'dance' && m.says?.k === 'dance') s.t = m.says.t; if (s.aim) this.faces(q, dt); else if (s.k !== 'sit') q.yaw += wrap(Math.atan2(m.x - q.x, m.z - q.z) - q.yaw) * (1 - Math.exp(-9 * dt)); if (v > 0.35 || q.s !== 'run' || foe || s.t > SAYS[s.k] || 'dance sit'.includes(s.k) && m.says?.k !== s.k) q.says = null }
}
