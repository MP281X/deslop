// Build the next shadow in quarters. Never sample half an old shadow and
// half a new one: swap the two depth maps and their projection together.
import {Number, Option, Record} from 'effect'

import {FRAME, projectMatrix} from './palette.ts'

import {clamp} from '#rules/math.ts'

const STILL = -2
const ALL = -1
// Four submissions fill one complete shadow, one packet out of four per submission.
const PARTS = 4

export type Anchor = readonly [number, number, number, number, number, number]

export type SunMaps = {
	readonly height: GPUTexture
	readonly nextHeight: GPUTexture
	readonly nextShade: GPUTexture
	readonly shade: GPUTexture
}
export class Sun {
	private readonly lit = new WeakSet<{readonly visible: boolean}>()
	private current: Anchor = [Infinity, 0, 0, 0, 0, 0]
	private revision = -1
	private pending = STILL
	private reset = false
	private again = false
	private swap = false
	readonly matrix = new Float32Array(16)
	readonly next = new Float32Array(FRAME)
	readonly group: GPUBindGroup
	private readonly queue: GPUQueue
	private readonly uniform: GPUBuffer
	private readonly maps: SunMaps
	centre: Anchor = this.current
	part = STILL
	constructor(device: GPUDevice, layout: GPUBindGroupLayout, uniform: GPUBuffer, maps: SunMaps) {
		this.maps = maps
		this.queue = device.queue
		this.uniform = uniform
		this.group = device.createBindGroup({entries: [{binding: 0, resource: {buffer: uniform}}], layout})
	}
	private start(place: Anchor, revision: number) {
		const [x, y, z, sx, sy, sz] = place
		this.centre = place
		this.pending = 0
		this.reset = this.revision !== revision || this.turned(place)
		this.revision = revision
		this.again = false
		projectMatrix({
			aspect: 1,
			eye: [x + sx * 110, y + sy * 110, z + sz * 110],
			fov: 0,
			out: this.matrix,
			pitch: -Math.asin(clamp(sy, -1, 1)),
			span: 29,
			yaw: Math.atan2(-sx, -sz)
		})
	}
	private turned(at: Anchor) {
		return Math.hypot(at[3] - this.current[3], at[4] - this.current[4], at[5] - this.current[5]) > 0.028
	}
	private publish(view: Float32Array, tiles: readonly {x: number}[]) {
		this.current = this.centre
		view.set(this.matrix)
		if (this.reset) for (const tile of tiles) tile.x = Infinity
		this.pending = STILL
	}
	begin(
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
		} else {
			if (this.pending === STILL && (this.again || (!this.swap && (d > 6 || this.turned(at))))) this.start(at, revision)
			this.part = this.pending
			if (this.pending >= 0) this.pending = Number.increment(this.pending)
		}
		return this.current
	}
	needsClear(sheet: {readonly clear: boolean}) {
		return sheet.clear || (this.reset && (this.swap || this.part === ALL))
	}
	get refresh() {
		return this.part === ALL || this.part === 0
	}
	get moved() {
		return this.swap || this.part === ALL
	}
	// Freeze tree LOD for all four pieces, even when a player crosses
	// the boundary between the close tree and its travelling shape.
	visible(run: {readonly visible: boolean}) {
		if (this.refresh) {
			if (run.visible) this.lit.add(run)
			else this.lit.delete(run)
		}
		return this.lit.has(run)
	}
	private turn(encoder: GPUCommandEncoder) {
		encoder.copyTextureToTexture({texture: this.maps.nextShade}, {texture: this.maps.shade}, [2048, 2048])
		encoder.copyTextureToTexture({texture: this.maps.nextHeight}, {texture: this.maps.height}, [1024, 1024])
	}
	draw(
		encoder: GPUCommandEncoder,
		frame: Float32Array,
		paint: (pass: GPURenderPassEncoder) => void,
		height: (pass: GPURenderPassEncoder) => void,
		stamps: Option.Option<{
			readonly height: () => GPURenderPassTimestampWrites
			readonly shade: () => GPURenderPassTimestampWrites
		}> = Option.none()
	) {
		if (this.swap) this.turn(encoder)
		if (this.part === STILL) return
		if (this.refresh) {
			const [x, y, z] = this.centre
			this.next.set(frame)
			this.next.set(this.matrix, 16)
			this.next[150] = y - 1.66
			this.next.set([x, y - 1.66, z], 204)
			this.queue.writeBuffer(this.uniform, 0, this.next)
		}
		const pass = encoder.beginRenderPass({
			colorAttachments: [],
			depthStencilAttachment: {
				depthClearValue: 1,
				depthLoadOp: this.refresh ? 'clear' : 'load',
				depthStoreOp: 'store',
				view: this.maps.nextShade.createView()
			},
			...Option.match(stamps, {onNone: Record.empty, onSome: one => ({timestampWrites: one.shade()})})
		})
		paint(pass)
		pass.end()
		if (this.refresh) {
			const contact = encoder.beginRenderPass({
				colorAttachments: [],
				depthStencilAttachment: {
					depthClearValue: 1,
					depthLoadOp: 'clear',
					depthStoreOp: 'store',
					view: this.maps.nextHeight.createView()
				},
				...Option.match(stamps, {onNone: Record.empty, onSome: one => ({timestampWrites: one.height()})})
			})
			height(contact)
			contact.end()
		}
		if (this.part === ALL) this.turn(encoder)
	}
}
