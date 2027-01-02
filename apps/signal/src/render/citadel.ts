import {Array, Number, Option, Predicate} from 'effect'

import {bufferOf} from './buffers.ts'
import type {CastView} from './figure.ts'
import {Held} from './meter.ts'
import type {Programs} from './programs.ts'

import type {Citadel} from '#rules/citadel.ts'
import {larger} from '#rules/math.ts'

const RAM = 4
const CHAIN = 19
const COUNT = CHAIN + 4

function radius(i: number, scale: number) {
	if (i < 7) return 44
	return (i - 7) % 3 === 1 ? 32 * scale : 19
}

// The bridge, arch, gate, keep, ram, two weights, four legs and one chain mesh reused four times.
// The first twenty words are vertex counts. Only the joint frames cross to the device each picture.
export class Masonry {
	private readonly mesh: GPUBuffer
	private readonly stamps: GPUBuffer
	private readonly rows = new Float32Array(Number.increment(COUNT) * 12)
	private readonly ranges: readonly {readonly count: number; readonly first: number}[]
	private count = 0
	private readonly seen = new Uint8Array(COUNT)
	private warn = false
	private close = false
	private readonly device: GPUDevice
	constructor(device: GPUDevice, bytes: ArrayBuffer) {
		this.device = device
		const sizes = new Uint32Array(bytes, 0, Number.increment(CHAIN))
		this.mesh = bufferOf(device, Held.Prop, GPUBufferUsage.VERTEX, new Uint8Array(bytes, sizes.byteLength))
		this.stamps = bufferOf(device, Held.Prop, GPUBufferUsage.VERTEX, this.rows.byteLength)
		const offset = {first: 0}
		this.ranges = Array.map(Array.fromIterable(sizes), count => {
			const first = offset.first
			offset.first += count
			return {count, first}
		})
	}
	prepare(source: Option.Option<Citadel>, view: CastView) {
		this.count = 0
		const fort = Option.getOrUndefined(source)
		if (Predicate.isUndefined(fort) || !fort.active) return
		const [x, y, z] = view.eye
		const distance = larger(Math.abs(x - fort.deck.at.x), Math.abs(z - fort.deck.at.z))
		if (distance > 470) return
		if (distance > 98 && !view.sees(fort.deck.at.x - x, fort.deck.at.y - y, fort.deck.at.z - z, 60)) return
		this.warn = fort.warns
		this.close = distance < 98
		Array.forEach(fort.joints, (joint, i) => {
			if (i >= CHAIN && fort.cuts[i - CHAIN] !== 0) return

			if (i < CHAIN) {
				const reach = radius(i, joint.scale)
				this.seen[i] = view.sees(joint.at.x - x, joint.at.y - y, joint.at.z - z, reach) ? 1 : 0
			}
			const from = (this.warn && i === RAM ? COUNT : this.count) * 12
			this.rows.set(
				[
					joint.right.x,
					joint.up.x * joint.scale,
					joint.front.x,
					joint.at.x,
					joint.right.y,
					joint.up.y * joint.scale,
					joint.front.y,
					joint.at.y,
					joint.right.z,
					joint.up.z * joint.scale,
					joint.front.z,
					joint.at.z
				],
				from
			)
			this.count += 1
		})
		this.device.queue.writeBuffer(this.stamps, 0, this.rows)
	}
	draw(pass: GPURenderPassEncoder, programs: Programs, view: {readonly shadow: boolean}) {
		if (this.count === 0 || (view.shadow && !this.close)) return
		pass.setPipeline(view.shadow ? programs.carriedShade : programs.carriedStone)
		pass.setVertexBuffer(0, this.mesh)
		pass.setVertexBuffer(1, this.stamps)
		Array.forEach(this.ranges, (range, index) => {
			if (index === CHAIN && this.count === CHAIN) return
			if (!view.shadow && index < CHAIN && this.seen[index] === 0) return
			pass.draw(
				range.count,
				index === CHAIN ? this.count - CHAIN : 1,
				range.first,
				this.warn && index === RAM ? COUNT : index
			)
		})
	}
}
