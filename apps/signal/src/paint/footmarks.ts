// What feet do to the ground: a dash, a jump, a landing, a slam, and a guard that breaks.
import {Number, Option} from 'effect'

import {sideOf, standingAt} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import type {Ground, Stamp} from './ground.ts'
import {VALUES} from './values.ts'

import type {Standing} from '#hands/subject.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/kinds.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

const SIZE = VALUES.marks.size

const ALONG = new Vec(1, 0, 0)

function sizeOf(event: WireEvent) {
	if (NAMES[event.move] === 'heavy') return SIZE.heavy
	return NAMES[event.move] === 'fallcut' || event.source >= FRIENDS ? SIZE.fall : SIZE.other
}

export class Footmarks implements FightEffect {
	private readonly ground: Ground
	private readonly from = new Vec()
	private readonly way = new Vec()
	private readonly heard: Readonly<Record<string, (event: WireEvent, one: Standing, frame: Picture) => void>> = {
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
			if (event.y < 0 || NAMES[event.move] === 'fallcut') return
			this.mark(event, event.y + 0.4, VALUES.marks.ring.land)
			if (event.power > VALUES.marks.hard) this.mark(event, one.at.y + 0.5, VALUES.marks.crack.hard)
		},
		slam: event => {
			const size = sizeOf(event)
			for (const stamp of [VALUES.marks.crack.slam, VALUES.marks.ring.slam]) {
				this.mark(event, event.y + 0.5, {...stamp, long: stamp.long * size, wide: stamp.wide * size})
			}
		},
		stagger: (_event, one, frame) => {
			if (frame.calm) this.broken(one, frame)
		}
	}
	constructor(kit: Kit) {
		this.ground = kit.ground
	}

	hear(event: WireEvent, frame: Picture) {
		Option.map(standingAt(frame, event.n === 'stagger' ? event.target : event.source), one =>
			this.heard[event.n]?.(event, one, frame)
		)
	}
	private mark(event: WireEvent, y: number, stamp: Stamp) {
		this.ground.drop(this.from.put(event.x, y, event.z), ALONG, stamp)
	}
	private skid(event: WireEvent, one: Standing, stamp: Stamp, ahead: number) {
		if (one.at.y < 0) return
		this.way.put(event.dx, 0, event.dz)
		this.from.put(event.x, one.at.y + 0.5, event.z).add(this.way, ahead)
		this.ground.drop(this.from, this.way, stamp)
	}
	// Across the picture.
	private broken(one: Standing, frame: Picture) {
		this.from.put(one.at.x, Number.increment(one.at.y), one.at.z)
		this.way.put(Math.cos(frame.cam[3]), 0, -Math.sin(frame.cam[3]))
		this.ground.drop(this.from, this.way, VALUES.marks.broken)
	}
}
