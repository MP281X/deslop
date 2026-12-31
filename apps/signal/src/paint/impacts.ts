// Short drawings where a blow lands. A wall keeps a scratch too. An edge that met something paints no further.
import {Array, Function, Number, Option, Predicate} from 'effect'

import {Blow, BlowPen} from './blow.ts'
import type {Edges, Sweep} from './edges.ts'
import {Recent, standingAt, weightOf} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import type {Pen} from './pen.ts'
import {Scratch} from './scratch.ts'
import {VALUES, beat} from './values.ts'

import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/kinds.ts'
import {clamp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const STOPS = ['block', 'hit', 'parry', 'wall']

export class Impacts implements FightEffect {
	private readonly blows = new Recent(28, () => new Blow())
	private readonly drawings: BlowPen
	private readonly edges: Edges
	private readonly pen: Pen
	private readonly scratch: Scratch
	private readonly spot = new Vec()
	constructor(kit: Kit) {
		this.drawings = new BlowPen(kit.pen)
		this.edges = kit.edges
		this.pen = kit.pen
		this.scratch = new Scratch(kit.ground)
	}

	hear(event: WireEvent, frame: Picture) {
		// A body thrown against a wall is no blow.
		if (NAMES[event.move] === 'body') return
		Option.map(standingAt(frame, event.source), one => {
			const sweep = this.edges.of(one.body)
			if (this.shows(event, sweep)) this.fire(event, frame, sweep).colour = one.colour
			if (Array.contains(STOPS, event.n)) sweep.quiet()
		})
	}
	private shows(event: WireEvent, sweep: Sweep) {
		if (event.n !== 'wall' && event.n !== 'scrape') return Predicate.isNotUndefined(VALUES.impact.life[event.n])
		return this.scratch.mark(event, sweep) && !event.soft && event.n === 'wall'
	}
	private fire(event: WireEvent, frame: Picture, sweep: Sweep) {
		const blow = this.blows.next()
		blow.begin(event, (this.blows.count * 0.618) % 1, frame.wall)
		if (event.n === 'wall') {
			blow.at.set(this.scratch.spark)
			blow.way.set(this.scratch.out)
		} else if (event.n === 'hit') {
			blow.weight = weightOf(NAMES[event.move] ?? '', event.source)
			blow.track.capture(sweep, blow.at, blow.way, VALUES.impact.hit.long[blow.weight])
		} else if (event.n === 'parry') {
			blow.his = this.angle(sweep)
			blow.mine = Option.match(standingAt(frame, event.target), {
				onNone: Function.constant(0),
				onSome: one => this.angle(this.edges.of(one.body))
			})
			if (Math.abs(Math.sin(blow.mine - blow.his)) < 0.5) blow.his = blow.mine + VALUES.impact.parry.turn
		}
		return blow
	}
	private angle(sweep: Sweep) {
		return this.pen.angle(this.spot.difference(sweep.tip, sweep.base))
	}

	draw(frame: Picture) {
		for (const blow of this.blows.all) {
			const life = VALUES.impact.life[blow.n] ?? 0
			const age = frame.wall - blow.start
			if (age < life) {
				blow.drawings = Number.round(life * VALUES.beat, 0)
				blow.k = smaller(beat(age), Number.decrement(blow.drawings))
				blow.angle = this.pen.angle(blow.way)
				blow.scale = clamp(this.pen.forward.dot(this.spot.difference(blow.at, this.pen.eye)) / 4.4, 1, 2.2) ** 0.75
				this.pen.dip(blow.colour)
				this.drawings.draw(blow, frame)
			}
		}
	}
}
