// A moving piece has a three-row affine transform in the layer's local
// coordinates. The collision deck and the painted hull share their clock.
import {Array, Number, Option, Predicate} from 'effect'

import {street} from './street.ts'

import type {BlockLayer, MotionRow} from '#render/pack.ts'
import {hoist, keel, piston, stride} from '#rules/crossing.ts'
import {atNum, clamp, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

class Link {
	private readonly p: Float32Array
	private readonly x: number
	private readonly y: number
	private readonly z: number
	private readonly yaw: number
	private readonly rod: MotionRow
	constructor(poses: Float32Array, rod: MotionRow) {
		this.rod = rod
		const i = atNum(rod.row, 0) * 12
		this.p = poses.subarray(i, i + 12)
		this.x = atNum(rod.row, 1)
		this.y = atNum(rod.row, 2)
		this.z = atNum(rod.row, 3)
		this.yaw = atNum(rod.row, 4)
	}

	private pivot(index: number) {
		return (
			atNum(this.p, index) * this.x +
			atNum(this.p, Number.increment(index)) * this.y +
			atNum(this.p, index + 2) * this.z
		)
	}
	private rotate(x: number, z: number, axis: Vec3, angle: number) {
		const [u, v, w] = axis
		const c = Math.cos(angle)
		const s = Math.sin(angle)
		const h = 1 - c
		this.p[0] = c + u * u * h
		this.p[1] = u * v * h - w * s
		this.p[2] = u * w * h + v * s
		this.p[4] = u * v * h + w * s
		this.p[5] = c + v * v * h
		this.p[6] = v * w * h - u * s
		this.p[8] = u * w * h - v * s
		this.p[9] = v * w * h + u * s
		this.p[10] = c + w * w * h
		this.p[3] = x + this.x - this.pivot(0)
		this.p[7] = this.y - this.pivot(4)
		this.p[11] = z + this.z - this.pivot(8)
	}

	private gust(t: number) {
		const f = ((((t % 7) + 7) % 7) - 2 - atNum(this.rod.row, 9)) / 0.86
		const k = Number.between(f, {maximum: 1, minimum: 0}) ? Math.sin(Math.PI * f) : 0.00001
		this.p[0] = k
		this.p[5] = k
		this.p[10] = k
		this.p[3] = this.x * (1 - k) + Math.sin(this.yaw) * clamp(f) * 9.4
		this.p[7] = this.y * (1 - k) - smaller(2, clamp(f) * 3.78)
		this.p[11] = this.z * (1 - k) + Math.cos(this.yaw) * clamp(f) * 9.4
	}

	private swing(t: number, ink: number) {
		const heading = atNum(this.rod.row, 11)
		const d = heading === 0 ? 0 : keel(t)
		const c = Math.cos(this.yaw)
		const s = Math.sin(this.yaw)
		this.rotate(
			d * Math.cos(heading),
			-d * Math.sin(heading),
			atNum(this.rod.row, 12) > 0 ? [c, 0, -s] : [s, 0, c],
			atNum(this.rod.row, 7) * Math.sin((t - ink * 0.71) * atNum(this.rod.row, 8))
		)
	}

	private crank(t: number, k: number) {
		const foot = stride(t, {other: atNum(this.rod.row, 6) > 0})
		const sx = (k - foot.along) / 2.29
		const sy = -foot.up / 2.29
		this.p[1] = Math.cos(this.yaw) * sx
		this.p[5] = 1 + sy
		this.p[9] = -Math.sin(this.yaw) * sx
		this.p[3] = Math.cos(this.yaw) * (foot.along - this.y * sx)
		this.p[7] = foot.up - this.y * sy
		this.p[11] = -Math.sin(this.yaw) * (foot.along - this.y * sx)
	}
	step(t: number, ink: number) {
		const k = atNum(this.rod.row, 5) > 0 ? keel(t) : 0
		const c = Math.cos(this.yaw)
		const s = Math.sin(this.yaw)
		const part = this.rod.name
		if (part === 'swing') {
			this.swing(t, ink)
			return
		}
		if (part === 'cloth') {
			this.rotate(c * k, -s * k, [0, 1, 0], 0.074 * Math.sin(t * 1.94) + 0.052 * Math.sin(t * 3.1))
			return
		}
		if (part === 'pitman') {
			this.crank(t, k)
			return
		}
		if (part === 'gust') {
			this.gust(t)
			return
		}
		const foot = part === 'foot' ? stride(t, {other: atNum(this.rod.row, 6) > 0}) : {along: k, up: 0}
		const across = part === 'piston' ? piston(t) : 0
		this.p[3] = c * foot.along + s * across
		this.p[7] = part === 'hoist' ? hoist(t) : foot.up
		this.p[11] = -s * foot.along + c * across
		if (part === 'rope') {
			const scale = 1 - hoist(t) / (this.y - atNum(this.rod.row, 10))
			this.p[5] = scale
			this.p[7] = this.y * (1 - scale)
		} else if (part === 'plume') {
			const lean = 0.049 * Math.sin(t * 0.97) + 0.021 * Math.sin(t * 2.7)
			this.p[1] = lean * s
			this.p[9] = lean * c
			this.p[3] -= this.y * atNum(this.p, 1)
			this.p[11] -= this.y * atNum(this.p, 9)
		}
	}
}

function drive(poses: Float32Array, actors: readonly MotionRow[]) {
	if (actors[0]?.street === true) {
		const tick = street(poses, actors)
		return (t: number, _ink: number, eye: Vec3, hero: Vec3) => {
			tick(t, eye, hero)
		}
	}
	const links = Array.map(actors, rod => new Link(poses, rod))
	return (t: number, ink: number) => {
		for (const link of links) link.step(t, ink)
	}
}
const drivers = new WeakMap<BlockLayer, (t: number, ink: number, eye: Vec3, hero: Vec3) => void>()
export function animate(body: BlockLayer, seconds: number, ink: number, eye: Vec3, hero: Vec3) {
	const tick = drivers.get(body)
	if (Predicate.isNotUndefined(tick)) {
		tick(seconds, ink, eye, hero)
		return
	}
	Option.zipWith(body.poses, body.actors, (poses, actors) => {
		const step = drive(poses, actors)
		drivers.set(body, step)
		step(seconds, ink, eye, hero)
	})
}
