// What the sun does not reach, in two maps: one of all that stands still, drawn again only when it must be, and one of
// the fighters for each picture.
import type {Cast} from './cast.ts'
import {projectSun} from './frame.ts'
import type {Frame} from './frame.ts'
import type {hourOf} from './hour.ts'
import {Held} from './meter.ts'
import type {Passes} from './passes.ts'
import type {Scenery} from './scenery.ts'

import {f32, larger} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How this picture is seen.
export type Look = {readonly angle: number; readonly aspect: number; readonly eye: Vec3; readonly sink: number}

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
	private middle: Vec3 = [0, 0, 0]
	private night = -1
	private cove = false
	private turned = false

	constructor(device: GPUDevice) {
		function map() {
			return device.createTexture({
				format: 'depth16unorm',
				label: Held.Shadow,
				size: [2048, 2048],
				usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
			})
		}
		this.still = map()
		this.moving = map()
	}

	// Its square goes along with him in steps. A turn of the camera alone must not change which part of a board receives a
	// shadow texel.
	aim(frame: Frame, eye: Vec3, options: {readonly cove: boolean; readonly hour: ReturnType<typeof hourOf>}) {
		const hour: ReturnType<typeof hourOf> = options.hour
		const [x, y, z] = eye
		const [mx, my, mz] = this.middle
		const far = larger(larger(Math.abs(x - mx), Math.abs(z - mz)) / 9, Math.abs(y - my) / 12)
		this.turned = far > 1 || this.night !== hour.night || this.cove !== options.cove
		if (!this.turned) return
		this.cove = options.cove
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

	shade(passes: Passes, group: GPUBindGroup, parts: {readonly cast: Cast; readonly scenery: Scenery}) {
		if (this.turned || parts.scenery.land.props.shadowsChanged) {
			parts.scenery.land.props.light(passes)
			passes.render('staticShadow', onto(this.still), pass => {
				pass.setBindGroup(0, group)
				parts.scenery.shade(pass)
			})
		}
		passes.render('movingShadow', onto(this.moving), pass => {
			pass.setBindGroup(0, group)
			parts.cast.shadow(pass)
		})
	}
}
