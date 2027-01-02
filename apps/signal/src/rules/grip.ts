import {Array, Option} from 'effect'

import type {Citadel, Joint} from './citadel.ts'
import type {Vec3} from './math.ts'
import {SIDES} from './solid.ts'
import {Vec} from './vector.ts'
import {FLAGS} from './wire.ts'

// The point the sign, the cast and the taut line all follow, and the place beyond the lip to jump to.
export class Grip {
	readonly at = new Vec()
	readonly landing = new Vec()
	readonly out = Option.none<Vec>()
	readonly bare = false
	readonly lip: boolean
	readonly code: number
	private readonly joint: Joint
	private readonly point: Vec3
	private readonly to: Vec3
	constructor(index: number, joint: Joint, point: Vec3, to: Vec3 = point) {
		this.code = FLAGS + index
		this.joint = joint
		this.point = point
		this.to = to
		this.lip = this.to !== point
	}
	step() {
		this.joint.point(this.at, ...this.point)
		this.joint.point(this.landing, ...this.to)
	}
}

export function gripsOf(fort: Citadel) {
	const grips = Array.empty<Grip>()
	function add(joint: Joint, point: Vec3, to: Vec3 = point) {
		grips[grips.length] = new Grip(grips.length, joint, point, to)
	}
	for (const leg of fort.legs) {
		Array.forEach([7.5, 15, 22.5], h => {
			for (const edge of [
				[1, 0],
				[0, 1],
				[-1, 0],
				[0, -1]
			] as const) {
				const [x, z] = edge
				add(leg.mast, [x * 3.35, h, z * 3.35], [x * 2.24, h + 0.2, z * 2.24])
			}
		})
		add(leg.foot, [0, 2.7, 5.16], [0, 2.85, 3.98])
	}
	for (const s of SIDES) {
		for (const z of [-19, -11, -7, -1, 5, 10, 17]) {
			add(fort.deck, [s * 7.2, 1.52, z], [s * 4.85, 0, z])
		}
		add(fort.deck, [s * 6.86, -2.62, 0])
		add(fort.tower, [s * 6, 18.3, 0], [s * 5, 18.5, 0])
		add(fort.tower, [s * 4.25, 27, 0], [s * 3, 27, 0])
		const h = s > 0 ? 14.8 : 10.4
		add(fort.deck, [s * 4.3, h, 10.8], [s * 4.3, h, 13])
	}
	add(fort.deck, [0, 1.5, 20.65], [0, 0, 18.5])
	add(fort.deck, [0, -2.95, 0])
	add(fort.deck, [0, 9.25, 2.9], [0, 9.26, 3.4])
	add(fort.tower, [0, 18.3, 6.1], [0, 18.5, 5])
	return grips
}
