// A terrain run can span an entire copse. Keep the original order and LOD,
// but let a four-metre stamp address only the handful of triangles it touches.

import {Number} from 'effect'

import {atNum, forRange, larger, smaller} from '#rules/math.ts'

// Index count of a packet, not triangle count.
export const PACKET = 3 * 64

export function bounds(vertices: Uint8Array<ArrayBuffer>, index: Uint32Array, first: number, count: number) {
	const words = new Float32Array(vertices.buffer)
	const balls = new Float32Array(Math.ceil(count / PACKET) * 4)
	forRange(0, balls.length / 4, k => {
		const low = {x: Infinity, y: Infinity, z: Infinity}
		const high = {x: -Infinity, y: -Infinity, z: -Infinity}
		const start = first + k * PACKET
		forRange(start, smaller(start + PACKET, first + count), j => {
			const p = atNum(index, j) * 8
			const x = atNum(words, p)
			const y = atNum(words, Number.increment(p))
			const z = atNum(words, p + 2)
			low.x = smaller(low.x, x)
			low.y = smaller(low.y, y)
			low.z = smaller(low.z, z)
			high.x = larger(high.x, x)
			high.y = larger(high.y, y)
			high.z = larger(high.z, z)
		})
		balls[k * 4] = (low.x + high.x) / 2
		balls[Number.increment(k * 4)] = (low.y + high.y) / 2
		balls[k * 4 + 2] = (low.z + high.z) / 2
		balls[k * 4 + 3] = Math.hypot(high.x - low.x, high.y - low.y, high.z - low.z) / 2
	})
	return balls
}

// Same winding as the back-face test in the land pipeline. Leave moving
// leaves to the GPU: it is the only one that knows their final positions.
export function planes(vertices: Uint8Array<ArrayBuffer>, index: Uint32Array, first: number, count: number) {
	const words = new Float32Array(vertices.buffer)
	const kind = new Uint32Array(vertices.buffer)
	const result = new Float32Array((count / 3) * 4)
	function moving(i: number) {
		return Math.floor(atNum(kind, i + 7) / 4096) % 2 === 1
	}
	forRange(0, count / 3, t => {
		const a = atNum(index, first + t * 3) * 8
		const b = atNum(index, Number.increment(first + t * 3)) * 8
		const c = atNum(index, first + t * 3 + 2) * 8
		if (moving(a) || moving(b) || moving(c)) return
		const x = atNum(words, a)
		const y = atNum(words, Number.increment(a))
		const z = atNum(words, a + 2)
		const u = atNum(words, b) - x
		const v = atNum(words, Number.increment(b)) - y
		const w = atNum(words, b + 2) - z
		const l = atNum(words, c) - x
		const m = atNum(words, Number.increment(c)) - y
		const n = atNum(words, c + 2) - z
		const nx = v * n - w * m
		const ny = w * l - u * n
		const nz = u * m - v * l
		result[t * 4] = nx
		result[Number.increment(t * 4)] = ny
		result[t * 4 + 2] = nz
		result[t * 4 + 3] = nx * x + ny * y + nz * z - 0.002 * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz))
	})
	return result
}
