// The picture somebody running or fighting would like, before walls, floors and people have their say.
import {Array, Number, pipe} from 'effect'

import type {Lens} from './camera-lens.ts'

import type {Body, FoeView} from '#rules/body.ts'
import type {Bystander, Slab} from '#rules/ground.ts'
import {clamp, soft, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'

export type View = {
	readonly body: Body
	readonly bystanders: readonly Bystander[]
	// How far the picture has turned to the fight, from 0 to 1.
	readonly focus: number
	readonly foe: FoeView
	// Has walked away from this enemy.
	readonly isWithdrawn: boolean
}

// What the camera carries from one step to the next about whoever it follows.
export type Stance = {
	// So far along the line.
	readonly along: number
	// A thumb turns the view, or did just now.
	readonly isManual: boolean
	// How fast the runner is, from 0 to 1.
	readonly lean: number
	// What is left of the last blow, in the axes of the site.
	readonly push: {readonly x: number; readonly y: number; readonly z: number}
	readonly raise: number
	readonly shoulder: number
}

// Whoever stood there when the enemy fell is done with it.
export function isDone(view: View) {
	return view.foe.fallen > 0 && !view.body.isFighting
}

// One picture in the making: a point on the chest and the way from there to the lens.
export class Shot {
	private readonly back: number
	// The floor under whoever it follows.
	base = 0
	readonly boom: number
	// How far a stack of crates and passers-by lift the lens.
	crowdLift = 0
	drift = 0
	dx: number
	dy: number
	dz: number
	elevation = 0
	// What the tilt adds to level sight.
	readonly extra: number
	// How narrow the screen is, from 0 to 1.
	readonly fold: number
	readonly opening: number
	readonly view: View
	readonly x: number
	readonly y: number
	yaw: number
	readonly z: number

	constructor(view: View, stance: Stance, place: Place, lens: Lens) {
		const body: Body = view.body
		const ways: Place['lens'] = place.lens
		const along: number = stance.along
		const lean: number = stance.lean
		const fold = soft(1.33 - lens.aspect, 0, 0.78)
		const narrow = soft(along, ways.gate - 4, ways.gate + 1.34) * (1 - soft(along, ways.gate + 9, ways.gate + 14))
		const approach =
			!isDone(view) && !view.isWithdrawn && !stance.isManual ? soft(along, ways.seeksFrom, ways.seeksTo) : 0
		const leadIn = approach * fold
		// It opens around the runner, not away from them. Steering stays as it was until the fight catches up with the lens.
		const facing = Math.atan2(body.x - view.foe.at[0], body.z - view.foe.at[2])
		const guide = leadIn * (1 - soft(view.focus, 0.255, 0.966))
		this.boom = body.aim + guide * clamp(wrap(facing - body.aim) + 0.417, -0.989, 0)
		this.extra = body.tilt + 0.098
		this.fold = fold
		this.opening = ways.pull > 0 ? fold * (1 - soft(along, 3, 11)) * (1 - view.focus) : 0
		this.view = view
		this.x = body.x
		this.y = body.y + 1.22
		this.z = body.z
		const sin = Math.sin(this.boom)
		const cos = Math.cos(this.boom)
		this.back =
			(this.opening * ways.pull +
				5.24 -
				0.92 * fold +
				lean * (0.1 - 0.139 * fold) -
				narrow * 0.12 +
				fold * lean * 0.211 * (1 - leadIn) -
				0.103 * leadIn -
				0.365 * (1 - fold) * approach) *
			Math.cos(this.extra)
		// oxlint-disable-next-line oxc/approx-constant -- Metres, not a logarithm.
		const aside = stance.shoulder * (0.765 - (0.434 + 0.143 * lean) * fold)
		this.dx = this.back * sin + aside * cos
		this.dy = stance.raise + 2.32 - 0.492 * fold - this.back * Math.tan(this.extra) - 0.18 * narrow - body.y - 1.22
		this.dz = this.back * cos - aside * sin
		this.yaw =
			this.boom -
			0.24 * this.opening +
			0.12 * (1 - soft(along, 4.1, 10)) * soft(1 - lens.aspect, 0, 0.423) * (1 - soft(Math.abs(body.aim), 0.028, 0.432))
		if (view.focus > 0.001) this.frameBoth(stance.push, lens)
	}

	// Far enough back for both fighters, whichever way the line between them runs, and nudged by the last blow.
	private frameBoth(push: Stance['push'], lens: Lens) {
		const sin = Math.sin(this.boom)
		const cos = Math.cos(this.boom)
		const focus: number = this.view.focus
		const x = this.view.foe.at[0] - this.x
		const z = this.view.foe.at[2] - this.z
		const side = lens.up * lens.aspect
		const across = Math.abs(x * cos - z * sin) * 0.5
		const depth = Math.abs(x * sin + z * cos) * 0.5
		const long = soft(Math.hypot(x, z), 3.55, 7.11)
		const boss = this.view.foe.kind === 'doorman'
		const far =
			(boss ? 1.26 + 0.69 * soft(lens.aspect, 1, 1.6) : 0) +
			Number.max(
				5.44 +
					long * 1.24 +
					(this.view.foe.attack === 'redLunge' && this.view.foe.action === 'warn' ? 1.04 : 0) -
					(this.view.foe.second > 0 || this.view.foe.stop > 0.17 ? 0.92 : 0),
				depth + Number.max((across + 0.63) / (side * 0.93), 1.75 / lens.up)
			)
		const lead = 0.489 + 0.011 * soft(1 - lens.aspect, 0, 0.32)
		this.dx += (sin * far + x * lead - this.dx) * focus
		this.dz += (cos * far + z * lead - this.dz) * focus
		this.dy += ((boss ? 1.85 : 2.1) + far * (0.109 + 0.071 * long) - 0.41 - this.dy) * focus
		this.dx += push.x * 0.292 + push.z * 0.34
		this.dz += -push.x * 0.344 + push.z * 0.31
		this.dy += push.y * 0.64
	}

	// Back onto the middle of a gate before the near plane meets its jamb, turned the other way to keep the runner in place.
	passGate(place: Place, along: number) {
		const lens: Place['lens'] = place.lens
		const cos = Math.cos(lens.angle)
		const sin = Math.sin(lens.angle)
		const across = (this.x + this.dx - lens.mouth[0]) * cos - (this.z + this.dz - lens.mouth[2]) * sin
		const inside =
			soft(along, Number.decrement(lens.gate), lens.gate + 4) *
			(1 - soft(along, lens.gate + 10, lens.gate + 15)) *
			(1 - soft(Math.abs(wrap(lens.angle - this.view.body.aim)), 0.55, 1.1))
		const shift = (across - 0.132) * inside
		this.dx -= cos * shift
		this.dz += sin * shift
		this.yaw -= Math.atan2(shift, this.back) * 0.9
	}

	// Over stacked freight in time, rather than closer once the first corner is in the way.
	clearCrates(crates: readonly Slab[]) {
		if (this.view.focus <= 0.001) return
		const long = Number.max(Math.hypot(this.dx, this.dz), 0.001)
		const up = pipe(
			crates,
			Array.reduce(0, (most, crate) => {
				const x = crate.x - this.x
				const z = crate.z - this.z
				const reach = (x * this.dx + z * this.dz) / long
				const ray = clamp(reach / long, 0.17, 1)
				const beside = Math.hypot(x - ray * this.dx, z - ray * this.dz)
				if (reach <= -0.72 || reach > long + 2.6 || beside > 2.66) return most
				const fade = (1 - soft(beside, 1.103, 2.52)) * soft(reach, -0.72, 0.59)
				const needed = (crate.y + 0.32 - this.y + 0.34) / ray - (this.dy + 0.34)
				const close = 1 - soft(Math.hypot(x - this.dx, z - this.dz), 1.3, 2.8)
				return pipe(
					most,
					Number.max(Number.min(1.42, needed) * fade),
					Number.max((crate.y + 0.66 - this.y - this.dy) * close)
				)
			}),
			Number.max(soft(this.view.foe.fallen, 0, 0.62) * 1.13),
			Number.multiply(this.view.focus)
		)
		this.dy += up
		this.elevation = Math.atan2(up, Math.hypot(this.dx, this.dz))
	}

	// The height the lens must keep, whatever is asked of it: the deck under it may lie a whole stair above the boots.
	lowest(place: Place, along: number) {
		const body: Body = this.view.body
		const floor = body.air > 0 ? Number.min(body.y, body.floor) : body.y
		this.base = floor === -Infinity ? place.line.place(along)[1] : floor
		const level = place.ground.under(this.x + this.dx, this.base + 0.92, this.z + this.dz).level
		return Number.max(this.base + 0.43, level + 0.32)
	}

	// From the chest to the lens.
	get way() {
		return [this.dx, this.dy, this.dz] satisfies Vec3
	}

	// A point so far from the chest.
	around(x: number, y: number, z: number) {
		return [this.x + x, this.y + y, this.z + z] satisfies Vec3
	}

	aimAlong(way: Vec3) {
		this.dx = way[0]
		this.dy = way[1]
		this.dz = way[2]
	}

	rise(by: number) {
		this.dy += by
	}

	turnBy(drift: number) {
		this.drift = drift
		this.yaw += drift
	}

	// Somebody who walks towards the lens passes below it.
	clearCrowd() {
		const square = Number.max(this.dx * this.dx + this.dz * this.dz, 1e-9)
		this.crowdLift = Array.reduce(this.view.bystanders, 0, (lift, one) => {
			const x = one.x - this.x
			const z = one.z - this.z
			const share = (x * this.dx + z * this.dz) / square
			const beside = Math.hypot(x - this.dx * share, z - this.dz * share)
			if (!Number.between(share, {maximum: 1.41, minimum: 0.031}) || beside > one.r + 0.84) return lift
			const weight =
				(1 - soft(beside, one.r + 0.146, one.r + 0.81)) * soft(share, 0.03, 0.184) * (1 - soft(share, 1.047, 1.38))
			return Number.max(
				lift,
				Number.min(2.01, (one.y + one.tall + 0.277 - this.y) / Number.max(0.29, share) - this.dy) * weight
			)
		})
		this.dy += this.crowdLift
		// Over the lip with whoever falls, then down past it.
		if (this.view.body.beyond > 0) this.dy += soft(this.view.body.beyond, 0, 0.26) * 1.62
	}
}
