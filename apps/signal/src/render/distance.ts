// The distance is a painting. Everything beyond 100 m is painted once, a quarter turn at a time, each with one broken
// outline at the silhouettes, and laid back onto the same shapes. A fifth sheet takes the next quarter, a strip a
// picture, and is faded in; the sheet it replaces is the next free one. Steps are even in angle across, and grow away
// from the horizon up and down: that is where the haze and the small things are.
import {Array, Function, Number, Option, Record, pipe} from 'effect'

import {projectMatrix} from './palette.ts'

import {clamp, ease, f32, mostOf} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIZE = 1664
const HIGH = 656
// Half its height for half its width.
const TOP = 0.62
// Radians from the middle of a sheet to its side.
const REACH = 0.83
const STRIPS = 16
// Points painted beyond both sides of a strip.
const EDGE = 24
// Metres to the nearest thing in it.
const NEAR = 100
// A strip as it is painted, before it is laid into its sheet.
const DRAFT = {down: 1272, wide: 184} as const
// The numbers of the frame that hold every quarter's standing point.
const POINTS = {fading: 252, quarters: 268, size: 32} as const
// Which way each quarter looks.
const TURNS = [
	[0, 1],
	[1, 0],
	[0, -1],
	[-1, 0]
] as const
const WIDE = SIZE / STRIPS

// Whether a ball is to be painted.
export type FarSight = (x: number, y: number, z: number, radius: number) => boolean

export type FarPaint = (pass: GPURenderPassEncoder, group: GPUBindGroup, sees: FarSight, at: Vec3) => void

// Where a quarter was painted from, in what light, what stood there, and on which sheet.
type Quarter = {readonly at: Vec3; readonly light: readonly number[]; readonly sheet: number; readonly version: number}

// The quarter being painted, and the seconds in which it comes in.
type Coming = Quarter & {readonly nth: number; readonly time: number}

export type FarDrawing = {
	readonly encoder: GPUCommandEncoder
	readonly eye: Vec3
	readonly outlineStamp: Option.Option<() => GPURenderPassTimestampWrites>
	readonly paint: FarPaint
	readonly seconds: number
	readonly stripStamp: Option.Option<() => GPURenderPassTimestampWrites>
	// Changes with everything that stands there.
	readonly version: number
}

export type DistanceTools = {
	readonly bind: (frame: GPUBuffer, sheet: GPUTexture) => GPUBindGroup
	readonly device: GPUDevice
	readonly draftLayout: GPUBindGroupLayout
	readonly frame: Float32Array<ArrayBuffer>
	readonly outline: () => Option.Option<GPURenderPipeline>
	readonly own: (resource: GPUBuffer | GPUTexture) => void
}

export class Distance {
	readonly sheet: GPUTexture

	private readonly base = new Float32Array(16)
	private readonly blank: GPUTexture
	private readonly data: Float32Array<ArrayBuffer>
	private readonly depth: GPUTextureView
	private readonly draft: GPUTextureView
	private readonly draftGroup: GPUBindGroup
	private readonly raw: GPUBuffer
	private readonly tools: DistanceTools
	private readonly views: readonly GPUTextureView[]

	private coming: Option.Option<Coming> = Option.none()
	// How far it has come in, below 0 while it is painted.
	private fade = -1
	private free = 0
	private group: Option.Option<GPUBindGroup> = Option.none()
	private last = 0
	private quarters: readonly Option.Option<Quarter>[] = Array.map(TURNS, () => Option.none())
	// Its strips so far.
	private step = 0

