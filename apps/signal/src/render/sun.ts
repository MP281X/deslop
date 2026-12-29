// Build 2-cascade sun shadows incrementally: 58 m crisp near cascade in quarters + 220 m far cascade in eighths.
// Never sample half an old shadow and half a new one: swap each depth map and its projection together.
import {Number} from 'effect'

import {FRAME, projectMatrix} from './palette.ts'

import {clamp} from '#rules/math.ts'

const STILL = -2
const ALL = -1
// Four submissions fill one complete near shadow, one packet out of four per submission.
const PARTS = 4
// Eight submissions fill one complete far cascade shadow (220 m), amortized lightly across frames.
const FAR_PARTS = 8
export const NEAR_SPAN = 29
export const FAR_SPAN = 110
export const FAR_DEPTH = 380

export type Anchor = readonly [number, number, number, number, number, number]

export type SunMaps = {
	readonly farShade: GPUTexture
	readonly height: GPUTexture
	readonly nextFarShade: GPUTexture
	readonly nextHeight: GPUTexture
	readonly nextShade: GPUTexture
	readonly shade: GPUTexture
}

function sunTurned(at: Anchor, from: Anchor) {
	return Math.hypot(at[3] - from[3], at[4] - from[4], at[5] - from[5]) > 0.028
}

function runDepthPass(options: {
	readonly clear: boolean
	readonly encoder: GPUCommandEncoder
	readonly paint: (pass: GPURenderPassEncoder) => void
	readonly texture: GPUTexture
}) {
	const pass = options.encoder.beginRenderPass({
		colorAttachments: [],
		depthStencilAttachment: {
			depthClearValue: 1,
			depthLoadOp: options.clear ? 'clear' : 'load',
			depthStoreOp: 'store',
			view: options.texture.createView()
		}
	})
	options.paint(pass)
	pass.end()
}

export class Sun {
	private readonly lit = new WeakSet<{readonly visible: boolean}>()
	private readonly farLit = new WeakSet<{readonly visible: boolean}>()
	private current: Anchor = [Infinity, 0, 0, 0, 0, 0]
	private farCurrent: Anchor = [Infinity, 0, 0, 0, 0, 0]
	private revision = -1
	private farRevision = -1
	private pending = STILL
	private farPending = STILL
	private reset = false
	private again = false
	private farAgain = false
	private swap = false
	private farSwap = false
	readonly matrix = new Float32Array(16)
	readonly farMatrix = new Float32Array(16)
	readonly next = new Float32Array(FRAME)
	readonly farNext = new Float32Array(FRAME)
	readonly group: GPUBindGroup
	readonly farGroup: GPUBindGroup
	private readonly queue: GPUQueue
	private readonly uniform: GPUBuffer
	private readonly farUniform: GPUBuffer
	private readonly maps: SunMaps
	centre: Anchor = this.current
	farCentre: Anchor = this.farCurrent
	part = STILL
	farPart = STILL

	constructor(device: GPUDevice, layout: GPUBindGroupLayout, uniform: GPUBuffer, farUniform: GPUBuffer, maps: SunMaps) {
		this.maps = maps
		this.queue = device.queue
		this.uniform = uniform
		this.farUniform = farUniform
		this.group = device.createBindGroup({entries: [{binding: 0, resource: {buffer: uniform}}], layout})
		this.farGroup = device.createBindGroup({entries: [{binding: 0, resource: {buffer: farUniform}}], layout})
	}

	private start(place: Anchor, revision: number) {
		const [x, y, z, sx, sy, sz] = place
		this.centre = place
		this.pending = 0
		this.reset = this.revision !== revision || sunTurned(place, this.current)
		this.revision = revision
		this.again = false
		projectMatrix({
			aspect: 1,
			depth: 220,
			eye: [x + sx * 110, y + sy * 110, z + sz * 110],
			fov: 0,
			out: this.matrix,
			pitch: -Math.asin(clamp(sy, -1, 1)),
			span: NEAR_SPAN,
			yaw: Math.atan2(-sx, -sz)
		})
	}

	private startFar(place: Anchor, revision: number) {
		const [x, y, z, sx, sy, sz] = place
		this.farCentre = place
		this.farPending = 0
		this.farRevision = revision
		this.farAgain = false
		projectMatrix({
			aspect: 1,
			depth: FAR_DEPTH,
			eye: [x + sx * 190, y + sy * 190, z + sz * 190],
			fov: 0,
			out: this.farMatrix,
			pitch: -Math.asin(clamp(sy, -1, 1)),
			span: FAR_SPAN,
			yaw: Math.atan2(-sx, -sz)
		})
	}

	private publish(view: Float32Array, tiles: readonly {x: number}[]) {
		this.current = this.centre
		view.set(this.matrix)
		if (this.reset) for (const tile of tiles) tile.x = Infinity
		this.pending = STILL
	}

	private publishFar(farView: Float32Array) {
		this.farCurrent = this.farCentre
		farView.set(this.farMatrix)
		this.farPending = STILL
	}

