// Pick a single tree scale before any pass. The small overlap keeps a
// previously visible scale until the eye has moved a metre and a half.
import {Function, MutableHashMap, Option} from 'effect'

import type {DrawCall, ResidentSlot, ResidentTerrain} from './streams.ts'

import type {Vec3} from '#rules/math.ts'
import {larger} from '#rules/math.ts'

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
		this.indices.set(layer.source.subarray(draw.first, draw.first + draw.count), this.used)
		this.used += draw.count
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
