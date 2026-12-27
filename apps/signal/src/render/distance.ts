// The distance is a painting. Everything beyond 100 m is painted once round a standing point into four pictures of a
// quarter turn each, with one broken outline at the silhouettes, and laid back onto the same shapes. A second set is
// painted a step a picture while he walks, and then faded in.
import {Array, Number, Option, Predicate} from 'effect'

import {projectMatrix} from './palette.ts'

import {atNum, clamp, ease, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIZE = 2048
// Half its height for half its width.
const TOP = 0.62
// Each quarter is painted in strips, first the shapes, then their outline.
const STRIPS = 4
// Metres to the nearest thing in it.
const NEAR = 100
// Metres after which it is painted anew.
const STALE = 8
// Seconds in which the new set comes in.
const FADE = 0.7
// The numbers of the frame that hold both standing points.
const POINTS = {from: 252, size: 8} as const
const HIGH = 8 * Number.round((SIZE * TOP) / 8, 0)
const WIDE = SIZE / STRIPS
const STEPS = 4 * 2 * STRIPS

// Whether a ball is to be painted.
export type FarSight = (x: number, y: number, z: number, radius: number) => boolean

export type FarPaint = (pass: GPURenderPassEncoder, group: GPUBindGroup, sees: FarSight) => void

type Point = {at: Vec3; share: number}

export type FarDrawing = {
	readonly encoder: GPUCommandEncoder
	readonly eye: Vec3
	readonly paint: FarPaint
	readonly seconds: number
	// Changes with everything that stands there.
	readonly version: number
}

export type DistanceTools = {
	readonly bind: (frame: GPUBuffer, sheet: GPUTexture) => GPUBindGroup
	readonly device: GPUDevice
	readonly draftLayout: GPUBindGroupLayout
	readonly frame: Float32Array<ArrayBuffer>
	readonly outline: GPURenderPipeline
	readonly own: (resource: GPUBuffer | GPUTexture) => void
}

export class Distance {
	readonly sheet: GPUTexture

	private readonly blank: GPUTexture
	private readonly depth: GPUTexture
	private readonly draft: GPUTexture
	private readonly draftGroup: GPUBindGroup
	private readonly faces: readonly {readonly data: Float32Array<ArrayBuffer>; readonly raw: GPUBuffer}[]
	private readonly tools: DistanceTools
	private readonly views: readonly GPUTextureView[]
	private groups: readonly GPUBindGroup[] = []

	// The two sets, which of them is in view, the step of the other one being painted, and how far it has come in.
	private readonly points: readonly [Point, Point] = [
		{at: [0, 0, 0], share: 0},
		{at: [0, 0, 0], share: 0}
	]
	private front = 0
	private step = -1
	private fade = -1
	private last = 0
	private light: Option.Option<readonly number[]> = Option.none()
	private seen = -1

	constructor(tools: DistanceTools) {
		const usage = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		this.tools = tools
		this.sheet = tools.device.createTexture({format: 'rgba8unorm', label: 'distance', size: [SIZE, HIGH, 8], usage})
		this.draft = tools.device.createTexture({format: 'rgba8unorm', label: 'distance draft', size: [SIZE, HIGH], usage})
		this.depth = tools.device.createTexture({
			format: 'depth24plus',
			label: 'distance depth',
			size: [SIZE, HIGH],
			usage: GPUTextureUsage.RENDER_ATTACHMENT
		})
		this.blank = tools.device.createTexture({
			format: 'rgba8unorm',
			size: [1, 1, 2],
			usage: GPUTextureUsage.TEXTURE_BINDING
		})
		for (const texture of [this.sheet, this.draft, this.depth, this.blank]) tools.own(texture)
		this.views = Array.makeBy(8, layer =>
			this.sheet.createView({arrayLayerCount: 1, baseArrayLayer: layer, dimension: '2d'})
		)
		this.faces = Array.makeBy(4, () => {
			const raw = tools.device.createBuffer({
				size: tools.frame.byteLength,
				usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
			})
			tools.own(raw)
			return {data: new Float32Array(tools.frame.length), raw}
		})
		this.draftGroup = tools.device.createBindGroup({
			entries: [{binding: 0, resource: this.draft.createView()}],
			layout: tools.draftLayout
		})
	}

	// Once the other pictures it reads are there.
	bind() {
		this.groups = Array.map(this.faces, face => this.tools.bind(face.raw, this.blank))
	}

	private get back() {
		return 1 - this.front
	}

	private point(index: number) {
		return index === 0 ? this.points[0] : this.points[1]
	}

	private get sun() {
		return Array.fromIterable(this.tools.frame.subarray(58, 63))
	}

	private begin(eye: Vec3, version: number) {
		const point = this.point(this.back)
		point.at = eye
		point.share = 0
		this.light = Option.some(this.sun)
		this.seen = version
		Array.forEach(this.faces, (face, index) => {
			face.data.set(this.tools.frame)
			projectMatrix({
				aspect: 1 / TOP,
				eye,
				fov: 2 * Math.atan(TOP),
				inv: face.data.subarray(32, 48),
				out: face.data.subarray(0, 16),
				pitch: 0,
				yaw: (index * Math.PI) / 2
			})
			face.data.set(eye, 48)
			face.data.set([SIZE, HIGH, 1, 0, 1], 52)
			this.tools.device.queue.writeBuffer(face.raw, 0, face.data)
		})
		this.step = 0
	}

	private advance(encoder: GPUCommandEncoder, paint: FarPaint) {
		const quarter = Math.floor(this.step / (2 * STRIPS))
		const part = this.step % (2 * STRIPS)
		const group = this.groups[quarter]
		if (Predicate.isNotUndefined(group)) {
			if (part < STRIPS) this.shapes(encoder, paint, {group, quarter, strip: part})
			else this.lines(encoder, {group, quarter, strip: part - STRIPS})
		}
		this.step = Number.increment(this.step)
		if (this.step < STEPS) return
		this.step = -1
		this.fade = 0
		this.point(this.back).share = 1
	}

	private shapes(
		encoder: GPUCommandEncoder,
		paint: FarPaint,
		place: {readonly group: GPUBindGroup; readonly quarter: number; readonly strip: number}
	) {
		const pass = encoder.beginRenderPass({
			colorAttachments: [
				{
					clearValue: [0, 0, 0, 0],
					loadOp: place.strip === 0 ? 'clear' : 'load',
					storeOp: 'store',
					view: this.draft.createView()
				}
			],
			depthStencilAttachment: {
				depthClearValue: 1,
				depthLoadOp: 'clear',
				depthStoreOp: 'discard',
				view: this.depth.createView()
			}
		})
		pass.setScissorRect(place.strip * WIDE, 0, WIDE, HIGH)
		paint(pass, place.group, this.sight(place.quarter, Number.decrement(((place.strip + 0.5) * 2) / STRIPS)))
		pass.end()
	}

	// What stands in one strip of a quarter, and not too near.
	private sight(quarter: number, middle: number) {
		const [x, y, z] = this.point(this.back).at
		const view = this.faces[quarter]?.data ?? this.tools.frame
		return (ox: number, oy: number, oz: number, radius: number) => {
			const dx = ox - x
			const dy = oy - y
			const dz = oz - z
			if (Math.hypot(dx, dy, dz) + radius < NEAR) return false
			const deep = atNum(view, 3) * dx + atNum(view, 7) * dy + atNum(view, 11) * dz
			return (
				deep + radius > 1 &&
				Math.abs(atNum(view, 0) * dx + atNum(view, 8) * dz - middle * deep) <
					Number.max(0, deep) / STRIPS + 2 * radius &&
				Math.abs(atNum(view, 5) * dy) < deep + 1.95 * radius
			)
		}
	}

	private lines(
		encoder: GPUCommandEncoder,
		place: {readonly group: GPUBindGroup; readonly quarter: number; readonly strip: number}
	) {
		const view = this.views[this.back * 4 + place.quarter]
		if (Predicate.isUndefined(view)) return
		const pass = encoder.beginRenderPass({
			colorAttachments: [
				{clearValue: [0, 0, 0, 0], loadOp: place.strip === 0 ? 'clear' : 'load', storeOp: 'store', view}
			]
		})
		pass.setScissorRect(place.strip * WIDE, 0, WIDE, HIGH)
		pass.setPipeline(this.tools.outline)
		pass.setBindGroup(0, place.group)
		pass.setBindGroup(1, this.draftGroup)
		pass.draw(3)
		pass.end()
	}

	private turned() {
		return Option.exists(this.light, before => {
			const apart = Array.map(this.sun, (now, index) => now - atNum(before, index))
			return Math.hypot(...Array.drop(apart, 2)) + Math.abs(atNum(apart, 0)) + Math.abs(atNum(apart, 1)) > 0.035
		})
	}

	private swap() {
		this.point(this.front).share = 0
		this.front = this.back
		this.fade = -1
	}

	// One step a picture; all of it before the first is shown.
	draw(drawing: FarDrawing) {
		const first = this.seen < 0
		const passed = clamp(drawing.seconds - this.last, 0, 0.05)
		this.last = drawing.seconds
		if (this.fade >= 0) this.fade += passed / FADE
		if (this.fade >= 1) this.swap()
		if (this.step < 0 && this.fade < 0 && this.isOld(drawing)) this.begin(drawing.eye, drawing.version)
		forRange(0, first ? STEPS : 1, () => {
			if (this.step >= 0) this.advance(drawing.encoder, drawing.paint)
		})
		if (first) this.swap()
	}

	private isOld(drawing: FarDrawing) {
		const point = this.point(this.front)
		const far = Math.hypot(drawing.eye[0] - point.at[0], drawing.eye[1] - point.at[1], drawing.eye[2] - point.at[2])
		return point.share === 0 || drawing.version !== this.seen || far > STALE || this.turned()
	}

	// Both standing points for the shaders. The last number is -1 for none, else its share and twice its set.
	put(buffer: GPUBuffer) {
		const share = this.fade < 0 ? 0 : ease(this.fade)
		const frame = this.tools.frame
		const front = this.point(this.front)
		frame.set([...front.at, front.share > 0 ? Number.increment(this.front * 2 - share) : -1], POINTS.from)
		frame.set([...this.point(this.back).at, this.fade >= 0 ? this.back * 2 + share : -1], POINTS.from + 4)
		this.tools.device.queue.writeBuffer(buffer, POINTS.from * 4, frame, POINTS.from, POINTS.size)
	}
}
