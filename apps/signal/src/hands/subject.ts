// Reconciliation moves the drawn bones relative to the predicted fighter.
// Track exactly the pose sent to the renderer, without moving the simulation.
import {Array, Option, Predicate, Tuple} from 'effect'

import type {Spot} from './lens.ts'

import type {Fighter} from '#rules/fighter.ts'
import type {Arm, Leg} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'

export type Standing = {
	// Where he is shown, which is not always where his body is.
	readonly at: Spot
	readonly body: Fighter
	// His cloak, -1 for an enemy.
	readonly colour: number
	// Whether a friend is down and needs help.
	readonly down: boolean
	// Only the confirmed body can sink into the street.
	readonly ink: number
	// What is left of his life, 0 to 1.
	readonly left: number
	// Friend's name (empty for self and enemies).
	readonly name: string
	// 0 is who plays here, else one more than his slot.
	readonly nth: number
}
// The pose already includes the slope offset. Shift only by the difference
// between the displayed and simulated points on that same slope.
export function shiftOf(one: Standing, out = new Vec()) {
	return out.put(
		one.at.x - one.body.place.x,
		one.at.y - (one.body.place.y + one.body.alt + one.body.ground.ride),
		one.at.z - one.body.place.z
	)
}
class Joint {
	readonly at = new Vec()
	move(source: {readonly at: Vec}, by: Vec) {
		this.at.set(source.at).add(by)
	}
}
class Sleeve {
	readonly upper = new Joint()
	readonly fore = new Joint()
	readonly hand = new Joint()
	move(arm: Arm, by: Vec) {
		this.upper.move(arm.upper, by)
		this.fore.move(arm.fore, by)
		this.hand.move(arm.hand, by)
	}
}
class Boot {
	readonly foot = new Joint()
	readonly shin = new Joint()
	move(leg: Leg, by: Vec) {
		this.foot.move(leg.foot, by)
		this.shin.move(leg.shin, by)
	}
}

export class SubjectPose {
	private readonly place = new Vec()
	private readonly offset = new Vec()
	private readonly rig = {
		arms: Tuple.make(new Sleeve(), new Sleeve()),
		chest: new Joint(),
		head: new Joint(),
		legs: Tuple.make(new Boot(), new Boot()),
		pelvis: new Joint()
	}
	read(body: Fighter, standing: readonly Standing[]) {
		const actor = Option.getOrUndefined(Array.findFirst(standing, one => one.body === body))
		const offset = this.offset
		if (Predicate.isUndefined(actor)) offset.put(0, 0, 0)
		else shiftOf(actor, offset)
		this.place.set(body.place).add(offset)

		this.rig.chest.move(body.rig.chest, offset)
		this.rig.head.move(body.rig.head, offset)
		this.rig.pelvis.move(body.rig.pelvis, offset)
		this.rig.arms[0].move(body.rig.arms[0], offset)
		this.rig.arms[1].move(body.rig.arms[1], offset)
		this.rig.legs[0].move(body.rig.legs[0], offset)
		this.rig.legs[1].move(body.rig.legs[1], offset)
		return {
			act: body.act,
			alt: body.alt,
			ground: body.ground,
			land: body.land,
			place: this.place,
			rig: this.rig,
			velocity: body.velocity,
			vy: body.vy
		}
	}
}
export type Framed = ReturnType<SubjectPose['read']>
