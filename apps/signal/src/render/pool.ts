import {Number, Option} from 'effect'

import {clamp, f32, larger, smaller} from '#rules/math.ts'

export type Pool = {readonly bottom: number; readonly left: number; readonly right: number; readonly top: number}

// Project the shore grid on y=0. Clip edges crossing the eye before dividing:
// for each coordinate a linear fraction takes its extrema at the remaining vertices.
export function poolBounds(view: Float32Array, heels: readonly Float32Array[], time: number) {
	function corner(x: number, y: number, z: number) {
		function axis(i: number) {
			return x * f32(view, i) + y * f32(view, 4 + i) + z * f32(view, 8 + i) + f32(view, 12 + i)
		}
		return {w: axis(3), x: axis(0), y: axis(1)}
	}
	const extent = {bottom: -Infinity, left: Infinity, right: -Infinity, top: Infinity}
	function include(x: number, y: number, w: number) {
		const u = 0.5 + (0.5 * x) / w
		const v = 0.5 - (0.5 * y) / w
		extent.left = smaller(extent.left, u)
		extent.right = larger(extent.right, u)
		extent.top = smaller(extent.top, v)
		extent.bottom = larger(extent.bottom, v)
	}
	function edge(a: ReturnType<typeof corner>, b: ReturnType<typeof corner>) {
		const near = 0.0001
		if (a.w >= near) include(a.x, a.y, a.w)
		if (a.w >= near === b.w >= near) return
		const t = (near - a.w) / (b.w - a.w)
		include(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y), near)
	}
	// The fish draw projects onto a second plane two millimetres higher.
	function face(y: number) {
		const a = corner(-20, y, -20)
		const b = corner(20, y, -20)
		const c = corner(20, y, 20)
		const d = corner(-20, y, 20)
		edge(a, b)
		edge(b, c)
		edge(c, d)
		edge(d, a)
		return {a, b, c, d}
	}
	const water = face(0)
	const fish = face(0.002)
	edge(water.a, fish.a)
	edge(water.b, fish.b)
	edge(water.c, fish.c)
	edge(water.d, fish.d)
	if (extent.right < 0 || extent.left > 1 || extent.bottom < 0 || extent.top > 1) return Option.none<Pool>()
	// In shallows, |wave| per component <= (.62*.78+.14+.61*.19+.037)*(.81+.42*1.2).
	// Each active crest can add a unit normal.
	const offset = {wave: 1.04}
	for (const heel of heels) {
		const start = f32(heel, 3)
		if (f32(heel, 2) < 0 && start > 0 && Math.fround(Math.fround(time) - start) <= 0.98) offset.wave += 0.24
	}
	const dx = 0.051 * offset.wave
	const dy = 0.125 * offset.wave
	return Option.some({
		bottom: clamp(extent.bottom + dy),
		left: clamp(extent.left - dx),
		right: clamp(extent.right + dx),
		top: clamp(extent.top - dy)
	})
}

export function clipPool(pass: GPURenderPassEncoder, glass: GPUTexture, pool: Pool) {
	// Round out and include the linear sampler's neighbouring texels.
	const x = Number.max(0, Number.decrement(Math.floor(pool.left * glass.width)))
	const y = Number.max(0, Number.decrement(Math.floor(pool.top * glass.height)))
	const right = Number.min(glass.width, Number.increment(Math.ceil(pool.right * glass.width)))
	const bottom = Number.min(glass.height, Number.increment(Math.ceil(pool.bottom * glass.height)))
	pass.setScissorRect(x, y, right - x, bottom - y)
}
