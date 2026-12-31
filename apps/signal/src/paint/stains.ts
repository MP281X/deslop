// Ink thrown by a blow, on the wall behind or else on the ground.
import {Option} from 'effect'

import {WithKit, standingAt} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import {VALUES} from './values.ts'

import type {WireEvent} from '#rules/frame.ts'
import {motionOf} from '#rules/kinds.ts'
import type {Weight} from '#rules/motion.ts'
import {Vec} from '#rules/vector.ts'

const SPLAT = VALUES.marks.splat

export class Stains extends WithKit implements FightEffect {
	private readonly from = new Vec()
	private readonly way = new Vec()
	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'hit' && event.n !== 'die') return
		Option.map(standingAt(frame, event.source), one => {
			this.spill(event, frame, event.n === 'die' ? 'heavy' : motionOf(one.body.kind, event.move).weight)
		})
	}
	private spill(event: WireEvent, frame: Picture, weight: Weight) {
		this.from.put(event.x, event.y, event.z)
		this.way.put(event.dx, 0, event.dz)
		if (this.way.length() < 0.3 && event.n === 'hit') this.between(event, frame)
		this.way.unit()
		if (this.kit.ground.surface.ray(this.from, this.way, SPLAT.far[weight] + 0.5)) {
			this.way.y = event.n === 'die' ? -0.35 : event.dy - 0.35
			this.kit.ground.lay(this.way, {...SPLAT.stamp[weight], wait: SPLAT.wait.wall})
		} else {
			this.from.add(this.way, SPLAT.far[weight] + SPLAT.stamp[weight].long * 0.6)
			this.kit.ground.drop(this.from, this.way, {...SPLAT.stamp[weight], wait: SPLAT.wait.ground})
		}
	}
	// A blow straight down is thrown away from who struck it.
	private between(event: WireEvent, frame: Picture) {
		Option.map(Option.all({by: standingAt(frame, event.source), on: standingAt(frame, event.target)}), ends =>
			this.way.put(ends.on.at.x - ends.by.at.x, 0, ends.on.at.z - ends.by.at.z)
		)
	}
}
