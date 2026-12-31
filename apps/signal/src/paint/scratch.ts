// Project the part of the blade that scraped onto the plane of the wall,
// following its path back until it was clear. Keep the bend at the middle.
import {Option} from 'effect'

import type {Sweep} from './edges.ts'
import type {Ground} from './ground.ts'
import {VALUES} from './values.ts'

import type {WireEvent} from '#rules/frame.ts'
import {clamp, lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const SCRATCH = VALUES.marks.scratch

export class Scratch {
	// Where it throws sparks, and which way.
	readonly spark = new Vec()
	readonly out = new Vec()
	private readonly ground: Ground
	private readonly at = new Vec()
	private readonly normal = new Vec()
	private readonly point = new Vec()
	private readonly first = new Vec()
	private readonly last = new Vec()
	private readonly middle = new Vec()
	private readonly centre = new Vec()
	private readonly way = new Vec()
	private readonly offset = new Vec()
	private length = 0
	private started = false

	constructor(ground: Ground) {
		this.ground = ground
	}

	private follow(normal: Vec, most: number) {
		const d = this.offset.difference(this.point, this.at).dot(normal)
		if (d > 0.16 && this.started) return false
		this.point.add(normal, -d)
		if (this.started) {
			this.length += this.last.distance(this.point)
			if (this.length < most * 0.55) this.middle.set(this.point)
		} else {
			this.first.set(this.point)
			this.middle.set(this.point)
			this.started = true
		}
		this.last.set(this.point)
		return d <= 0.16 && this.length <= most
	}

	private trace(sweep: Sweep, most: number) {
		this.length = 0
		this.started = false
		const s = lerp(sweep.shareAt(this.at), 1, 0.4)
		this.point.between(sweep.base, sweep.tip, s)
		if (this.follow(this.normal, most)) {
			sweep.stroke((base, tip) => {
				this.point.between(base, tip, s)
				return this.follow(this.normal, most)
			})
		}
		this.way.difference(this.first, this.last)
		this.length = this.way.length()
		if (this.length < 0.22) {
			this.way.sum(sweep.speed, this.normal, -sweep.speed.dot(this.normal))
			if (this.way.length() < 0.3) return false
			this.length = 0.3
			this.last.sum(this.first, this.way.unit(), -0.3)
			this.middle.between(this.first, this.last, 0.5)
		} else {
			this.way.unit()
		}
		return true
	}
	mark(event: WireEvent, sweep: Sweep) {
		const isWall = event.n === 'wall'
		this.at.put(event.x, event.y, event.z)
		this.normal.put(event.dx, event.dy, event.dz)
		if (this.normal.length() < 0.5) return false
		this.normal.unit()
		if (
			!this.trace(
				sweep,
				isWall ? clamp(event.power, SCRATCH.wall.from, SCRATCH.wall.to) * SCRATCH.wall.long : SCRATCH.scrape
			)
		) {
			return false
		}
		this.centre.between(this.first, this.last, 0.5)
		this.point.sum(this.centre, this.normal, 0.3)
		if (!this.ground.surface.ray(this.point, this.offset.scaled(this.normal, -1), 0.7)) return false
		this.offset.cross(this.ground.surface.normal, this.way)
		const bend = clamp(this.point.difference(this.middle, this.centre).dot(this.offset), -0.3, 0.3)
		this.spark.sum(this.first, this.normal, 0.02)
		this.out.sum(this.way, this.ground.surface.normal, 0.5)
		return Option.isSome(
			this.ground.lay(this.way, {
				...SCRATCH.stamp,
				bend,
				life: isWall ? SCRATCH.wall.life : SCRATCH.stamp.life,
				long: this.length / 2 + 0.06,
				wide: Math.abs(bend) + SCRATCH.stamp.wide
			})
		)
	}
}
