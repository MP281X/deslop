// What the sun does not reach, in two maps: one of all that stands still, drawn again only when it must be, and one of
// the fighters for each picture.
import type {CastRenderer} from './cast.ts'
import type {Frame} from './frame.ts'
import {FRAME, projectSun} from './frame.ts'
import type {hourOf} from './hour.ts'
import {Held} from './meter.ts'
import type {Passes} from './passes.ts'
import {Receivers} from './receivers.ts'
import type {Scenery} from './scenery.ts'

import {f32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How this picture is seen.
export type Look = {readonly angle: number; readonly aspect: number; readonly eye: Vec3; readonly sink: number}

// The numbers of one picture, by name and as they go to the chip.
export type Picture = {readonly frame: Frame; readonly words: Float32Array<ArrayBuffer>}

function nearest(x: number) {
	return Math.floor(x / 8 + 0.5) * 8
}

// All of it anew, and nothing but how far the sun reaches.
function onto(map: GPUTexture) {
	return {
		colorAttachments: [],
		depthStencilAttachment: {depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store', view: map.createView()}
	} satisfies GPURenderPassDescriptor
}

export class Sunlight {
	readonly still: GPUTexture
	readonly moving: GPUTexture
	private readonly queue: GPUQueue
	private readonly receivers = new Receivers()
	// The picture's numbers as they were when the map was turned.
	private readonly snapshot: GPUBuffer
	private readonly group: GPUBindGroup
	private middle: Vec3 = [0, 0, 0]
	private night = -1
	private cove = false
	private turned = false

	constructor(device: GPUDevice, layout: GPUBindGroupLayout) {
		function map() {
			return device.createTexture({
				format: 'depth16unorm',
				label: Held.Shadow,
				size: [2048, 2048],
				usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
			})
		}
		this.queue = device.queue
		this.still = map()
		this.moving = map()
		this.snapshot = device.createBuffer({
			size: FRAME.words * 4,
			usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
		})
		this.group = device.createBindGroup({entries: [{binding: 0, resource: {buffer: this.snapshot}}], layout})
	}

	// Its square goes along with him in steps. A turn of the camera alone must not change which part of a board receives a
	// shadow texel.
	aim(frame: Frame, look: Look, hour: ReturnType<typeof hourOf>) {
		const [x, y, z] = look.eye
		const [mx, my, mz] = this.middle
		this.turned = this.night !== hour.night || Math.abs(x - mx) > 9 || Math.abs(z - mz) > 9 || Math.abs(y - my) > 12
		if (!this.turned) return
		this.night = hour.night
		this.middle = [nearest(x), nearest(y), nearest(z)]
		projectSun({
			eye: [
				this.middle[0] + f32(frame.sun, 0) * 110,
				this.middle[1] + f32(frame.sun, 1) * 110,
				this.middle[2] + f32(frame.sun, 2) * 110
			],
			out: frame.lightVP,
			pitch: -hour.sun[1],
			span: 29,
			yaw: hour.sun[0] + Math.PI
		})
	}

	shadeLand(passes: Passes, scenery: Scenery, look: Look, picture: Picture) {
		const frame: Frame = picture.frame
		if (
			!this.turned &&
			scenery.cove === this.cove &&
			this.receivers.covers(look.eye, frame.viewProj, frame.reach, look.sink)
		) {
			return
		}
		this.cove = scenery.cove
		// A guard miss finds more casters for the same light map. It keeps the wind it was turned in, so that looking around
		// cannot move the shadows of the leaves.
		if (this.turned) this.queue.writeBuffer(this.snapshot, 0, picture.words)
		this.receivers.remember(look.eye, frame.viewProj, scenery.light(passes))
		passes.render('staticShadow', onto(this.still), pass => {
			pass.setBindGroup(0, this.group)
			scenery.shade(pass, {turned: this.turned})
		})
	}

	shadeCast(passes: Passes, cast: CastRenderer, eye: GPUBindGroup) {
		passes.render('movingShadow', onto(this.moving), pass => {
			pass.setBindGroup(0, eye)
			cast.shadow(pass)
		})
	}
}
