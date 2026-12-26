// Two others who want the same. Magpie grabs what lies about, Lark lights lamps and helps up. They run on the same legs as you and hit with the same blades.
// From the front a blow rings on theirs. They are open right after their own blow, from behind, from above and in the air; cut into their blow at the last moment and they reel. After four of these they sit down. Help one up, out of a thief's arms or from a shade, and they come along
import { Mind } from './minds.js'
import { clamp, hyp, wrap, near, fx, fz, to, gap } from './math.js'
export const KIN = [{ name: 'magpie', arm: 'hook' }, { name: 'lark', arm: 'spear' }], NERVE = 4
const far = (a, b) => hyp(a.x - b.x, (a.y - b.y) * 1.5, a.z - b.z), off = (m) => m.s === 'down' || m.s === 'taken' || m.s === 'door' || m.s === 'fall'
export class Kin extends Mind {
  constructor(S, m, seed) { super(S, m, 'friend', seed); this.stuck = 0 }
  go(I, x, z, v = 1) { const m = this.m, X = x - m.x, Z = z - m.z, d = hyp(X, Z); if (d > 0.25) { I.mx = X / d * v; I.mz = Z / d * v } return d }
  // to somewhere else in the region: along the way as long as it is far
  walk(I, o, v = 1) { const m = this.m, W = this.S.way; if (W && (gap(m, o) > 16 || Math.abs(m.y - o.y) > 2.2)) { const [x, , z] = W.next(m, W.at(o)); return this.go(I, x, z, v) } return this.go(I, o.x, o.z, v) }
  think(dt) {
    const { S, m } = this, L = this.lead, I = { mx: 0, mz: 0, hit: false, jump: false, dodge: false, eye: m.eye }; if (m.mood === 'sit' || m.daze > 0 || m.s === 'taken') { this.t += dt; return I } if (m.ally || S.end) return super.think(dt)
    if (m.mood !== 'bout' && m.mood !== 'run' && S.foes.some((f) => f.solid && !f.boss && !f.runs && gap(m, f) < 7.5 && Math.abs(f.y - m.y) < 3)) { const l = this.lead; this.lead = null; const J = super.think(dt); this.lead = l; return J }
    this.t += dt; this.next -= dt; const hits = (o) => { if (gap(m, o) < 1.7 && this.next < 0) { m.yaw = to(m, o); I.hit = true; this.next = 0.5 } }; let goal = null, v = 1
    if (m.mood === 'run') goal = m.goal
    else if (m.mood === 'bout') { const q = m.foe, d = gap(m, q), a = to(q, m), r = m.wait > 0 ? 3.6 : 2; this.go(I, q.x + fx(a + 0.4) * r, q.z + fz(a + 0.4) * r, clamp(Math.abs(d - r) * 0.9, 0, 1)); I.eye = m.eye = to(m, q); if (m.s === 'run') m.yaw = to(m, q); return I }
    else { const hurt = m.name === 'lark' && S.people.find((p) => p !== m && p.s === 'down' && gap(p, m) < 26); goal = hurt || m.want || (m.name === 'magpie' && S.time > m.next && L?.ground !== false ? L : null); if (goal === L && gap(m, L) < 3) goal = null; else if (goal !== L) if (goal) hits(goal); if (!goal && L) { const W = S.way, n = m.name === 'lark'; if (W) { const [x, y, z] = W.point(W.at(L) + (n ? 7 : 13) + 3 * Math.sin(this.t * 0.31 + m.id)); goal = { x: x + (n ? 1.6 : -1.6), y, z: z + (n ? -1.6 : 1.6) } } else { const a = this.t * 0.2 + m.id * 3; goal = { x: L.x + fx(a) * 9, y: L.y, z: L.z + fz(a) * 9 } } v = clamp(gap(m, goal) * 0.3, 0, 1); if (v < 0.25) v = 0 } }
    if (goal) this.walk(I, goal, v); if (hyp(I.mx, I.mz) > 0.1) m.eye = I.eye = Math.atan2(I.mx, I.mz)
    // does not get on: a jump, a little aside
    if (hyp(I.mx, I.mz) > 0.5) { this.stuck = hyp(m.x - (this.lx ?? 1e9), m.z - (this.lz ?? 1e9)) + Math.abs(m.y - (this.ly ?? 0)) > 1.2 ? 0 : this.stuck + dt; if (!this.stuck) { this.lx = m.x; this.ly = m.y; this.lz = m.z } } else this.stuck = 0; if (this.stuck > 0.9) { if (this.next < 0) { I.jump = true; this.next = 0.7 } const a = Math.atan2(I.mx, I.mz) + (Math.sin(this.t * 1.3) > 0 ? 1 : -1); I.mx = fx(a); I.mz = fz(a) } m.lost = this.stuck > 5
    return I }
}
// the two of them, what they are up to, and who comes along
export class Folk {
  constructor(S) { this.S = S; S.folk = this; this.kin = []; this.signs = []; this.quiet = 0; S.hears.push((e) => this.hear(e)) }
  // o: a person that was just joined; which of the two
  add(m, i) { const S = this.S; Object.assign(m, { rival: true, ally: false, ...KIN[i], nerve: NERVE, mood: 'seek', moodT: 0, wait: 0, tired: 0, daze: 0, left: 0, want: null, next: S.time + 18 + i * 9 }); this.kin.push(m)
    // what one sees of them on the ground: where their blow will land, and how long they are open
    this.signs.push({ id: 'k' + m.id, who: m, r: 0.34, get x() { return m.x }, get y() { return m.y }, get z() { return m.z }, s: '', shade: null, get blowN() { return m.blowN }, get attacks() { return m.great && m.s === 'cut' && !m.done && (!m.ally || S.end) }, eta: () => m.great && m.s === 'cut' ? m.cut.at - m.t : 9, get danger() { const c = m.cut; return this.attacks && c.at > 0.4 ? { k: c.arc < 0.6 ? 'lane' : 'wedge', w: c.arc < 0.6 ? 0.45 : Math.min(c.arc, 3.1), a: 0.2, l: c.reach + 0.35, x: m.x, y: m.y, z: m.z, yaw: m.yaw, fill: clamp(m.t / c.at), hot: m.t > c.at - 0.12 } : null }, get bare() { return clamp(m.daze / 1.4) } }); return m }
  mood(m, s) { m.mood = s; m.moodT = 0; m.want = null }
  about() { return this.kin.filter((m) => !m.ally) }
  // away from somebody, along the way, sooner up than down
  flees(m, from, d = 34) { const W = this.S.way; if (W) { const a = W.at(m), b = W.at(from), s = a >= b - 2 && a + d < W.long - 20 ? a + d : a - d, [x, y, z] = W.point(s); m.goal = { x, y, z } } else { const a = to(from, m); m.goal = { x: m.x + fx(a) * d, y: m.y, z: m.z + fz(a) * d } } this.mood(m, 'run') }
  closed(q, m) { return q.rival && !q.ally && !this.S.end && q.mood !== 'sit' && !(q.daze > 0) && !(q.tired > 0) && q.s === 'run' && q.mood !== 'run' && Math.abs(wrap(to(q, m) - (q.mood === 'bout' ? q.eye : q.yaw))) < 1.2 && m.arm !== 'hammer' }
  blocked(q, m) { q.clangs = (q.clangs ?? 0) + 1; if (q.mood !== 'bout') this.duel(q, m); if (q.clangs > 1) { q.clangs = 0; q.wait = 0; q.now = true } }
  duel(r, q) { r.foe = q; r.left = 2; r.wait = 0.9; this.mood(r, 'bout'); this.S.say('squares', q, { r }) }
  reels(m) { if (m.rival && !m.ally && !this.S.end) this.loses(m) }
  shoved(q, m) { if (q.rival && !q.ally && !this.S.end) { this.loses(q); if (q.mood !== 'sit' && q.mood !== 'bout' && q.mood !== 'run') this.duel(q, m) } }
  loses(q) { const S = this.S; q.nerve--; if (q.bag) { S.finds?.toss(q.bag, q, q.yaw + Math.PI); q.bag = null; S.say('robbed', q.foe ?? null, { q, at: [q.x, q.y + 1, q.z] }) } if (q.nerve <= 0) { this.mood(q, 'sit'); q.s === 'cut' && S.go(q, 'run'); S.say('beaten', null, { q, at: [q.x, q.y + 1, q.z] }) } }
  joins(m, by, how) { if (m.ally || !m.rival) return; m.ally = true; m.hp = 3; m.nerve = NERVE; m.daze = 0; this.mood(m, 'seek'); m.since = this.S.time; this.S.say('joins', by, { r: m, how, at: [m.x, m.y + 1.2, m.z] }) }
  leaves(m) { m.ally = false; m.nerve = NERVE; this.flees(m, m.mate?.mind?.lead ?? this.S.people[0]); this.S.say('leaves', m, {}) }
  hear(e) { const S = this.S, m = e.who; if (e.t === 'chest' && m?.rival && !m.ally) m.took = true
    if (e.t === 'raise' && e.by && m.rival && !m.ally && !e.by.rival) this.joins(m, e.by, 'raised'); if (e.t === 'raise' && e.by?.rival && !e.by.ally && !m.rival) this.joins(e.by, m, 'helped')
    if (e.t === 'dead' && e.foe.kind === 'shade' && m && !m.rival) { const r = this.about().find((r) => gap(r, e.foe) < 5); if (r) this.joins(r, m, 'saved') } }
  // a hit on somebody who sits there helps them up
  up(m, by) { if (m.mood !== 'sit') return false; m.wait = 0; this.S.go(m, 'run'); m.rises = 0.5; if (by && !by.rival) this.joins(m, by, 'raised'); else this.mood(m, 'seek'); return true }
  // what is worth running for: near them, and best of all where you are heading
  wants(m, lead) { const S = this.S; let best = null, q = 34; for (const o of S.props) { if (o.open || o.gone || o.kind === 'lamp' && (m.name !== 'lark' || o.lit || !S.night) || o.kind === 'chest' && (m.name === 'lark' || (o.night && !S.night || far(o, lead) > 26)) || o.kind === 'charm' && (o.t < 1.4 || m.name === 'lark' || m.bag)) continue; const d = far(o, m) * 0.7 + far(o, lead) * 0.5; if (d < q) { q = d; best = o } } return best }
  step(dt) { const S = this.S; for (const m of this.kin) { m.moodT += dt; m.wait -= dt; m.tired -= dt; if (m.daze > 0) m.daze -= dt; if (S.end) { m.want = null; continue }
      if (m.mood === 'sit') { m.busy = m.s === 'run' ? false : m.busy; if (m.s === 'run') m.pose = ['sit', m.moodT, {}]; if (m.moodT > 9 && m.s === 'run') { m.nerve = NERVE; m.rises = 0.5; this.flees(m, S.people[0]) } continue }
      if (off(m)) continue; if (m.ally) { if (m.name === 'magpie' && S.time - m.since > 75 && !(S.run && S.run.phase !== 'way') && !S.foes.some((f) => f.boss && !f.chase && f.s !== 'dead')) this.leaves(m); continue }
      if (m.mood === 'run') { if (m.moodT > 7 || !m.goal || gap(m, m.goal) < 3) this.mood(m, 'seek') }
      else if (m.mood === 'bout') { const q = m.foe, d = gap(m, q); if (off(q) || d > 15 || m.moodT > 13 || m.left <= 0 && m.wait <= 0) { if (m.name === 'magpie') this.flees(m, q); else this.mood(m, 'seek') } else if (m.s === 'run' && m.ground !== false && m.wait <= 0 && d < 3 && Math.abs(q.y - m.y) < 1.2 && !(m.daze > 0)) { m.now = false; m.left--; m.wait = 2.1; m.tired = 1.9; S.draws(m, q) } }
      else if ((m.look = (m.look ?? 0) - dt) < 0) { m.look = 0.4; const L = m.mate?.mind?.lead ?? S.people[0]; m.want = this.wants(m, L)
        // the grabby one squares up now and then, never while there is a real enemy
        if (m.name === 'magpie' && S.time > m.next) { const q = S.people.find((p) => !p.rival && !off(p) && p.ground !== false && gap(p, m) < 9 && Math.abs(p.y - m.y) < 1.5); if (q && !S.foes.some((f) => f.solid && gap(f, q) < 14)) { m.next = S.time + 48; this.duel(m, q) } } } } }
}
void near
