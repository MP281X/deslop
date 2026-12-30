import {Array, Effect, Number, Option} from 'effect'

import type {GlassPassInfo} from '#render/engine.ts'
import {Held} from '#render/meter.ts'
// What lies over the picture is drawn by brushes: one program, one buffer of its strokes, and a few numbers they share.
import {Shader} from '#render/shader.ts'

// As a stroke leaves its program its ink is already mixed with how much there is of it.
const OVER = {dstFactor: 'one-minus-src-alpha', srcFactor: 'one'} as const
const FORMATS = ['float32', 'float32x2', 'float32x3', 'float32x4'] as const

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
	// How many numbers each part of a stroke has, or of a corner.
	readonly parts: readonly number[]
	// Numbers of all strokes together, and those they share.
	readonly room: number
	readonly shared: number
	// Behind what stands before it.
	readonly solid: boolean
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
	const per = Number.sumAll(options.parts)
	const program = yield* Effect.promise(() =>
		options.device.createRenderPipelineAsync({
			depthStencil: {
				depthCompare: options.solid ? 'less-equal' : 'always',
				depthWriteEnabled: false,
				format: options.glass.depthFormat
			},
			fragment: {...drawn.stage('ink'), targets: [{blend: {alpha: OVER, color: OVER}, format: options.glass.format}]},
			label: options.name,
			layout: options.device.createPipelineLayout({bindGroupLayouts: [layout]}),
			multisample: {count: options.glass.samples},
			primitive: {topology: 'triangle-strip'},
			vertex: {
				...drawn.stage('line'),
				buffers: [
					{
						arrayStride: per * 4,
						attributes: Array.map(options.parts, (part, nth) => ({
							format: FORMATS[Number.decrement(part)] ?? 'float32',
							offset: Number.sumAll(Array.take(options.parts, nth)) * 4,
							shaderLocation: nth
						})),
						stepMode: options.step
					}
				]
			}
		})
	)
	return {
		draw(pass, strokes, numbers) {
			if (strokes.count === 0) return
			options.device.queue.writeBuffer(shared, 0, numbers)
			options.device.queue.writeBuffer(strip, 0, strokes.data, 0, strokes.count * per)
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
