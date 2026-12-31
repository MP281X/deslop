// One tear for this player. An unrelated landing in the shared fight
// cannot close it, nor can a departing fighter leave the world in ink.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {standingAt} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import type {Pen} from './pen.ts'
import {VALUES, beat} from './values.ts'

import {shiftOf} from '#hands/subject.ts'
import type {RenderStateOptions} from '#render/engine.ts'
import type {WireEvent} from '#rules/frame.ts'
import {motionOf} from '#rules/kinds.ts'
import {ease, larger} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// A crit of who plays here, or an enemy's red blow against him.
function tears(event: WireEvent, frame: Picture) {
	if (event.source === frame.slot) return true
	if (event.target !== frame.slot) return false
	return Option.exists(
		standingAt(frame, event.source),
		one => one.body.kind.foe && motionOf(one.body.kind, event.move).warn === 'red'
	)
}

export class World implements FightEffect {
	private readonly pen: Pen
	private start = 0
	private end = 0
	private source = -1
	private target = -1
	private cut: Required<RenderStateOptions>['cut'] = Option.none()
	private readonly wound = new Vec()
	private readonly way = new Vec()
	private last = -Infinity
	private whole = false
	// Whether it was opened by an enemy's red blow, instead of by who plays here.
	private red = false
	constructor(pen: Pen) {
		this.pen = pen
	}

	get active() {
		return this.target >= 0
	}
	redFor(slot: number) {
		return this.active && this.red && this.source === slot
	}
	// It decides something, and the last such moment is long past.
	private isRare(event: WireEvent, frame: Picture) {
		return (
			frame.wall - this.last > VALUES.world.rests &&
			Option.exists(standingAt(frame, event.target), one => one.body.kind.role === 'boss' || one.body.dead)
		)
	}
	private open(event: WireEvent, frame: Picture) {
		this.whole = this.isRare(event, frame)
		if (this.whole) this.last = frame.wall
		this.start = frame.wall
		this.end = frame.wall + (this.whole ? VALUES.world.holds : 0)
		this.source = event.source
		this.target = event.target
		this.red = event.source !== frame.slot
		this.wound.put(event.x, event.y, event.z)
		this.cut = this.whole
			? Option.some({a: this.pen.angle(this.way.put(event.dx, event.dy, event.dz)), x: event.x, y: event.y, z: event.z})
			: Option.none()
	}
	hear(event: WireEvent, frame: Picture) {
		if (frame.calm) return
		const isOpen = frame.wall < this.end
		if (event.n === 'critend' && event.source === this.source && event.target === this.target && isOpen) {
			this.end = larger(frame.wall, this.start + VALUES.world.least)
		} else if (event.n === 'crit' && !isOpen && tears(event, frame)) {
			this.open(event, frame)
		}
	}

	state(frame: Picture) {
		if (this.target < 0) return {}
		const open = VALUES.world.opens[beat(frame.wall - this.start)]
		if (this.whole && Predicate.isNotUndefined(open)) {
			const cut = this.cut
			this.cut = Option.none()
			return {cut, flip: true, style: 1 - open}
		}
		if (frame.wall < this.end) return {flip: true, style: 0}
		const u = (frame.wall - this.end) / VALUES.world.ebbs
		if (u >= 1) {
			this.target = -1
			return {}
		}
		pipe(
			frame.standing,
			Array.findFirst(one => one.nth === (this.target === frame.slot ? 0 : Number.increment(this.target))),
			Option.map(one => {
				this.wound.sum(one.body.rig.pelvis.at, shiftOf(one, this.way))
			})
		)
		const s = (this.whole ? 0.91 : VALUES.world.near / (4 + VALUES.world.near)) * (1 - ease(u))
		return {
			ebb: {radius: (4 * s) / (1 - s) + 0.02, x: this.wound.x, y: this.wound.y, z: this.wound.z},
			flip: true,
			style: 1
		}
	}
}
