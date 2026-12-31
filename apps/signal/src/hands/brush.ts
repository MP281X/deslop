import {Effect, Option} from 'effect'

import type {GlassPassInfo} from '#render/engine.ts'
import {Held} from '#render/meter.ts'
import {makeProgram, packed} from '#render/programs.ts'
import type {ProgramOptions} from '#render/programs.ts'
// What lies over the picture is drawn by brushes: one program, one buffer of its strokes, and a few numbers they share.
import {Shader} from '#render/shader.ts'

export type Brush = {
	readonly draw: (
		pass: GPURenderPassEncoder,
		strokes: {readonly count: number; readonly data: Float32Array<ArrayBuffer>; readonly lettering?: number},
		shared: Float32Array<ArrayBuffer>
	) => void
}

export const makeBrush = Effect.fnUntraced(function* (options: {
	readonly art?: OffscreenCanvas
	readonly code: string
	// Of one stroke.
	readonly corners: number
	readonly device: GPUDevice
	readonly glass: GlassPassInfo
	readonly name: string
	readonly onto: ProgramOptions['onto']
	// How many numbers each part of a stroke has, or of a corner.
	readonly parts: readonly number[]
	// Numbers of all strokes together, and those they share.
	readonly room: number
	readonly shared: number
	readonly step: GPUVertexStepMode
}) {
	const drawn = new Shader(options.device, options.name, options.code)
	const art = Option.map(Option.fromUndefinedOr(options.art), source => {
		const size = [source.width, source.height]
		const texture = options.device.createTexture({
			format: 'rgba8unorm',
			label: Held.Effect,
			size,
			usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.RENDER_ATTACHMENT
		})
		options.device.queue.copyExternalImageToTexture({source}, {premultipliedAlpha: true, texture}, size)
		return texture.createView()
	})

	const layout = options.device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {}, visibility: GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT},
			...(Option.isSome(art)
				? [
						{binding: 1, texture: {}, visibility: GPUShaderStage.FRAGMENT},
						{binding: 2, sampler: {}, visibility: GPUShaderStage.FRAGMENT}
					]
				: [])
		]
	})
	const shared = options.device.createBuffer({
		label: Held.Effect,
		size: options.shared * 4,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	const strip = options.device.createBuffer({
		label: Held.Effect,
		size: options.room * 4,
		usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
	})
	const bind = options.device.createBindGroup({
		entries: [
			{binding: 0, resource: {buffer: shared}},
			...(Option.isSome(art)
				? [
						{binding: 1, resource: art.value},
						{binding: 2, resource: options.device.createSampler({magFilter: 'linear', minFilter: 'linear'})}
					]
				: [])
		],
		layout
	})
	const row = packed(options.parts, options.step)
	const program = yield* makeProgram(
		{device: options.device, glass: options.glass, shader: drawn},
		{buffers: [row], fragment: 'ink', onto: options.onto, topology: 'triangle-strip', vertex: 'line'},
		options.device.createPipelineLayout({bindGroupLayouts: [layout]})
	)
	return {
		draw(pass, strokes, numbers) {
			if (strokes.count === 0) return
			options.device.queue.writeBuffer(shared, 0, numbers)
			options.device.queue.writeBuffer(strip, 0, strokes.data, 0, (strokes.count * row.arrayStride) / 4)
			pass.setPipeline(program)
			pass.setBindGroup(0, bind)
			pass.setVertexBuffer(0, strip)
			if (options.step === 'instance') {
				pass.draw(options.corners, strokes.count)
				// Repeat just the lettering with the next strip of vertices: colour over the complete silhouette.
				const first = strokes.lettering ?? strokes.count
				if (first < strokes.count) pass.draw(options.corners, strokes.count - first, options.corners, first)
			} else {
				pass.draw(strokes.count)
			}
		}
	} satisfies Brush
})
