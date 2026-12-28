// Pick a single tree scale before any pass. The small overlap keeps a
// previously visible scale until the eye has moved a metre and a half.
import {Number, Function, MutableHashMap, Option} from 'effect'

import type {BallTest} from './bundle.ts'
import type {DrawCall, ResidentSlot, ResidentTerrain} from './streams.ts'

import type {Vec3} from '#rules/math.ts'
import {atNum, larger, smaller} from '#rules/math.ts'
import {PACKET} from '#stretch/bounds.ts'

const OWNERS = ['m98', 'm160', 'm214', 'm304', 'm394', 'm484', 'm560', 'm650', 'm740']

export function chooseCountry(areas: MutableHashMap.MutableHashMap<string, ResidentSlot>, eye: Vec3) {
	for (const area of MutableHashMap.values(areas)) {
		for (const layer of area.layers) {
			for (const draw of layer.draws) {
				if (draw.owner >= 0) {
					draw.visible = !MutableHashMap.has(areas, OWNERS[draw.owner] ?? '')
				} else if (draw.from > 0 || draw.to < 1e9) {
					draw.visible = Option.match(draw.c, {
						onNone: Function.constTrue,
						onSome: centre => {
							const d = (area.origin[0] + centre[0] - eye[0]) ** 2 + (area.origin[2] + centre[2] - eye[2]) ** 2
							const extra = draw.visible ? 1.5 : 0
							return d >= larger(0, draw.from - extra) ** 2 && d < (draw.to + extra) ** 2
						}
					})
				}
			}
		}
	}
}

// The same stretch may be seen by the sun, a stamp and the eye in one
// submission. Give each its own contiguous run in a shared index buffer.
export class Ranges {
	private readonly indices = new Uint32Array(3 * 1024 * 1024)
	private readonly gpu: GPUBuffer
	private sent = 0
	private used = 0
	start() {
		return this.used
	}
	constructor(make: (usage: number, source: number) => GPUBuffer) {
		this.gpu = make(GPUBufferUsage.INDEX, this.indices.byteLength)
	}
	begin() {
		this.used = 0
		this.sent = 0
	}
	append(layer: ResidentTerrain, draw: DrawCall) {
		if (Option.isNone(layer.index) || this.used + draw.count > this.indices.length) return false
		this.copy(layer, draw.first, draw.first + draw.count)
		return true
	}
	private copy(layer: ResidentTerrain, from: number, to: number) {
		this.indices.set(layer.source.subarray(from, to), this.used)
		this.used += to - from
	}
	clip(layer: ResidentTerrain, draw: DrawCall, sees: BallTest, part = -1) {
		if (draw.balls.byteLength === 0) return this.append(layer, draw)
		if (this.used + draw.count > this.indices.length) return false
		const at = {from: draw.first, i: 0, next: draw.first}
		const b: Float32Array = draw.balls
		const end = draw.first + draw.count
		while (at.i < b.length) {
			const p: number = at.i
			const to = smaller(end, at.next + PACKET)
			if (
				(part >= 0 && p % 16 !== 4 * part) ||
				!sees(atNum(b, p), atNum(b, Number.increment(p)), atNum(b, p + 2), atNum(b, p + 3) + 0.2)
			) {
				if (at.next > at.from) this.copy(layer, at.from, at.next)
				at.from = to
			}
			at.i += 4
			at.next = to
		}
		if (end > at.from) this.copy(layer, at.from, end)
		return true
	}
	draw(pass: GPURenderPassEncoder, start: number) {
		const n = this.used - start
		if (n > 0) {
			pass.setIndexBuffer(this.gpu, 'uint32')
			pass.drawIndexed(n, 1, start)
		}
		return n / 3
	}
	upload(queue: GPUQueue) {
		if (this.used > this.sent) {
			queue.writeBuffer(this.gpu, this.sent * 4, this.indices, this.sent, this.used - this.sent)
		}
		this.sent = this.used
	}
}

// The same test applies to a whole run and to each packet inside it.
export function groundView(
	origin: Vec3,
	eye: readonly [number, number, number, ...number[]],
	phase: number,
	stamp: Option.Option<{readonly x: number; readonly z: number}>,
	sees: BallTest
) {
	const [ox, oy, oz] = origin
	const [x, y, z0] = eye
	return function inside(a: number, b: number, c: number, r: number) {
		if (phase === 2) {
			return Option.exists(
				stamp,
				s => Math.abs(a + ox - s.x * 4 - 2) <= r + 2 && Math.abs(c + oz - s.z * 4 - 2) <= r + 2
			)
		}
		if (phase === 1) return (a + ox - x) ** 2 + (c + oz - z0) ** 2 <= (r + 26) ** 2
		return sees(a + ox - x, b + oy - y, c + oz - z0, r)
	}
}
