// The shadows of two others on the floor of the one just beaten: the same figures, cut out of ink, all about as tall as a door, standing quietly until somebody hits one. Picture only; run.js says where and when
import { ready, FIGURES } from '../foes/index.js'
import { body } from './doorman.body.js'
import { body as hangs, lighter } from './plumb.body.js'
import { body as stands } from './mason.body.js'
// how large each is drawn, and how high its feet are above what it calls its place
const SIZE = { understudy: 1.15, doorman: 1, stray: 0.5, conductor: 0.72, plumb: 0.4, mason: 0.26 }, UP = { stray: 0.85, plumb: 2.2 }
export class Called {
  constructor(fight) { this.f = fight; this.has = {} }
  // fetched while the fight goes on, made while he lies there: nobody waits for them
  makes(k) { const h = (this.has[k] ??= {}); if (!h.p) h.p = ready('shadow:' + k).then(() => { h.here = true }); return h }
  show(t, dt) {
    const R = this.f.run, S = this.f.S; if (!R) return; const late = R.phase === 'choice' || R.phase === 'stage' && R.boss?.s === 'dead'; if (R.phase === 'stage' || late) for (const r of R.two ?? []) { const h = this.makes(r.boss); if (late && h.here && !h.G && !this.busy) { this.busy = true; h.G = new FIGURES['shadow:' + r.boss](this.f.F); this.f.early(h.G.G, ...(h.G.strokes ?? []).map((s) => s.mesh)); return } } this.busy = false
    for (const k in this.has) { const h = this.has[k], p = h.G && S.props.find((p) => p.kind === 'call' && p.of === k); if (!h.G) continue; if (!p || p.fade >= 1) { h.G.G.visible = false; h.b = null; h.G.cold = true; continue } h.G.G.visible = true; h.b ??= this.one(k, p); this.draw(k, h, p, t, dt) } }
  // somebody who does nothing: made by the rules like the real one, but nobody ever steps it
  one(k, p) { const S = this.f.S, foes = S.foes, boss = this.f.boss, set = S.set; S.foes = []; const b = this.f.run.o.boss(p.region); S.foes = foes; this.f.boss = boss; S.set = set; Object.defineProperty(b, 'shown', { get: () => b.t }); Object.assign(b, { x: p.x, y: p.y + (UP[k] ?? 0), z: p.z, yaw: p.yaw, s: 'idle', t: 0, hid: 0, v: 0, vx: 0, vz: 0, stop: 0 }); if (b.seat) b.seat = { x: b.x, y: b.y, z: b.z, yaw: p.yaw }; return b }
  draw(k, h, p, t, dt) { const G = h.G, f = h.b, floor = () => p.y; f.t += dt
    G.show(k === 'doorman' ? body(f, dt, t) : k === 'plumb' ? hangs(f, dt, t, floor) : k === 'mason' ? stands(f, t, floor) : k === 'conductor' ? Object.assign((f.body ??= {}), { x: f.x, y: f.y, z: f.z, yaw: f.yaw, s: 'idle', t: f.t, face: 1, side: 1, move: f.move, blowN: 0, v: 0, stop: 0, b: f.b, beat: this.f.S.clock ?? t }) : f, t, dt); if (k === 'plumb') lighter(G, f); G.fade = p.fade; const q = SIZE[k], g = G.G; g.scale.setScalar(q); g.position.set(f.x * (1 - q), p.y * (1 - q), f.z * (1 - q)) }
}
