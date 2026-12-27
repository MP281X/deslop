// A knight's body from one step of the rules to the next, without anything drawn: moves, bones, cloak and contact.
import {Array, Number, Option} from 'effect'

import type {Cloak} from './cloak.ts'
import {Contact} from './contact.ts'
import {Figure} from './figure.ts'
import {Mover} from './mover.ts'
import type {Seen} from './mover.ts'
import type {Footfall, Pose} from './pose.ts'
import type {Motion} from './row.ts'

import type {Body} from '#rules/body.ts'
import type {Place} from '#rules/place.ts'
import type {Sight} from '#stage/sight.ts'

export class Actor {
	private readonly cloak: Cloak
	private contact = Option.none<Contact>()
	private readonly figure = new Figure()
	private readonly mover: Mover
	private readonly place: Place

	constructor(motion: Motion, place: Place, cloak: Cloak) {
		this.cloak = cloak
		this.mover = new Mover(motion)
		this.place = place
	}

	private groundUnder(body: Body, x: number, z: number) {
		const floor = this.place.ground.under(x, body.y + 0.332, z, 0.096)
		return Option.isSome(floor.kind) ? floor.level + 0.026 : body.y - 20
	}

	// `sight` is missing while nothing is there yet to run into.
	step(dt: number, seen: Seen, sight: Option.Option<Sight>) {
		const body = seen.body
		const row = this.mover.step(seen, dt)
		if (this.mover.isFirst) this.figure.reset()
		const ground = (x: number, z: number) => Number.max(this.groundUnder(body, x, z), body.y - 0.6)
		const drawn = this.figure.step({
			base: [body.x, body.y, body.z],
			contact: this.mover.contact,
			dt,
			ground,
			isFighting: body.isFighting,
			mode: this.mover.mode,
			row,
			since: this.mover.since,
			target: this.mover.target,
			time: this.mover.time,
			velocity: [body.dx, body.dy, body.dz],
			yaw: this.mover.yaw
		})
		this.mover.finish(drawn.pose.tip, body.y)
		for (const gust of this.mover.gusts) this.cloak.gust(gust.from, gust.power)
		this.cloak.step({dt, ground, isFirst: this.mover.isFirst, pose: drawn.pose})
		return {
			footfalls: [
				...this.mover.news,
				...Array.map(drawn.treads, at => ({at, kind: 'step', power: 1}) as const)
			] satisfies readonly Footfall[],
			pose: Option.match(sight, {onNone: () => drawn.pose, onSome: one => this.fit(drawn.pose, body, dt, one)})
		}
	}

	private fit(pose: Pose, body: Body, dt: number, sight: Sight) {
		const contact = Option.getOrElse(this.contact, () => new Contact(this.place, sight))
		this.contact = Option.some(contact)
		const fitted = contact.fit(pose, {body, dt, ground: (x, z) => this.groundUnder(body, x, z)})
		if (body.act.kind !== 'lost') this.cloak.trail(sight)
		return fitted
	}
}
