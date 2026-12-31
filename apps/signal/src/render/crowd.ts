// One transient row per fighter sharing a mesh. The very same row feeds
// paint, reflection, shadow, pen lines and the individual hit/sink draws.
import {Array, Option, Predicate} from 'effect'

import {bindPose} from './figure.ts'
import type {FigureLayouts, FigureSlot, Geometry} from './figure.ts'
import {Held} from './meter.ts'

import {BAND_WORDS, POINTS, POSE_WORDS, RIBBONS} from '#figure/pose.ts'

function allocate(device: GPUDevice, layouts: FigureLayouts, mesh: Geometry, texture: GPUTexture, count: number) {
	const poses = new Float32Array(count * POSE_WORDS)
	const ribbons = new Float32Array(count * BAND_WORDS)
	function buffer(size: number, usage: number) {
		return device.createBuffer({label: Held.Figure, size, usage: GPUBufferUsage.STORAGE + usage})
	}
	const live = buffer(poses.byteLength, GPUBufferUsage.COPY_DST)
	const bands = buffer(ribbons.byteLength, GPUBufferUsage.COPY_DST)
	const out = buffer(mesh.points * 20 * count, GPUBufferUsage.VERTEX)
	const groups = bindPose(device, layouts, live, bands, out, texture)
	return {
		count,
		depth: groups.depth,
		destroy() {
			live.destroy()
			bands.destroy()
			out.destroy()
		},
		out,
		paint: groups.paint,
		skin: groups.skin(mesh),
		write(members: readonly FigureSlot[]) {
			Array.forEach(members, (slot, i) => {
				poses.set(slot.pose.words, i * POSE_WORDS)
				ribbons.set(slot.pose.bandWords, i * BAND_WORDS)
			})
			poses[POINTS] = mesh.points
			poses[RIBBONS] = members[0]?.pose.ribbons ?? 0
			device.queue.writeBuffer(live, 0, poses, 0, POSE_WORDS * members.length)
			device.queue.writeBuffer(bands, 0, ribbons, 0, BAND_WORDS * members.length)
		}
	}
}

export type SkinRows = ReturnType<typeof allocate>

export class Crowd {
	readonly members = Array.empty<FigureSlot>()
	private rows = Option.none<SkinRows>()
	private readonly geometry: Geometry
	private readonly device: GPUDevice
	private readonly layouts: FigureLayouts
	private readonly texture: GPUTexture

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
	private resize(count: number) {
		this.destroy()
		const capacity = count < 4 ? count : Math.ceil(count / 4) * 4
		const rows = allocate(this.device, this.layouts, this.geometry, this.texture, capacity)
		this.rows = Option.some(rows)
		return rows
	}
	compute(pass: GPUComputePassEncoder) {
		const count = this.members.length
		const old = Option.getOrUndefined(this.rows)
		if (count === 0) {
			if (Predicate.isNotUndefined(old) && old.count > 3) this.destroy()
			return
		}
		const rows =
			Predicate.isNotUndefined(old) && count <= old.count && count * 2 >= old.count ? old : this.resize(count)
		Array.forEach(this.members, (slot, i) => slot.assign(this.rows, i))
		rows.write(this.members)
		pass.setBindGroup(0, rows.skin)
		pass.dispatchWorkgroups(Math.ceil(this.geometry.points / 64), count)
		this.members.length = 0
	}
}
