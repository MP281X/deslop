// When the winners' moment (../moment.js) begins: a boss has burst, a run is over, and on the first morning of the next run when they come down out of the sky. Rules only; ../moment-show.js makes the picture of it
import { Moment } from '../moment.js'
import { hyp } from './math.js'
export class After {
  constructor(S) { this.S = S; this.due = null; S.hears.push((e) => { const f = e.foe; if (e.t === 'dead' && f?.kind === 'doorman') { this.lies = f; f.died = S.time }
    if (e.t === 'dead' && f?.boss && !f.copy) this.due = { t: 0.9, o: { kind: 'boss', find: 'mask', who: e.who?.person ? e.who : undefined, at: [f.x, f.y, f.z] } }
    else if (e.t === 'won') this.due = { t: 0.8, o: { kind: 'end', how: S.end?.how, who: e.won ?? null, ball: e.ball ?? null, at: e.at } }
    else if (e.t === 'next') { S.moment?.ends(); this.due = { fall: true, o: { kind: 'morning', who: S.run?.kept ?? undefined } } } }) }
  // the ending waits for them, but not for ever
  get busy() { return !!this.due || !!this.S.moment }
  step(dt) { const S = this.S, d = this.due, h = S.people[0]; { const B = this.lies; if (B && (S.moment || d) && S.time - B.died > 0.45) B.hid = Math.min(1, (B.hid ?? 0) + dt / 0.9) } /* a tall one who has fallen lies before the lens: down into the ink he goes */ if (S.moment) { S.moment.step(dt); if (S.moment.done) S.moment = null } if (!d) return
    if (d.fall) { if (h.y - S.land.floor(h.x, h.z, h.y) > 24 && !h.ground) return } else if ((d.t -= dt) > 0) return
    this.due = null; S.moment?.ends(); const L = S.people.filter((p) => p === h || !p.gone && !(p.rival && !p.ally) && hyp(p.x - h.x, p.y - h.y, p.z - h.z) < 45), o = d.o; if (o.who && !L.includes(o.who)) delete o.who; o.at ??= [h.x, h.y, h.z]; S.moment = new Moment({ people: L, land: S.land }, o) }
}
// what a head may still do while it lasts: I, or what the moment asks of it
export const asks = (S, M, m, I) => S.moment?.mind(M, m, { ...I, mx: 0, mz: 0, hit: false, jump: false, dodge: false }) ?? I
