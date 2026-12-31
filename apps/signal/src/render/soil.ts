// The land from above, once for each picture: how high it lies round the eye and what covers it. Whatever stands on it
// takes the colour of its foot from here, by `rooted` in highlands.wgsl.
import type {Frame} from './frame.ts'
import {Held} from './meter.ts'
import type {Passes} from './passes.ts'

import type {Vec3} from '#rules/math.ts'
import {PITCH} from '#rules/survey.ts'

// Corners of the finest tiles it holds to each side. Every texel is one of them.
const SPAN = 128
// It goes along in steps of so many corners.
const STRIDE = 10

export function aimSoil(frame: Frame, eye: Vec3) {
	const step = STRIDE * PITCH
	frame.soil.set([Math.floor(eye[0] / step + 0.5) * step, eye[1], Math.floor(eye[2] / step + 0.5) * step, SPAN * PITCH])
}

export class Soil {
	readonly map: GPUTexture

	constructor(device: GPUDevice) {
		this.map = device.createTexture({
			// Metres over the eye, grove, snow and paving.
			format: 'rgba16float',
			label: Held.Terrain,
			size: [2 * SPAN, 2 * SPAN],
			usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		})
	}

	lay(passes: Passes, work: (pass: GPURenderPassEncoder) => void) {
		// Where nothing was laid the land is far below everything.
		const clearValue = [-1000, 0, 0, 0]
		passes.render(
			'soil',
			{colorAttachments: [{clearValue, loadOp: 'clear', storeOp: 'store', view: this.map.createView()}]},
			work
		)
	}
}
