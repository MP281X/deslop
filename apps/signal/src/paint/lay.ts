import {Array, Effect, Number, Predicate} from 'effect'

import type {Picture} from './effects.ts'
import lay from './lay.wgsl?raw'

import type {Standing} from '#hands/subject.ts'
// The ground remembers when a foot or blade went through each 15 cm cell.
// A dispatch touches only the rectangle around that stroke.
import {Shader} from '#render/shader.ts'
import {larger, smaller} from '#rules/math.ts'
import {ACTORS} from '#rules/wire.ts'

const SIDE = 1024
const STRIDE = 64
const STEP = 0.15
// One step and one cut per fighter; the offset of each uniform is 256-byte aligned.
const SLOTS = 2 * ACTORS

class Tracks {
	readonly words = new Float32Array(SLOTS * STRIDE)
	private readonly box = new Int32Array(this.words.buffer)
	readonly bodies = new Float32Array(60)
	private readonly trails = Array.makeBy(ACTORS, () => ({mark: -1, x: Infinity, z: Infinity}))
	count = 0
	private n = 0
	private lay(x: number, z: number, yaw: number, kind: number, length: number, clock: number) {
		const half = kind === 0 ? 0.34 : 1.15
		const i = this.count * STRIDE
		const a = Math.sin(yaw)
		const b = Math.cos(yaw)
		this.words.set([x, z, a, b, kind, half, length, 16], i)
		const pad = Number.increment(half * 1.5)
		const x0 = Math.floor((smaller(x, x + a * length) - pad) / STEP) + SIDE / 2
		const z0 = Math.floor((smaller(z, z + b * length) - pad) / STEP) + SIDE / 2
		const w = Math.ceil((larger(x, x + a * length) + pad) / STEP) + SIDE / 2 - x0
		const h = Math.ceil((larger(z, z + b * length) + pad) / STEP) + SIDE / 2 - z0
		this.box.set([x0, z0, w, h], i + 8)
		this.words.set([clock, clock, 0.7, 0], i + 12)
		this.count += 1
	}
	private body(one: Standing, clock: number) {
		const last = this.trails[one.body.slot]
		if (Predicate.isUndefined(last) || one.body.away || one.body.alt > 0.5) return
		const x = one.at.x - 62
		const z = one.at.z - 147
		if (this.n < 12) {
			this.bodies.set([x, z, 0.48, 0], 8 + 4 * this.n)
			this.n += 1
		}
		const d = Math.hypot(x - last.x, z - last.z)
		if (d > 0.46) {
			if (d < 3) this.lay(last.x, last.z, Math.atan2(x - last.x, z - last.z), 0, d, clock)
			last.x = x
			last.z = z
		}
		if (one.body.mark !== last.mark && one.body.act.t >= one.body.act.def.bite[0]) {
			last.mark = one.body.mark
			this.lay(x, z, one.body.yaw, 3, 2, clock)
		}
	}
	update(frame: Picture) {
		this.n = 0
		this.count = 0
		for (const one of frame.standing) this.body(one, frame.clock)
		this.bodies.set([frame.clock, 72, 110, this.n, Math.sin(1.05), Math.cos(1.05), 10.5, 36])
	}
	dispatch(pass: GPUComputePassEncoder, group: GPUBindGroup) {
		const i = {n: 0}
		while (i.n < this.count) {
			const off = i.n * STRIDE
			pass.setBindGroup(0, group, [off * 4])
			pass.dispatchWorkgroups(Math.ceil((this.box[off + 10] ?? 0) / 8), Math.ceil((this.box[off + 11] ?? 0) / 8))
			i.n += 1
		}
	}
}

export const makeTracks = Effect.fnUntraced(function* (device: GPUDevice) {
	const tracks = new Tracks()
	const uniform = device.createBuffer({
		size: tracks.words.byteLength,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	const cells = device.createBuffer({size: SIDE * SIDE * 8, usage: GPUBufferUsage.STORAGE})
	const bodies = device.createBuffer({
		size: tracks.bodies.byteLength,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	const layout = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {hasDynamicOffset: true}, visibility: GPUShaderStage.COMPUTE},
			{binding: 1, buffer: {type: 'storage'}, visibility: GPUShaderStage.COMPUTE}
		]
	})
	const group = device.createBindGroup({
		entries: [
			{binding: 0, resource: {buffer: uniform, size: 64}},
			{binding: 1, resource: {buffer: cells}}
		],
		layout
	})
	const pipeline = yield* Effect.promise(() =>
		device.createComputePipelineAsync({
			compute: new Shader(device, 'Footprints', lay).stage('lay'),
			layout: device.createPipelineLayout({bindGroupLayouts: [layout]})
		})
	)
	return {
		bodies,
		cells,
		step(frame: Picture) {
			tracks.update(frame)
			device.queue.writeBuffer(bodies, 0, tracks.bodies)
			if (tracks.count === 0) return
			device.queue.writeBuffer(uniform, 0, tracks.words, 0, tracks.count * STRIDE)
			const encoder = device.createCommandEncoder()
			const pass = encoder.beginComputePass()
			pass.setPipeline(pipeline)
			tracks.dispatch(pass, group)
			pass.end()
			device.queue.submit([encoder.finish()])
		}
	}
})
