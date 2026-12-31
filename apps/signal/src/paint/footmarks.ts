// What feet do to the ground: a dash, a jump, a landing, a slam, and a guard that breaks.
import {Number, Option} from 'effect'

import {WithKit, sideOf, standingAt} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import type {Stamp} from './ground.ts'
import {VALUES} from './values.ts'

import type {Standing} from '#hands/subject.ts'
import type {EventName} from '#rules/events.ts'
import type {WireEvent} from '#rules/frame.ts'
import {motionOf} from '#rules/kinds.ts'
import {Vec} from '#rules/vector.ts'

const ALONG = new Vec(1, 0, 0)

// He struck as he came down from high.
function falls(event: WireEvent, one: Standing) {
	return motionOf(one.body.kind, event.move).falls > 0
}

export class Footmarks extends WithKit implements FightEffect {
	private readonly from = new Vec()
	private readonly way = new Vec()
	private readonly heard: Partial<Record<EventName, (event: WireEvent, one: Standing, frame: Picture) => void>> = {
		broken: (_event, one, frame) => {
			this.broken(one, frame)
		},
		dash: (event, one) => {
			this.skid(event, one, VALUES.marks.skid.dash[sideOf(event.source)], 0.1)
		},
		dashend: (event, one) => {
			this.skid(event, one, VALUES.marks.skid.dashend[sideOf(event.source)], -0.2)
		},
		jump: event => {
			// Under water it moves the surface, not the bed.
			if (event.y >= 0) this.mark(event, event.y + 0.4, VALUES.marks.ring.jump)
		},
		land: (event, one) => {
			if (event.y < 0 || falls(event, one)) return
			this.mark(event, event.y + 0.4, VALUES.marks.ring.land)
			if (event.power > VALUES.marks.hard) this.mark(event, one.at.y + 0.5, VALUES.marks.crack.hard)
		},
		slam: (event, one) => {
			const size = VALUES.marks.size[one.body.kind.foe || falls(event, one) ? 'great' : 'small']
			for (const stamp of [VALUES.marks.crack.slam, VALUES.marks.ring.slam]) {
				this.mark(event, event.y + 0.5, {...stamp, long: stamp.long * size, wide: stamp.wide * size})
			}
		},
		stagger: (_event, one, frame) => {
			if (frame.calm) this.broken(one, frame)
		}
	}
	hear(event: WireEvent, frame: Picture) {
		Option.map(standingAt(frame, event.n === 'stagger' ? event.target : event.source), one =>
			this.heard[event.n]?.(event, one, frame)
		)
	}
	private mark(event: WireEvent, y: number, stamp: Stamp) {
		this.kit.ground.drop(this.from.put(event.x, y, event.z), ALONG, stamp)
	}
	private skid(event: WireEvent, one: Standing, stamp: Stamp, ahead: number) {
		if (one.at.y < 0) return
		this.way.put(event.dx, 0, event.dz)
		this.from.put(event.x, one.at.y + 0.5, event.z).add(this.way, ahead)
		this.kit.ground.drop(this.from, this.way, stamp)
	}
	// Across the picture.
	private broken(one: Standing, frame: Picture) {
		this.from.put(one.at.x, Number.increment(one.at.y), one.at.z)
		this.way.put(Math.cos(frame.cam[3]), 0, -Math.sin(frame.cam[3]))
		this.kit.ground.drop(this.from, this.way, VALUES.marks.broken)
	}
}
