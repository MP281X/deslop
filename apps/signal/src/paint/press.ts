// Clip each triangle against the six faces of a small box centred on the
// impact, then return it to the street with local coordinates for the ink.
import {Array, Number} from 'effect'

import type {Stamp} from './ground.ts'
import type {Surface} from './surface.ts'

import type {Face} from '#render/faces.ts'
import {forRange} from '#rules/math.ts'
import {Vec, roundPoint} from '#rules/vector.ts'

const AXES = [(p: Vec) => p.x, (p: Vec) => p.y, (p: Vec) => p.z]
export const EACH = 720

class Polygon {
	private readonly points = Array.makeBy(12, () => new Vec())
	count = 0
	point(i: number) {
		return this.points[i] ?? new Vec()
	}
	more() {
		const point = this.point(this.count)
		this.count = Number.increment(this.count)
		return point
	}
	cut(into: Polygon, axis: (p: Vec) => number, size: number, sign: number) {
		into.clear()
		forRange(0, this.count, i => {
			const a = this.point(i)
			const b = this.point(Number.increment(i) % this.count)
			const da = size - axis(a) * sign
			const db = size - axis(b) * sign
			if (da >= 0) into.more().set(a)
			if (da < 0 !== db < 0) roundPoint(into.more().between(a, b, da / (da - db)))
		})
	}
	clear() {
		this.count = 0
	}
}

export class Press {
	private readonly along = new Vec()
	private readonly across = new Vec()
	private readonly normal = new Vec()
	private readonly origin = new Vec()
	private readonly size = new Vec()
	private readonly point = new Vec()
	private readonly front = new Polygon()
	private readonly back = new Polygon()
	private base = 0
	private count = 0
	readonly vertices: Float32Array<ArrayBuffer>
	constructor(slots: number) {
		this.vertices = new Float32Array(slots * EACH * 5)
	}
	clip(slot: number, surface: Surface, way: Vec, stamp: Stamp) {
		this.origin.set(surface.point)
		this.normal.set(surface.normal)
		this.along.sum(way, this.normal, -way.dot(this.normal))
		if (this.along.length() < 0.05) {
			this.along.put(this.normal.y, this.normal.z, this.normal.x)
			this.along.add(this.normal, -this.along.dot(this.normal))
		}
		this.along.unit()
		this.across.cross(this.normal, this.along)
		this.size.put(stamp.long, stamp.wide, stamp.deep)
		this.count = 0
		this.base = slot * EACH
		surface.around(stamp.long + stamp.wide + stamp.deep, face => this.add(face))
		return this.count
	}
	private local(world: Vec) {
		this.point.difference(world, this.origin)
		roundPoint(
			this.front.more().put(this.point.dot(this.along), this.point.dot(this.across), this.point.dot(this.normal))
		)
	}
	private add(face: Face) {
		if (face.normal.dot(this.normal) < 0.45) return
		this.front.clear()
		this.local(face.a)
		this.local(face.b)
		this.local(face.c)
		for (const axis of AXES) {
			this.front.cut(this.back, axis, axis(this.size), 1)
			if (this.back.count < 3) return
			this.back.cut(this.front, axis, axis(this.size), -1)
			if (this.front.count < 3) return
		}
		if (this.count + (this.front.count - 2) * 3 > EACH) return
		forRange(1, Number.decrement(this.front.count), i => {
			this.put(this.front.point(0))
			this.put(this.front.point(i))
			this.put(this.front.point(Number.increment(i)))
		})
	}
	private put(p: Vec) {
		const start = (this.base + this.count) * 5
		this.point.sum(this.origin, this.along, p.x).add(this.across, p.y).add(this.normal, p.z)
		this.vertices[start] = this.point.x
		this.vertices[Number.increment(start)] = this.point.y
		this.vertices[start + 2] = this.point.z
		this.vertices[start + 3] = p.x / this.size.x
		this.vertices[start + 4] = p.y / this.size.y
		this.count = Number.increment(this.count)
	}
}