	private beginNear(
		at: Anchor,
		revision: number,
		options: {readonly door: boolean},
		view: Float32Array,
		tiles: readonly {x: number}[]
	) {
		const d = Math.hypot(at[0] - this.current[0], at[1] - this.current[1], at[2] - this.current[2])
		this.swap = this.pending === PARTS && d <= 12
		if (this.swap) this.publish(view, tiles)
		this.again ||= options.door || this.revision !== revision
		if (d > 12) {
			this.start(at, revision)
			this.publish(view, tiles)
			this.part = ALL
			return
		}
		if (this.pending === STILL && (this.again || (!this.swap && (d > 6 || sunTurned(at, this.current))))) {
			this.start(at, revision)
		}
		this.part = this.pending
		if (this.pending >= 0) this.pending = Number.increment(this.pending)
	}

	private beginFar(at: Anchor, revision: number, farView: Float32Array) {
		const farD = Math.hypot(at[0] - this.farCurrent[0], at[1] - this.farCurrent[1], at[2] - this.farCurrent[2])
		this.farSwap = this.farPending === FAR_PARTS && farD <= 45
		if (this.farSwap) this.publishFar(farView)
		this.farAgain ||= this.farRevision !== revision
		if (farD > 45) {
			this.startFar(at, revision)
			this.publishFar(farView)
			this.farPart = ALL
			return
		}
		if (this.part !== STILL) {
			this.farPart = STILL
			return
		}
		if (
			this.farPending === STILL &&
			(this.farAgain || (!this.farSwap && (farD > 22 || sunTurned(at, this.farCurrent))))
		) {
			this.startFar(at, revision)
		}
		this.farPart = this.farPending
		if (this.farPending >= 0) this.farPending = Number.increment(this.farPending)
	}

	begin(
		at: Anchor,
		revision: number,
		options: {readonly door: boolean},
		view: Float32Array,
		farView: Float32Array,
		tiles: readonly {x: number}[]
	) {
		this.beginNear(at, revision, options, view, tiles)
		this.beginFar(at, revision, farView)
		return this.current
	}

	needsClear(sheet: {readonly clear: boolean}) {
		return sheet.clear || (this.reset && (this.swap || this.part === ALL))
	}

	get refresh() {
		return this.part === ALL || this.part === 0
	}

	get farRefresh() {
		return this.farPart === ALL || this.farPart === 0
	}

	// Freeze tree/terrain LOD across all four near passes and eight far passes.
	visible(run: {readonly visible: boolean}) {
		if (this.refresh) {
			if (run.visible) this.lit.add(run)
			else this.lit.delete(run)
		}
		return this.lit.has(run)
	}

	farVisible(run: {readonly visible: boolean}) {
		if (this.farRefresh) {
			if (run.visible) this.farLit.add(run)
			else this.farLit.delete(run)
		}
		return this.farLit.has(run)
	}

	visibleFor(phase: number, run: {readonly visible: boolean}) {
		if (phase === 1) return this.visible(run)
		if (phase === 7) return this.farVisible(run)
		return run.visible
	}

	private turn(encoder: GPUCommandEncoder) {
		encoder.copyTextureToTexture({texture: this.maps.nextShade}, {texture: this.maps.shade}, [2048, 2048])
		encoder.copyTextureToTexture({texture: this.maps.nextHeight}, {texture: this.maps.height}, [1024, 1024])
	}

	private turnFar(encoder: GPUCommandEncoder) {
		encoder.copyTextureToTexture({texture: this.maps.nextFarShade}, {texture: this.maps.farShade}, [1024, 1024])
	}

	private uploadUniform(
		target: Float32Array,
		buffer: GPUBuffer,
		frame: Float32Array,
		centre: Anchor,
		matrix: Float32Array
	) {
		const [x, y, z] = centre
		target.set(frame)
		target.set(matrix, 16)
		target.set([y - 1.66], 150)
		target.set([x, y - 1.66, z], 204)
		this.queue.writeBuffer(buffer, 0, target)
	}

	draw(
		encoder: GPUCommandEncoder,
		frame: Float32Array,
		paint: (pass: GPURenderPassEncoder) => void,
		farPaint: (pass: GPURenderPassEncoder) => void,
		height: (pass: GPURenderPassEncoder) => void
	) {
		if (this.swap) this.turn(encoder)
		if (this.farSwap) this.turnFar(encoder)
		if (this.part !== STILL) {
			if (this.refresh) this.uploadUniform(this.next, this.uniform, frame, this.centre, this.matrix)
			runDepthPass({clear: this.refresh, encoder, paint, texture: this.maps.nextShade})
			if (this.refresh) runDepthPass({clear: true, encoder, paint: height, texture: this.maps.nextHeight})
			if (this.part === ALL) this.turn(encoder)
		}
		if (this.farPart !== STILL) {
			if (this.farRefresh) this.uploadUniform(this.farNext, this.farUniform, frame, this.farCentre, this.farMatrix)
			runDepthPass({clear: this.farRefresh, encoder, paint: farPaint, texture: this.maps.nextFarShade})
			if (this.farPart === ALL) this.turnFar(encoder)
		}
	}
}
