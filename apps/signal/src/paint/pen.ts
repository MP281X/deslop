// The same indexed strips for the blade, its wake and its contact.
// World space until the shader: every stroke keeps the depth of what it passes behind.
import {Array, Function, Number, Option} from 'effect'

import {dyesOf} from '#figure/dyes.ts'
import type {CameraTuple} from '#render/engine.ts'
import {forRange, larger, smaller} from '#rules/math.ts'
import {Vec, roundPoint} from '#rules/vector.ts'

const VERTICES = 18_432
export const STRIDE = 12
export const MARK = {
	blade: 1,
	brush: 3,
	enemy: 2,
	fire: 9,
	front: 8,
	line: 5,
	piece: 0,
	shade: 4,
	slash: 7,
	splash: 6
} as const

export function ink(mark: number, light: number, dark = light) {
	return mark + light * 16 + dark * 256
}
export function grain(seed: number, i: number) {
	const v = Math.sin(seed * 127.1 + i * 311.7) * 43_758.5453
	return v - Math.floor(v)
}

export class Point extends Vec {
	width = 0
	wear = 0
	setTip(width: number, wear = 0) {
		roundPoint(this)
		this.width = Math.fround(width)
		this.wear = Math.fround(wear)
	}
}
export class Pen {
	readonly vertices = new Float32Array(VERTICES * STRIDE)
	readonly indices = new Uint16Array(VERTICES * 3)
	count = 0
	size = 0
	wear = 0
	readonly eye = new Vec()
	readonly right = new Vec()
	readonly up = new Vec()
	readonly forward = new Vec()
	private readonly trail = Array.makeBy(160, () => new Point())
	private readonly along = new Vec()
	private readonly edge = new Point()
	private readonly side = new Vec()
	private readonly toward = new Vec()
	private length = 0
	private own = 0
	private paint = 0
	private seed = 0
	private lift = 0
	private outline = 0
	private flat = false

	look(cam: CameraTuple) {
		this.count = 0
		this.size = 0
		const [x, y, z, yaw, pitch] = cam
		this.eye.put(x, y, z)
		this.right.put(-Math.cos(yaw), 0, Math.sin(yaw))
		this.forward.put(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
		this.up.cross(this.right, this.forward)
	}
	direction(angle: number, point: Vec) {
		point.scaled(this.right, Math.cos(angle)).add(this.up, Math.sin(angle))
	}
	// All the way from a point, widest at a share of it.
	dart(from: Vec, way: Vec, width: number, tip: number) {
		this.strip(7, (point, t) => {
			point.sum(from, way, t)
			point.setTip(width * (t < tip ? t / tip : (1 - t) / (1 - tip)) ** 0.8 + 0.002)
		})
	}
	angle(way: Vec) {
		return Math.atan2(this.up.dot(way), this.right.dot(way))
	}
	wide(pixels: number, point: Vec) {
		return (pixels * larger(0.15, this.forward.dot(this.toward.difference(point, this.eye)))) / 2553
	}
	// Whose strokes come next, by the colour of his cloak.
	dip(colour: number) {
		this.own = Option.match(dyesOf(colour), {onNone: Function.constant(0), onSome: dyes => dyes.main})
	}
	// Every stroke until the next choice. The outline is only for a piece, and for a splash its width against its length.
	choose(paint: number, seed: number, lift: number, outline = 0) {
		this.paint = paint
		this.seed = seed
		this.lift = lift
		this.outline = outline
		this.wear = 0
		this.flat = false
	}
	fade(wear: number) {
		this.wear = wear
	}
	// On the ground, instead of towards the eye.
	lie() {
		this.flat = true
	}
	room(vertices: number, indices: number) {
		return this.count + vertices < VERTICES && this.size + indices < this.indices.length
	}
	corner(at: Point, u: number, v: number, tone: number) {
		const index = this.count
		const q = index * STRIDE
		this.vertices[q] = at.x
		this.vertices[Number.increment(q)] = at.y
		this.vertices[q + 2] = at.z
		this.vertices[q + 3] = this.lift
		this.vertices[q + 4] = u
		this.vertices[q + 5] = v
		this.vertices[q + 6] = this.wear + at.wear
		this.vertices[q + 7] = tone
		this.vertices[q + 8] = this.paint
		this.vertices[q + 9] = this.seed
		this.vertices[q + 10] = this.outline
		this.vertices[q + 11] = this.own
		this.count = Number.increment(index)
		return index
	}
	triangle(a: number, b: number, c: number) {
		this.indices[this.size] = a
		this.indices[Number.increment(this.size)] = b
		this.indices[this.size + 2] = c
		this.size += 3
	}
	strip(count: number, put: (point: Point, t: number, i: number) => void) {
		if (count < 2 || !this.room(count * 2, count * 6)) return
		const last = Number.decrement(count)
		forRange(0, count, i => put(this.point(i), i / last, i))
		this.length = 0
		forRange(0, count, i => this.pair(i, last))
	}
	// A square of `many` by `many` fields that lies on what is there; `u` and `v` run from -1 to 1.
	sheet(many: number, put: (u: number, v: number) => Vec) {
		const side = Number.increment(many)
		if (!this.room(side * side, many * many * 6)) return
		const first = this.count
		this.edge.wear = 0
		forRange(0, side * side, i => {
			const u = Number.decrement((2 * Math.floor(i / side)) / many)
			const v = Number.decrement((2 * (i % side)) / many)
			this.edge.set(put(u, v))
			this.corner(this.edge, u, v, 0)
		})
		forRange(0, many * many, i => {
			const k = first + Math.floor(i / many) * side + (i % many)
			this.triangle(k, Number.increment(k), k + side)
			this.triangle(Number.increment(k), Number.increment(k + side), k + side)
		})
	}
	private point(i: number) {
		return this.trail[i] ?? new Point()
	}
	private pair(i: number, last: number) {
		const point = this.point(i)
		const before = this.point(larger(0, Number.decrement(i)))
		this.along.difference(this.point(smaller(last, Number.increment(i))), before)
		this.length += Math.hypot(point.x - before.x, point.y - before.y, point.z - before.z)
		if (this.flat) this.toward.put(0, 1, 0)
		else this.toward.difference(this.eye, point)
		this.side.cross(this.along, this.toward)
		const width = Math.hypot(this.side.x, this.side.y, this.side.z)
		this.side.scale(point.width / (width === 0 ? 1 : width))
		const piece = this.paint % 16 === MARK.piece
		this.edge.wear = point.wear
		const k = this.corner(this.edge.difference(point, this.side), this.length, -1, piece ? -0.8 : i / last)
		this.corner(this.edge.sum(point, this.side), this.length, 1, piece ? 1.2 : i / last)
		if (i > 0) this.join(k)
	}
	join(k: number) {
		this.triangle(k - 2, Number.decrement(k), k)
		this.triangle(Number.decrement(k), Number.increment(k), k)
	}
}
