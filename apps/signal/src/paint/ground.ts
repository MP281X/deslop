import {Array, Effect, Number, Option, Predicate} from 'effect'

import ground from './ground.wgsl?raw'
import {EACH, Press} from './press.ts'
import {Surface} from './surface.ts'

import common from '#render/common.wgsl?raw'
import type {Engine} from '#render/engine.ts'
import type {Terrain} from '#render/faces.ts'
import {Held} from '#render/meter.ts'
// Fixed slots for street marks. Only a change to the live set rebuilds
// the index stream; the whole street takes one draw, even with 24 marks.
import {Shader} from '#render/shader.ts'
import {forRange, smaller} from '#rules/math.ts'
import type {Vec} from '#rules/vector.ts'

const SLOTS = 24
// Metres a mark may reach below and above its place, by kind.
const DEEP = [0.09, 0.32, 0.09, 0.09, 0.32, 0.32, 0.32, 0.2]
const GROW = [0.05, 0.07, 0, 0, 0.16, 0, 0, 0]
export const STAIN = {crack: 1, lane: 6, pool: 5, ring: 4, scratch: 3, skid: 2, splat: 0, trail: 7} as const

export type Stamp = {
	readonly bend: number
	readonly kind: number
	readonly life: number
	readonly long: number
	readonly strength: number
	readonly wait: number
	readonly wide: number
}

export class Place {
	start = 0
	count = 0
	life = 0
	age = 0
	kind = 0
	active = false
	dirty = false
	pool = -1
	sink(size: number) {
		this.pool = size
	}
	close() {
		this.age = this.life
	}
}
export class Ground {
	readonly surface: Surface
	readonly press = new Press(SLOTS)
	readonly words = new Float32Array(SLOTS * 8)
	readonly indices = new Uint16Array(SLOTS * EACH)
	readonly slots = Array.makeBy(SLOTS, () => new Place())
	size = 0
	changed = false
	private next = 0
	private seed = 0
	constructor(terrain: Terrain) {
		this.surface = new Surface(terrain)
	}
	private choose() {
		const limit = this.next + SLOTS
		while (this.next < limit) {
			const i = this.next % SLOTS
			this.next = Number.increment(this.next)
			const slot = this.slots[i]
			if (slot?.kind !== STAIN.pool || slot.count === 0) return i
		}
		return -1
	}

	lay(way: Vec, stamp: Stamp) {
		const i = this.choose()
		const slot = this.slots[i]
		if (Predicate.isUndefined(slot)) return Option.none<Place>()
		slot.start = i * EACH
		slot.count = this.press.clip(i, this.surface, way, stamp.long, stamp.wide, DEEP[stamp.kind] ?? 0.09)
		this.changed = true
		if (slot.count === 0) return Option.none<Place>()
		slot.age = -stamp.wait
		slot.life = stamp.life
		slot.kind = stamp.kind
		slot.pool = -1
		slot.dirty = true
		this.seed = Number.increment(this.seed)
		this.words.set(
			[stamp.kind, 1, (this.seed * 0.618) % 1, 0, stamp.long, stamp.wide, stamp.strength, stamp.bend],
			i * 8
		)
		return Option.some(slot)
	}
	step(dt: number) {
		forRange(0, SLOTS, i => {
			const slot = this.slots[i]
			if (Predicate.isUndefined(slot) || slot.count === 0) return
			slot.age += dt
			const active = slot.age >= 0 && slot.age < slot.life
			if (active !== slot.active) this.changed = true
			slot.active = active
			if (slot.age >= slot.life) slot.count = 0
			const fast = GROW[slot.kind] ?? 0
			const growth = fast > 0 ? smaller(1, 0.35 + Math.floor(slot.age * 24 + 0.001) / 24 / fast) : 1
			this.words[Number.increment(i * 8)] = active ? slot.age / slot.life : 1
			this.words[i * 8 + 3] = slot.pool < 0 ? growth : slot.pool
		})
		if (!this.changed) return
		this.size = 0
		for (const slot of this.slots) {
			if (slot.active && slot.count > 0) {
				forRange(0, slot.count, i => {
					this.indices[this.size + i] = slot.start + i
				})
				this.size += slot.count
			}
		}
	}
	uploaded() {
		this.changed = false
	}
}

export const makeGround = Effect.fnUntraced(function* (engine: Engine, marks: Ground) {
	const device: GPUDevice = engine.device
	const group = device.createBindGroupLayout({entries: [{binding: 0, buffer: {}, visibility: GPUShaderStage.VERTEX}]})
	const layout = device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, group]})
	const drawn = new Shader(device, 'Street marks', common + ground)
	const program = yield* Effect.promise(() =>
		device.createRenderPipelineAsync({
			depthStencil: {depthCompare: 'less-equal', depthWriteEnabled: false, format: engine.glass.depthFormat},
			fragment: {
				...drawn.stage('pressed'),
				targets: [
					{
						blend: {alpha: {dstFactor: 'one', srcFactor: 'zero'}, color: {dstFactor: 'src-alpha', srcFactor: 'one'}},
						format: engine.glass.format
					}
				]
			},
			label: 'Street marks',
			layout,
			multisample: {count: engine.glass.samples},
			vertex: {
				...drawn.stage('decal'),
				buffers: [
					{
						arrayStride: 20,
						attributes: [
							{format: 'float32x3', offset: 0, shaderLocation: 0},
							{format: 'float32x2', offset: 12, shaderLocation: 1}
						]
					}
				]
			}
		})
	)
	const vertices = device.createBuffer({
		label: Held.Effect,
		size: marks.press.vertices.byteLength,
		usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
	})
	const indices = device.createBuffer({
		label: Held.Effect,
		size: marks.indices.byteLength,
		usage: GPUBufferUsage.INDEX + GPUBufferUsage.COPY_DST
	})
	const buffer = device.createBuffer({
		label: Held.Effect,
		size: marks.words.byteLength,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	const uniforms = device.createBindGroup({entries: [{binding: 0, resource: {buffer}}], layout: group})
	return (pass: GPURenderPassEncoder) => {
		if (marks.size === 0) return
		if (marks.changed) {
			for (const slot of marks.slots) {
				if (slot.dirty && slot.count > 0) {
					device.queue.writeBuffer(vertices, slot.start * 20, marks.press.vertices, slot.start * 5, slot.count * 5)
					slot.dirty = false
				}
			}
			device.queue.writeBuffer(indices, 0, marks.indices, 0, marks.size + (marks.size % 2))
			marks.uploaded()
		}
		device.queue.writeBuffer(buffer, 0, marks.words)
		pass.setPipeline(program)
		pass.setBindGroup(1, uniforms)
		pass.setVertexBuffer(0, vertices)
		pass.setIndexBuffer(indices, 'uint16')
		pass.drawIndexed(marks.size)
	}
})
