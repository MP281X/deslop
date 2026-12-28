// The bins include every position the ship or a lantern can reach.
// Individual pieces and their shadows use the position in this picture.
import {Array, Function, Number, Option} from 'effect'

import {TRAVEL} from './mask.ts'
import type {BlockLayer, BlockRegions} from './pack.ts'
import type {ResidentBlock} from './streams.ts'

import {atNum, forRange, larger, smaller} from '#rules/math.ts'

function scale(p: Float32Array, i: number) {
	return atNum(p, i) ** 2 + atNum(p, i + 4) ** 2 + atNum(p, i + 8) ** 2
}
function transform(p: Float32Array, i: number, rest: Float32Array, j: number) {
	return (
		atNum(p, i) * atNum(rest, j) +
		atNum(p, Number.increment(i)) * atNum(rest, Number.increment(j)) +
		atNum(p, i + 2) * atNum(rest, j + 2) +
		atNum(p, i + 3)
	)
}
export class Movers {
	private readonly ids: readonly number[]
	private readonly rest: Float32Array
	private readonly lens: Float32Array
	private readonly scale: Float32Array
	constructor(body: BlockLayer, regions: BlockRegions) {
		this.rest = regions.rays
		this.ids = Array.flatMap(regions.loose, item => (atNum(body.instances, 20 * item[0] + 7) >= 10 ? [item[0]] : []))
		this.lens = Array.isReadonlyArrayEmpty(this.ids) ? this.rest : new Float32Array(this.rest)
		this.scale = new Float32Array(Option.match(body.poses, {onNone: Function.constant(0), onSome: p => p.length / 12}))
	}
	place(body: BlockLayer) {
		if (Array.isReadonlyArrayEmpty(this.ids)) return this.rest
		Option.map(body.poses, p => {
			forRange(0, this.scale.length, k => {
				const i = k * 12
				this.scale[k] = Math.sqrt(larger(scale(p, i), larger(scale(p, Number.increment(i)), scale(p, i + 2))))
			})
			for (const id of this.ids) {
				const k = atNum(body.instances, id * 20 + 7)
				const o = 12 * k
				const j = id * 4
				this.lens[j] = transform(p, o, this.rest, j)
				this.lens[Number.increment(j)] = transform(p, o + 4, this.rest, j)
				this.lens[j + 2] = transform(p, o + 8, this.rest, j)
				this.lens[j + 3] = 0.245 + (atNum(this.rest, j + 3) - 7) * atNum(this.scale, k)
			}
		})
		return this.lens
	}
}

function crosses(frame: Float32Array, view: Float32Array, x: number, y: number, z: number, r: number) {
	const depth = atNum(view, 3) * x + atNum(view, 7) * y + atNum(view, 11) * z + 3 * r
	const sx = atNum(frame, 18) * 220
	const sy = atNum(frame, 22) * 220
	const sz = atNum(frame, 26) * 220
	const along = sx * atNum(view, 3) + sy * atNum(view, 7) + sz * atNum(view, 11)
	const ray = {hi: 220, lo: 0}
	function clip(d: number, t: number) {
		if (t > 0) ray.lo = larger(ray.lo, -d / t)
		else if (t < 0) ray.hi = smaller(ray.hi, -d / t)
		else if (d < 0) ray.hi = -1
	}
	for (const i of [0, 1]) {
		const u = atNum(view, i)
		const v = atNum(view, i + 4)
		const w = atNum(view, i + 8)
		const a = x * u + y * v + z * w
		const b = sx * u + sy * v + sz * w
		clip(depth + a, along + b)
		clip(depth - a, along - b)
	}
	return ray.lo <= ray.hi
}
function within(frame: Float32Array, i: number, x: number, y: number, z: number, reach: number) {
	return (
		Math.abs(atNum(frame, i) * x + atNum(frame, i + 4) * y + atNum(frame, i + 8) * z + atNum(frame, i + 12)) <=
		1 + reach / 29
	)
}
export function looseShadows(block: ResidentBlock, points: Float32Array, frame: Float32Array, view: Float32Array) {
	for (const item of block.regions.loose) {
		const [id, slot] = item
		const p = id * 4
		const x = atNum(points, p) + block.origin[0]
		const y = atNum(points, Number.increment(p)) + block.origin[1]
		const z = atNum(points, p + 2) + block.origin[2]
		const dx = x - atNum(frame, 48)
		const dy = y - atNum(frame, 49)
		const dz = z - atNum(frame, 50)
		const r = atNum(points, p + 3)
		if (atNum(block.v, id * 20 + 7) < 10) {
			if (dx * dx + dy * dy + dz * dz < (9 + r) ** 2) block.drawOrder.append(slot, id)
		} else {
			const reach = r + 0.14 + TRAVEL
			if (
				within(frame, 16, x, y, z, reach) &&
				within(frame, 17, x, y, z, reach) &&
				crosses(frame, view, dx, dy, dz, reach)
			) {
				block.drawOrder.append(slot, id)
			}
		}
	}
}
