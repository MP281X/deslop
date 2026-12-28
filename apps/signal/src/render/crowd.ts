// The same approved travelling figure, with a different pose in each row.
// One dispatch skins the whole group; paint, outline, shadows and reflections
// read its output in that order. Never batch the player or the enemy being hit.
import {Array, Option, Schema} from 'effect'

import {RIBBONS, TONES, bindPose} from './figure.ts'
import type {FigureLayouts, FigureSlot, FigureStore, Geometry} from './figure.ts'

import {atNum, forRange} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

const BANDS = RIBBONS * 64
// One row is an array of vec4s, as in cast-skin.wgsl.
const STRIDE = (TONES + 48) * 4

function copies(store: FigureStore, points: number, bytes: Uint8Array) {
	const order = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
	const many = new Uint32Array(order.length * FRIENDS)
	forRange(0, FRIENDS, n => {
		forRange(0, order.length, i => {
			many[n * order.length + i] = atNum(order, i) + n * points
		})
	})
	return {corners: order.length, index: store.buffer(new Uint8Array(many.buffer), GPUBufferUsage.INDEX)}
}

export type Company = {
	readonly dim: Uint8Array
	readonly far: Uint8Array
	readonly flat: Uint8Array
	readonly geometry: Geometry
	readonly texture: GPUTexture
}

const PassKind = Schema.Literals(['paint', 'mirror', 'shadow'])
export class Crowd {
	private readonly queue: GPUQueue
	private readonly poses = new Float32Array(FRIENDS * STRIDE)
	private readonly ribbons = new Float32Array(FRIENDS * BANDS)
	private readonly live: GPUBuffer
	private readonly bands: GPUBuffer
	private readonly flat: GPUBuffer
	private readonly points: number
	private readonly out: GPUBuffer
	private readonly depth: GPUBindGroup
	private readonly skin: GPUBindGroup
	private readonly paint: GPUBindGroup
	private readonly cut: {readonly corners: number; readonly index: GPUBuffer}
	private readonly dim: {readonly corners: number; readonly index: GPUBuffer}
	private count = 0
	private seen = 0
	constructor(store: FigureStore, layouts: FigureLayouts, source: Company) {
		this.queue = store.device.queue
		this.points = source.geometry.points
		const flat = new Uint8Array(source.flat.byteLength * FRIENDS)
		forRange(0, FRIENDS, n => flat.set(source.flat, n * source.flat.byteLength))
		this.flat = store.buffer(flat, GPUBufferUsage.VERTEX)
		this.cut = copies(store, this.points, source.far)
		this.dim = copies(store, this.points, source.dim)
		this.live = store.buffer(this.poses.byteLength, GPUBufferUsage.STORAGE)
		this.bands = store.buffer(this.ribbons.byteLength, GPUBufferUsage.STORAGE)
		this.out = store.buffer(this.points * 20 * FRIENDS, GPUBufferUsage.STORAGE + GPUBufferUsage.VERTEX)
		const groups = bindPose(store.device, layouts, this.live, this.bands, this.out, source.texture)
		this.depth = groups.depth
		this.paint = groups.paint
		this.skin = groups.skin(source.geometry)
	}
	compute(pass: GPUComputePassEncoder, members: readonly FigureSlot[]) {
		this.seen = Array.countBy(members, s => s.inView)
		this.count = members.length
		const next = {hidden: this.seen, visible: 0}
		for (const slot of members) {
			const at = slot.inView ? next.visible : next.hidden
			if (slot.inView) next.visible += 1
			else next.hidden += 1
			this.poses.set(slot.words, at * STRIDE)
			this.ribbons.set(slot.bandWords, at * BANDS)
		}
		this.queue.writeBuffer(this.live, 0, this.poses, 0, STRIDE * this.count)
		this.queue.writeBuffer(this.bands, 0, this.ribbons, 0, BANDS * this.count)
		pass.setBindGroup(0, this.skin)
		pass.dispatchWorkgroups(Math.ceil(this.points / 64), this.count)
	}
	draw(
		pass: GPURenderPassEncoder,
		body: GPURenderPipeline,
		band: GPURenderPipeline,
		outline: Option.Option<GPURenderPipeline>,
		mode: typeof PassKind.Type
	) {
		const n = mode === 'paint' ? this.seen : this.count
		if (n === 0) return
		const cut = mode === 'paint' ? this.cut : this.dim
		pass.setBindGroup(1, mode === 'shadow' ? this.depth : this.paint)
		pass.setVertexBuffer(0, this.out)
		if (mode !== 'shadow') pass.setVertexBuffer(1, this.flat)
		pass.setIndexBuffer(cut.index, 'uint32')
		pass.setPipeline(body)
		pass.drawIndexed(n * cut.corners)
		Option.map(outline, pipe => {
			pass.setPipeline(pipe)
			pass.drawIndexed(n * cut.corners)
		})
		// Join all sixteen knots. The close figure has four more samples in between.
		pass.setPipeline(band)
		pass.draw(32, n * RIBBONS, 200)
	}
}
