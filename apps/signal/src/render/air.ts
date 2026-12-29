// What the air does to a colour, by distance, height above the valley floor, and sun scatter phase:
// written once whenever light or biome mist changes, so world pixels only sample the 3D LUT.
import {Array} from 'effect'

import {f32} from '#rules/math.ts'

// Depth holds keep (slices 0..1: away/toward sun) and add (slices 2..3: away/toward sun).
const SIZE = [128, 16, 4] as const
// Rain, night, sun colour and fog from frame.
const LIGHT = [57, 58, 64, 65, 66, 76, 77, 78, 79]
// Mist floor, mist colour and mist density from palette.
const BIOME = [39, 40, 41, 42, 43]
// Less than this no eye sees.
const STEP = 0.0005

export class Air {
	readonly table: GPUTexture
	private readonly bind: GPUBindGroup
	private readonly program: GPUComputePipeline
	private biome: readonly number[] = []
	private light: readonly number[] = []

	constructor(device: GPUDevice, program: GPUComputePipeline, frame: GPUBuffer, pal: GPUBuffer) {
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
				{binding: 10, resource: {buffer: pal}},
				{binding: 23, resource: this.table.createView()}
			],
			layout: program.getBindGroupLayout(0)
		})
	}

	update(encoder: GPUCommandEncoder, frame: Float32Array, palette: Float32Array) {
		const sameLight = Array.every(LIGHT, (at, nth) => Math.abs(f32(frame, at) - (this.light[nth] ?? Infinity)) < STEP)
		const sameBiome = Array.every(BIOME, (at, nth) => Math.abs(f32(palette, at) - (this.biome[nth] ?? Infinity)) < STEP)
		if (sameLight && sameBiome) return
		this.light = Array.map(LIGHT, at => f32(frame, at))
		this.biome = Array.map(BIOME, at => f32(palette, at))
		const pass = encoder.beginComputePass()
		pass.setPipeline(this.program)
		pass.setBindGroup(0, this.bind)
		pass.dispatchWorkgroups(SIZE[0] / 8, SIZE[1] / 8)
		pass.end()
	}
}
