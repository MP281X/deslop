// One transient row per fighter sharing a mesh. The very same row feeds
// paint, reflection, shadow, pen lines and the individual hit/sink draws.
import {Array, Number, Option, pipe} from 'effect'

import type {FigureSlot, Geometry} from './figure.ts'
import {Held} from './meter.ts'

import {BAND_WORDS, POINTS, POSE_WORDS, RIBBONS} from '#figure/pose.ts'

export type FigureLayouts = {
	readonly depth: GPUBindGroupLayout
	readonly paint: GPUBindGroupLayout
	readonly sampler: GPUSampler
	readonly skin: GPUBindGroupLayout
}

export class SkinRows {
	readonly count: number
	readonly depth: GPUBindGroup
	readonly out: GPUBuffer
	readonly paint: GPUBindGroup
	readonly skin: GPUBindGroup
	private readonly bands: GPUBuffer
	private readonly device: GPUDevice
	private readonly live: GPUBuffer
	private readonly poses: Float32Array<ArrayBuffer>
	private readonly ribbons: Float32Array<ArrayBuffer>

	constructor(crowd: Crowd, count: number) {
		this.count = count
		this.device = crowd.device
		this.poses = new Float32Array(count * POSE_WORDS)
		this.ribbons = new Float32Array(count * BAND_WORDS)
		this.live = this.buffer(this.poses.byteLength, GPUBufferUsage.COPY_DST)
		this.bands = this.buffer(this.ribbons.byteLength, GPUBufferUsage.COPY_DST)
		this.out = this.buffer(crowd.geometry.points * 20 * count, GPUBufferUsage.VERTEX)
		const pose = [
			{binding: 0, resource: {buffer: this.live}},
			{binding: 1, resource: {buffer: this.bands}},
			{binding: 4, resource: {buffer: this.out}}
		]
		this.depth = this.device.createBindGroup({entries: pose, layout: crowd.layouts.depth})
		this.paint = this.device.createBindGroup({
			entries: [
				...pose,
				{binding: 2, resource: crowd.texture.createView()},
				{binding: 3, resource: crowd.layouts.sampler}
			],
			layout: crowd.layouts.paint
		})
		this.skin = this.device.createBindGroup({
			entries: [
				{binding: 0, resource: {buffer: crowd.geometry.verts}},
				{binding: 1, resource: {buffer: this.live}},
				{binding: 2, resource: {buffer: this.out}}
			],
			layout: crowd.layouts.skin
		})
	}

	private buffer(size: number, usage: number) {
		return this.device.createBuffer({label: Held.Figure, size, usage: GPUBufferUsage.STORAGE + usage})
	}

	destroy() {
		for (const buffer of [this.live, this.bands, this.out]) buffer.destroy()
	}

	write(members: readonly FigureSlot[], points: number) {
		Array.forEach(members, (slot, i) => {
			this.poses.set(slot.pose.words, i * POSE_WORDS)
			this.ribbons.set(slot.pose.bandWords, i * BAND_WORDS)
		})
		this.poses[POINTS] = points
		this.poses[RIBBONS] = members[0]?.pose.ribbons ?? 0
		this.device.queue.writeBuffer(this.live, 0, this.poses, 0, POSE_WORDS * members.length)
		this.device.queue.writeBuffer(this.bands, 0, this.ribbons, 0, BAND_WORDS * members.length)
	}
}

export class Crowd {
	readonly members = Array.empty<FigureSlot>()
	readonly device: GPUDevice
	readonly geometry: Geometry
	readonly layouts: FigureLayouts
	readonly texture: GPUTexture
	private rows = Option.none<SkinRows>()

	constructor(device: GPUDevice, layouts: FigureLayouts, geometry: Geometry, texture: GPUTexture) {
		this.device = device
		this.layouts = layouts
		this.geometry = geometry
		this.texture = texture
	}
	destroy() {
		Option.map(this.rows, rows => rows.destroy())
		this.rows = Option.none()
	}
	// Rows for that many: those there are, unless they are too few or more than twice as many.
	private rowsFor(count: number) {
		return pipe(
			this.rows,
			Option.filter(rows => Number.between(count, {maximum: rows.count, minimum: rows.count / 2})),
			Option.getOrElse(() => {
				this.destroy()
				return new SkinRows(this, count < 4 ? count : Math.ceil(count / 4) * 4)
			})
		)
	}
	compute(pass: GPUComputePassEncoder) {
		const count = this.members.length
		if (count === 0) {
			if (Option.exists(this.rows, rows => rows.count > 3)) this.destroy()
			return
		}
		const rows = this.rowsFor(count)
		this.rows = Option.some(rows)
		Array.forEach(this.members, (slot, i) => slot.assign(this.rows, i))
		rows.write(this.members, this.geometry.points)
		pass.setBindGroup(0, rows.skin)
		pass.dispatchWorkgroups(Math.ceil(this.geometry.points / 64), count)
		this.members.length = 0
	}
}
