// What the air does to a colour, by how far away it is and how high it lies: written down once for all pictures of the same light, so a point of the picture only reads it.
import {Array, Function, Option} from 'effect'

import {f32} from '#rules/math.ts'

// As in look.wgsl. The depth holds how much of the colour stays and what comes to it, each at the left and at the right.
const SIZE = [128, 16, 4] as const
// Rain, night, the sun's colour and the mist, by their places in the frame.
const LIGHT = [57, 58, 64, 65, 66, 76, 77, 78, 79]
// Less than this no eye sees.
const STEP = 0.0005

export class Air {
	readonly table: GPUTexture
	private readonly bind: GPUBindGroup
	private readonly program: GPUComputePipeline
	private light: readonly number[] = []

	constructor(device: GPUDevice, program: GPUComputePipeline, frame: GPUBuffer) {
		this.program = program
		this.table = device.createTexture({
			dimension: '3d',
			format: 'rgba16float',
			size: [...SIZE],
			usage: GPUTextureUsage.STORAGE_BINDING + GPUTextureUsage.TEXTURE_BINDING
		})
		this.bind = device.createBindGroup({
			entries: [
				{binding: 0, resource: {buffer: frame}},
				{binding: 23, resource: this.table.createView()}
			],
			layout: program.getBindGroupLayout(0)
		})
	}

	update(
		encoder: GPUCommandEncoder,
		frame: Float32Array,
		timestampWrites: Option.Option<() => GPUComputePassTimestampWrites> = Option.none()
	) {
		if (Array.every(LIGHT, (at, nth) => Math.abs(f32(frame, at) - (this.light[nth] ?? Infinity)) < STEP)) return
		this.light = Array.map(LIGHT, at => f32(frame, at))
		const pass = encoder.beginComputePass(
			Option.match(timestampWrites, {onNone: Function.constUndefined, onSome: writes => ({timestampWrites: writes()})})
		)
		pass.setPipeline(this.program)
		pass.setBindGroup(0, this.bind)
		pass.dispatchWorkgroups(SIZE[0] / 8, SIZE[1] / 8)
		pass.end()
	}
}
