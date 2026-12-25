// Three buttons are enough because the moment says the rest: what a hit means here and now, and which blow is about to land.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {hyp2, wrap} from './math.ts'
import type {ActionKind} from './moves.ts'
import type {Fighter, Sim} from './sim.ts'

export type Meant = {readonly isHeld: boolean; readonly mx: number; readonly mz: number}

// The blow that is coming for you: how long until it lands.
export function threat(sim: Sim, me: Fighter) {
	return pipe(
		sim.boss.b,
		Option.map(spec => {
			const far = hyp2(sim.boss.x - me.x, sim.boss.z - me.z)
			const sweep = Predicate.isUndefined(spec.arc) ? 0 : spec.dur * 0.4
			const late = Predicate.isUndefined(spec.speed) ? sweep : Number.max(0, far - 2.2) / spec.speed
			return {
				isLow: Predicate.isNotUndefined(spec.arc),
				isMine: sim.boss.s === 'blow' && (Option.contains(sim.boss.tgt, me) || far < spec.len),
				left: spec.tell + late - sim.boss.t
			}
		}),
		Option.filter(blow => blow.isMine && blow.left > -0.05)
	)
}

export function meaning(sim: Sim, me: Fighter, meant: Meant) {
	const isFree = me.ground && (!sim.boss.alive || (sim.boss.open <= 0 && !me.near(3.4)))
	const isBeside = Array.some(
		sim.items,
		item => hyp2(item.x - me.x, item.z - me.z) < 1.5 && Math.abs(item.y - me.y) < 1.5
	)
	if (!meant.isHeld) return isFree && isBeside ? ('take' as const) : ('light' as const)
	// Held towards a friend with nobody to hit: the blades change hands.
	const isAimed =
		hyp2(meant.mx, meant.mz) > 0.3 &&
		me.weapon !== 'bare' &&
		!me.w.wide &&
		Array.some(
			sim.people,
			p =>
				p !== me &&
				p.s !== 'down' &&
				p.weapon !== 'bare' &&
				Math.abs(wrap(Math.atan2(p.x - me.x, p.z - me.z) - Math.atan2(meant.mx, meant.mz))) < 0.4
		)
	return isFree && isAimed ? ('take' as const) : ('heavy' as const satisfies ActionKind)
}