	constructor(tools: DistanceTools) {
		this.tools = tools
		const usage = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		this.sheet = tools.device.createTexture({format: 'rgba8unorm', label: 'distance', size: [SIZE, HIGH, 5], usage})
		const size = [DRAFT.wide, DRAFT.down]
		const draft = tools.device.createTexture({format: 'rgba8unorm', label: 'distance draft', size, usage})
		const depth = tools.device.createTexture({
			format: 'depth24plus',
			label: 'distance depth',
			size,
			usage: GPUTextureUsage.RENDER_ATTACHMENT
		})
		this.blank = tools.device.createTexture({
			format: 'rgba8unorm',
			size: [1, 1, 2],
			usage: GPUTextureUsage.TEXTURE_BINDING
		})
		this.data = new Float32Array(tools.frame.length)
		this.raw = tools.device.createBuffer({
			size: tools.frame.byteLength,
			usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
		})
		for (const made of [this.sheet, draft, depth, this.blank, this.raw]) tools.own(made)
		this.draft = draft.createView()
		this.depth = depth.createView()
		this.views = Array.makeBy(5, layer =>
			this.sheet.createView({arrayLayerCount: 1, baseArrayLayer: layer, dimension: '2d'})
		)
		this.draftGroup = tools.device.createBindGroup({
			entries: [{binding: 0, resource: this.draft}],
			layout: tools.draftLayout
		})
	}

	// Once the other pictures it reads are there.
	bind() {
		this.group = Option.some(this.tools.bind(this.raw, this.blank))
	}

	// Height of the sun first, then night and what else the light is made of.
	private get light() {
		return Array.fromIterable(this.tools.frame.subarray(58, 63))
	}

	// How far what was painted is from what there is now; above 1 it is painted anew. Unseen, it may wait.
	private need(quarter: Quarter, nth: number, drawing: FarDrawing) {
		const apart = Array.map(this.light, (now, index) => now - (quarter.light[index] ?? 0))
		const turned = Math.hypot(...Array.drop(apart, 2)) + Math.abs(apart[0] ?? 0) + Math.abs(apart[1] ?? 0)
		const gone = Math.hypot(
			drawing.eye[0] - quarter.at[0],
			drawing.eye[1] - quarter.at[1],
			drawing.eye[2] - quarter.at[2]
		)
		const worst = mostOf([gone / 8, turned / 0.035, drawing.version === quarter.version ? 0 : 1.01 / 0.35])
		const x = f32(this.tools.frame, 3)
		const z = f32(this.tools.frame, 11)
		return (TURNS[nth]?.[0] ?? 0) * x + (TURNS[nth]?.[1] ?? 0) * z > 0.2 * Math.hypot(x, z) ? worst : worst * 0.35
	}

	private choose(drawing: FarDrawing) {
		pipe(
			this.quarters,
			Array.map((quarter, nth) => ({
				need: Option.match(quarter, {onNone: Function.constant(1e6), onSome: one => this.need(one, nth, drawing)}),
				nth
			})),
			Array.reduce({need: 1, nth: -1}, (best, one) => (one.need > best.need ? one : best)),
			Option.liftPredicate(best => best.nth >= 0),
			Option.map(best => {
				this.fade = -1
				this.step = 0
				this.coming = Option.some({
					at: drawing.eye,
					light: this.light,
					nth: best.nth,
					sheet: this.free,
					time: best.need > 3 ? 0.3 : 0.7,
					version: drawing.version
				})
			})
		)
	}

