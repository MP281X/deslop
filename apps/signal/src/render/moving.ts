// The bins include every position the ship or a lantern can reach.
// Individual pieces and their shadows use the position in this picture.
import {Array, Function, Number, Option} from 'effect'

import type {BlockLayer, BlockRegions} from './pack.ts'
import type {ResidentBlock} from './streams.ts'

import {f32, forRange, larger, smaller} from '#rules/math.ts'

function scale(p: Float32Array, i: number) {
	return f32(p, i) ** 2 + f32(p, i + 4) ** 2 + f32(p, i + 8) ** 2
}
function transform(p: Float32Array, i: number, rest: Float32Array, j: number) {
	return (
		f32(p, i) * f32(rest, j) +
		f32(p, Number.increment(i)) * f32(rest, Number.increment(j)) +
		f32(p, i + 2) * f32(rest, j + 2) +
		f32(p, i + 3)
	)
}
export class Movers {
	private readonly ids: readonly number[]
	private readonly rest: Float32Array
	private readonly lens: Float32Array
	private readonly scale: Float32Array
	constructor(body: BlockLayer, regions: BlockRegions) {
		this.rest = regions.rays
		this.ids = Array.flatMap(regions.loose, item => (f32(body.instances, 20 * item[0] + 7) >= 10 ? [item[0]] : []))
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
				const k = f32(body.instances, id * 20 + 7)
				const o = 12 * k
				const j = id * 4
				// Distant street residents have a collapsed pose. All their pieces
				// share the translation; still test the resulting bounds and shadows.
				if (f32(this.scale, k) === 0) {
					this.lens[j] = f32(p, o + 3)
					this.lens[Number.increment(j)] = f32(p, o + 7)
					this.lens[j + 2] = f32(p, o + 11)
				} else {
					this.lens[j] = transform(p, o, this.rest, j)
					this.lens[Number.increment(j)] = transform(p, o + 4, this.rest, j)
					this.lens[j + 2] = transform(p, o + 8, this.rest, j)
				}
				this.lens[j + 3] = 0.245 + (f32(this.rest, j + 3) - 7) * f32(this.scale, k)
			}
		})
		return this.lens
	}
}

// The four clipping slopes belong to the light and camera, not to
// each piece. Only the interval along the ray changes from piece to piece.
class ShadowRay {
	private lo = 0
	private hi = 0
	private readonly along: number
	private readonly across: number
	private readonly up: number
	private readonly view: Float32Array

	constructor(frame: Float32Array, view: Float32Array) {
		this.view = view
		const sx = f32(frame, 18) * 220
		const sy = f32(frame, 22) * 220
		const sz = f32(frame, 26) * 220
		this.along = sx * f32(view, 3) + sy * f32(view, 7) + sz * f32(view, 11)
		this.across = sx * f32(view, 0) + sy * f32(view, 4) + sz * f32(view, 8)
		this.up = sx * f32(view, 1) + sy * f32(view, 5) + sz * f32(view, 9)
	}
	private clip(d: number, t: number) {
		if (t > 0) this.lo = larger(this.lo, -d / t)
		else if (t < 0) this.hi = smaller(this.hi, -d / t)
		else if (d < 0) this.hi = -1
	}
	crosses(x: number, y: number, z: number, r: number) {
		this.lo = 0
		this.hi = 220
		const depth = f32(this.view, 3) * x + f32(this.view, 7) * y + f32(this.view, 11) * z + 3 * r
		const u = x * f32(this.view, 0) + y * f32(this.view, 4) + z * f32(this.view, 8)
		this.clip(depth + u, this.along + this.across)
		this.clip(depth - u, this.along - this.across)
		if (this.lo > this.hi) return false
		const v = x * f32(this.view, 1) + y * f32(this.view, 5) + z * f32(this.view, 9)
		this.clip(depth + v, this.along + this.up)
		this.clip(depth - v, this.along - this.up)
		return this.lo <= this.hi
	}
}
function within(frame: Float32Array, i: number, x: number, y: number, z: number, reach: number) {
	return (
		Math.abs(f32(frame, i) * x + f32(frame, i + 4) * y + f32(frame, i + 8) * z + f32(frame, i + 12)) <= 1 + reach / 29
	)
}
export function looseShadows(
	block: ResidentBlock,
	points: Float32Array,
	frame: Float32Array,
	view: Float32Array,
	travel: number
) {
	if (Array.isReadonlyArrayEmpty(block.regions.loose)) return
	const ray = new ShadowRay(frame, view)
	for (const item of block.regions.loose) {
		const id = item[0]
		const p = id * 4
		const x = f32(points, p) + block.origin[0]
		const y = f32(points, Number.increment(p)) + block.origin[1]
		const z = f32(points, p + 2) + block.origin[2]
		const dx = x - f32(frame, 48)
		const dy = y - f32(frame, 49)
		const dz = z - f32(frame, 50)
		const r = f32(points, p + 3)
		if (f32(block.v, id * 20 + 7) < 10) {
			if (dx * dx + dy * dy + dz * dz < (9 + r) ** 2) block.drawOrder.append(item[1], id)
		} else {
			const reach = r + 0.14 + travel
			if (within(frame, 16, x, y, z, reach) && within(frame, 17, x, y, z, reach) && ray.crosses(dx, dy, dz, reach)) {
				block.drawOrder.append(item[1], id)
			}
		}
	}
}
