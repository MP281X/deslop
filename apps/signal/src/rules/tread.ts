// The Doorman's feet end half a metre beyond his thin shins. Who lies there is moved off them, and where a wall holds him
// the great body gives way at the waist.

import {exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {larger, smaller} from './math.ts'
import type {Leg} from './skeleton.ts'
import {Nearest, Vec} from './vector.ts'

// Metres between the middles of the two.
const APART = 1.16

export class Tread {
	private deep = 0
	private foot = false
	private x = 0
	private z = 0
	private readonly a = new Vec()
	private readonly b = new Vec()
	private readonly near = new Nearest()
	private readonly sole = new Vec()

	private presses(deep: number, x: number, z: number) {
		if (deep <= this.deep) return
		const far = exactHypot(x, z)
		if (far > 0.015) {
			this.x = x / far
			this.z = z / far
		}
		this.deep = deep
		this.foot = true
	}

	private press(hero: Fighter, leg: Leg) {
		const hip: Vec = hero.rig.pelvis.at
		const ankle: Vec = leg.foot.at
		leg.toe.point(this.sole, 0, 0.1, 0.15)
		this.presses(0.495 - hip.distance(ankle), hip.x - ankle.x, hip.z - ankle.z)
		for (const part of hero.rig.core) {
			for (const bone of [
				{from: leg.shin.at, thick: 0.24, to: ankle},
				{from: ankle, thick: 0.2, to: this.sole}
			]) {
				const far = this.near.between(part.a, part.b, bone.from, bone.to)
				this.a.between(part.a, part.b, this.near.along)
				this.b.between(bone.from, bone.to, this.near.other)
				this.presses(part.radius + bone.thick - far, this.a.x - this.b.x, this.a.z - this.b.z)
			}
		}
	}

	private starts(x: number, z: number, deep: number) {
		this.x = x
		this.z = z
		this.deep = deep
		this.foot = false
	}

	clear(hero: Fighter, giant: Fighter, nth: number) {
		if (Math.abs(hero.place.y + hero.alt - giant.place.y - giant.alt) > 1.65) return false
		const x = hero.place.x - giant.place.x
		const z = hero.place.z - giant.place.z
		const far = exactHypot(x, z)
		this.starts(x / larger(far, 1e-6), z / larger(far, 1e-6), APART - far)
		hero.rig.solid()
		for (const leg of giant.rig.legs) this.press(hero, leg)
		if (this.deep <= 0.001) return false
		const share = this.share(hero, giant)
		if (share === 0 && this.foot && nth > 2) return false
		if (this.foot && nth >= 2) this.outwards(x, z, far)
		const by = smaller(this.deep, 0.07)
		const rest = by * (1 - share)
		hero.shove(this.x * by * share, this.z * by * share, 1)
		giant.shove(-this.x * rest, -this.z * rest, 1)
		return true
	}

	// Pressed inwards or along, he would never come out.
	private outwards(x: number, z: number, far: number) {
		if (far <= 0.01 || this.x * x + this.z * z >= 0.35 * far) return
		this.x = x / far
		this.z = z / far
	}

	private share(hero: Fighter, giant: Fighter) {
		if (hero.pinned && !giant.pinned) return 0
		return this.foot || giant.pinned ? 1 : 0.7
	}
}