	// One strip: its shapes into the draft, then their outline into the sheet.
	private paint(coming: Coming, group: GPUBindGroup, drawing: FarDrawing) {
		const margin = (2 * EDGE * REACH) / SIZE
		const from = Math.tan(Number.decrement((this.step / STRIPS) * 2) * REACH - margin)
		const to = Math.tan(Number.decrement((Number.increment(this.step) / STRIPS) * 2) * REACH + margin)
		const middle = (from + to) / 2
		const half = (to - from) / 2
		this.data.set(this.tools.frame)
		projectMatrix({
			aspect: 1 / TOP,
			eye: coming.at,
			fov: 2 * Math.atan(TOP),
			inv: this.data.subarray(32, 48),
			out: this.base,
			pitch: 0,
			yaw: (coming.nth * Math.PI) / 2
		})
		this.data.set(this.base)
		for (const j of [0, 4, 8, 12]) {
			this.data[j] = (f32(this.base, j) - middle * f32(this.base, j + 3)) / half
		}
		this.data.set(coming.at, 48)
		this.data.set([DRAFT.wide, DRAFT.down, 1, 0, 1], 52)
		this.data.set([middle, half, SIZE, HIGH], POINTS.fading)
		this.tools.device.queue.writeBuffer(this.raw, 0, this.data)
		const pass = drawing.encoder.beginRenderPass({
			colorAttachments: [{clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store', view: this.draft}],
			depthStencilAttachment: {depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard', view: this.depth},
			...Option.match(drawing.stripStamp, {onNone: Record.empty, onSome: stamp => ({timestampWrites: stamp()})})
		})
		drawing.paint(pass, group, this.sight(coming.at, middle, half), coming.at)
		pass.end()
		this.outline(coming, group, drawing)
		this.step = Number.increment(this.step)
		if (this.step === STRIPS) this.fade = 0
	}

	// What stands in one strip, and not too near.
	private sight(at: Vec3, middle: number, half: number) {
		const view = this.base
		return (x: number, y: number, z: number, radius: number) => {
			const dx = x - at[0]
			const dy = y - at[1]
			const dz = z - at[2]
			if (Math.hypot(dx, dy, dz) + radius < NEAR) return false
			const deep = f32(view, 3) * dx + f32(view, 7) * dy + f32(view, 11) * dz
			return (
				deep + radius > 1 &&
				Math.abs(f32(view, 0) * dx + f32(view, 8) * dz - middle * deep) <
					half * Number.max(0, deep) + Math.hypot(1, Math.abs(middle) + half) * radius &&
				Math.abs(f32(view, 5) * dy) < deep + 1.95 * radius
			)
		}
	}

	private outline(coming: Coming, group: GPUBindGroup, drawing: FarDrawing) {
		pipe(
			this.views,
			Array.get(coming.sheet),
			Option.zipWith(this.tools.outline(), (view, pipeline) => {
				const pass = drawing.encoder.beginRenderPass({
					colorAttachments: [
						{clearValue: [0, 0, 0, 0], loadOp: this.step === 0 ? 'clear' : 'load', storeOp: 'store', view}
					],
					...Option.match(drawing.outlineStamp, {onNone: Record.empty, onSome: stamp => ({timestampWrites: stamp()})})
				})
				pass.setScissorRect(this.step * WIDE, 0, WIDE, HIGH)
				pass.setPipeline(pipeline)
				pass.setBindGroup(0, group)
				pass.setBindGroup(1, this.draftGroup)
				pass.draw(3)
				pass.end()
			})
		)
	}

	private settle(coming: Coming) {
		this.free = pipe(
			Array.get(this.quarters, coming.nth),
			Option.flatten,
			Option.match({onNone: () => Number.increment(coming.sheet), onSome: old => old.sheet})
		)
		this.quarters = Array.map(this.quarters, (quarter, nth) => (nth === coming.nth ? Option.some(coming) : quarter))
		this.coming = Option.none()
	}

	// One strip per picture, including the first time a quarter is filled.
	draw(drawing: FarDrawing) {
		const passed = clamp(drawing.seconds - this.last, 0, 0.05)
		this.last = drawing.seconds
		Option.map(this.coming, coming => {
			if (this.fade < 0) return
			this.fade += passed / coming.time
			if (this.fade >= 1) this.settle(coming)
		})
		if (Option.isNone(this.coming)) this.choose(drawing)
		Option.zipWith(this.coming, this.group, (coming, group) => {
			if (this.fade < 0) this.paint(coming, group, drawing)
			// When there was no previous sheet there is nothing to fade from.
			if (this.fade === 0 && Option.isNone(this.quarters[coming.nth] ?? Option.none())) this.settle(coming)
		})
	}

	// For the shaders: each quarter's standing point and sheet, -1 for none, and the same for the one that is coming in,
	// with which it is and its share.
	put(buffer: GPUBuffer) {
		Array.forEach(this.quarters, (quarter, nth) => {
			this.tools.frame.set(
				Option.match(quarter, {onNone: () => [0, 0, 0, -1], onSome: one => [...one.at, one.sheet]}),
				POINTS.quarters + 4 * nth
			)
		})
		this.tools.frame.set(
			Option.match(this.coming, {
				onNone: () => [0, 0, 0, -1, 0, 0, 1, 0],
				onSome: one => [...one.at, one.sheet, one.nth, ease(this.fade), 1, 0]
			}),
			POINTS.fading
		)
		this.tools.device.queue.writeBuffer(buffer, POINTS.fading * 4, this.tools.frame, POINTS.fading, POINTS.size)
	}
}
