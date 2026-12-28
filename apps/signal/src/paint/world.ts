// One tear for this player. An unrelated landing in the shared fight
// cannot close it, nor can a departing fighter leave the world in ink.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Pen} from './pen.ts'

import type {Standing} from '#hands/marks.ts'
import type {RenderStateOptions} from '#render/engine.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/many.ts'
import {ease, larger} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

const OPEN = [0.1, 0.34, 0.74]

export class World {
	private start = 0
	private end = 0
	private source = -1
	private target = -1
	private red = 0
	private cut: Required<RenderStateOptions>['cut'] = Option.none()
	private readonly wound = new Vec()

	get active() {
		return this.target >= 0
	}
	redFor(slot: number) {
		return this.active && this.red === 2 && this.source === slot
	}
	hear(event: WireEvent, slot: number, wall: number, pen: Pen) {
		if (event.n === 'critend' && event.source === this.source && event.target === this.target && wall < this.end) {
			this.end = larger(wall, this.start + 0.3)
			return
		}
		if (event.n !== 'crit' || wall < this.end) return
		const mine = event.source === slot
		if (
			!mine &&
			!(
				event.target === slot &&
				event.source >= FRIENDS &&
				ENEMY_KINDS[0].motions[NAMES[event.move] ?? '']?.warn === 'red'
			)
		) {
			return
		}
		this.start = wall
		this.end = wall + 1.2
		this.source = event.source
		this.target = event.target
		this.red = mine ? 1 : 2
		this.wound.put(event.x, event.y, event.z)
		this.cut = Option.some({a: pen.angle(event.dx, event.dy, event.dz), x: event.x, y: event.y, z: event.z})
	}

	state(wall: number, slot: number, standing: readonly Standing[]) {
		if (this.target < 0) return {}
		const open = OPEN[Math.floor((wall - this.start) * 24 + 0.001)]
		if (Predicate.isNotUndefined(open)) {
			const cut = this.cut
			this.cut = Option.none()
			return {cut, flip: true, red: this.red, style: 1 - open}
		}
		if (wall < this.end) return {flip: true, red: this.red, style: 0}
		const u = (wall - this.end) / 0.7
		if (u >= 1) {
			this.target = -1
			return {}
		}
		pipe(
			standing,
			Array.findFirst(one => one.nth === (this.target === slot ? 0 : Number.increment(this.target))),
			Option.map(one => {
				this.wound.difference(one.body.rig.pelvis.at, one.body.place)
				this.wound.x += one.at.x
				this.wound.y += one.at.y
				this.wound.z += one.at.z
			})
		)
		const s = 0.91 * (1 - ease(u))
		return {
			ebb: {radius: (4 * s) / (1 - s) + 0.02, x: this.wound.x, y: this.wound.y, z: this.wound.z},
			flip: true,
			red: this.red,
			style: 1
		}
	}
}
