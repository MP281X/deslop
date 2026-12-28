// The same approved travelling figure, with a different pose in each row.
// One dispatch skins the whole group; paint, outline, shadows and reflections
// read its output in that order. Never batch the player or the enemy being hit.
import {Array, Number, Option, Schema} from 'effect'

import {RIBBONS, STUFFS, TONES, bindPose} from './figure.ts'
import type {FigureLayouts, FigureSlot, FigureStore, Geometry} from './figure.ts'

import {forRange} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

const BANDS = RIBBONS * 64
// One row is an array of vec4s, as in cast-skin.wgsl.
const STRIDE = (TONES + STUFFS * 3) * 4

function copies(store: FigureStore, points: number, bytes: Uint8Array) {
	const order = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
	const many = new Uint32Array(order.length * FRIENDS)
	forRange(0, FRIENDS, n => {
		forRange(0, order.length, i => {
			many[n * order.length + i] = (order[i] ?? 0) + n * points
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
		for (const slot of Array.sortWith(members, s => s.distance, Number.Order)) {
			const at = slot.inView ? next.visible : next.hidden
			slot.group(at)
			if (slot.inView) next.visible += 1
			else next.hidden += 1
			this.poses.set(slot.words, at * STRIDE)
			this.ribbons.set(slot.bandWords, at * BANDS)
		}
		// Each indexed corner can recover its pose row even in a single draw.
		this.poses[TONES * 4 + 15] = this.points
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
		const near = mode === 'paint' ? Number.min(n, 6) : 0
		pass.setBindGroup(1, mode === 'shadow' ? this.depth : this.paint)
		pass.setVertexBuffer(0, this.out)
		if (mode !== 'shadow') pass.setVertexBuffer(1, this.flat)
		// Keep the nearest row in full travelling paint. Beyond it use the
		// same distant silhouette that is visible in the water.
		const paint = (pipe: GPURenderPipeline, count: number) => {
			pass.setPipeline(pipe)
			if (near > 0) {
				pass.setIndexBuffer(this.cut.index, 'uint32')
				pass.drawIndexed(near * this.cut.corners)
			}
			if (count > near) {
				pass.setIndexBuffer(this.dim.index, 'uint32')
				pass.drawIndexed((count - near) * this.dim.corners, 1, near * this.dim.corners)
			}
		}
		paint(body, n)
		// Beyond the first row the silhouette itself is the edge, with no second coat of ink.
		Option.map(outline, pipe => paint(pipe, near))
		// Join all sixteen knots. The close figure has four more samples in between.
		pass.setPipeline(band)
		if (mode === 'paint') pass.draw(32, n * RIBBONS, 200)
		else pass.draw(12, n * RIBBONS, 300)
	}
}
