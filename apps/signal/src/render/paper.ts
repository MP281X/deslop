import {Array, Effect, Number} from 'effect'

import paperHalfWgsl from './paper-half.wgsl?raw'
import {PAPER_SEEDS, drawPage} from './paper-pages.ts'
import paperWgsl from './paper.wgsl?raw'
// The painter's one sheet, painted on the device when the page opens: every stroke, brick and pen line, nothing is sent.
// Two numbers a point: tone (0 ink, .2 to .8 paint, 1 scraped back to light), and which neighbouring colour it was mixed
// with (0 cool, 1 warm).
import {Shader} from './shader.ts'

import {forRange} from '#rules/math.ts'

const SIDE = 1040
const LEVELS = 9
const FORMAT = 'rg8unorm'
// Pages that begin as bare black for the pen; the others begin as middle grey for paint.
const DRAWN: readonly number[] = [4, 6]

const OVER = {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'} as const

// A stroke is a strip of 22 corners.
export const STROKE_CORNERS = 22
export const STROKE_BUFFERS: GPUVertexBufferLayout[] = [
	{
		arrayStride: 48,
		attributes: Array.makeBy(3, i => ({format: 'float32x4', offset: i * 16, shaderLocation: i})),
		stepMode: 'instance'
	}
]

// Approximate texture memory of the painted sheet across all mip levels.
export const PAPER_BYTES = Number.round(SIDE * SIDE * 2 * PAPER_SEEDS.length * 1.334, 0)

// The noise every brush reads.
export function grainOf(device: GPUDevice, random: GPUTexture, wrap: GPUSampler) {
	const layout = device.createBindGroupLayout({
		entries: [
			{binding: 0, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 1, sampler: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	return {
		group: device.createBindGroup({
			entries: [
				{binding: 0, resource: random.createView()},
				{binding: 1, resource: wrap}
			],
			layout
		}),
		layout: device.createPipelineLayout({bindGroupLayouts: [layout]})
	}
}

class Press {
	readonly out: GPUTexture
	private readonly bind: GPUBindGroup
	private readonly device: GPUDevice
	private readonly encoder: GPUCommandEncoder
	private readonly line: GPURenderPipeline
	private readonly load: GPURenderPipeline
	private readonly pen: GPURenderPipeline
	private readonly small: GPURenderPipeline
	private readonly spent = Array.empty<GPUBuffer>()
	private readonly wrap: GPUSampler

	constructor(
		device: GPUDevice,
		wrap: GPUSampler,
		bind: GPUBindGroup,
		pipes: {
			readonly line: GPURenderPipeline
			readonly load: GPURenderPipeline
			readonly pen: GPURenderPipeline
			readonly small: GPURenderPipeline
		}
	) {
		this.device = device
		this.wrap = wrap
		this.bind = bind
		this.load = pipes.load
		this.pen = pipes.pen
		this.line = pipes.line
		this.small = pipes.small
		this.out = device.createTexture({
			format: FORMAT,
			label: 'Painted sheet',
			mipLevelCount: LEVELS,
			size: [SIDE, SIDE, PAPER_SEEDS.length],
			usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		})
		this.encoder = device.createCommandEncoder()
		forRange(0, PAPER_SEEDS.length, page => {
			this.print(page)
		})
		device.queue.submit([this.encoder.finish()])
		for (const buffer of this.spent) buffer.destroy()
	}

	private view(page: number, level: number) {
		return this.out.createView({
			arrayLayerCount: 1,
			baseArrayLayer: page,
			baseMipLevel: level,
			dimension: '2d',
			mipLevelCount: 1
		})
	}

	private print(page: number) {
		const strokes = drawPage(page)
		const isDrawn = Array.contains(DRAWN, page)
		const pass = this.encoder.beginRenderPass({
			colorAttachments: [
				{
					clearValue: isDrawn ? [0, 0, 0, 1] : [0.5, 0.5, 0, 1],
					loadOp: 'clear',
					storeOp: 'store',
					view: this.view(page, 0)
				}
			]
		})
		pass.setBindGroup(0, this.bind)
		this.lay(pass, page === 4 ? this.line : this.load, strokes.paint)
		this.lay(pass, isDrawn ? this.line : this.pen, strokes.ink)
		pass.end()
		forRange(1, LEVELS, level => {
			this.shrink(page, level)
		})
	}

	private lay(pass: GPURenderPassEncoder, pipeline: GPURenderPipeline, strokes: Float32Array<ArrayBuffer>) {
		if (strokes.byteLength === 0) return
		const buffer = this.device.createBuffer({
			size: strokes.byteLength,
			usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
		})
		this.device.queue.writeBuffer(buffer, 0, strokes)
		this.spent[this.spent.length] = buffer
		pass.setPipeline(pipeline)
		pass.setVertexBuffer(0, buffer)
		pass.draw(STROKE_CORNERS, strokes.length / 12)
	}

	private shrink(page: number, level: number) {
		const pass = this.encoder.beginRenderPass({
			colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: this.view(page, level)}]
		})
		pass.setPipeline(this.small)
		pass.setBindGroup(
			0,
			this.device.createBindGroup({
				entries: [
					{binding: 0, resource: this.view(page, Number.decrement(level))},
					{binding: 1, resource: this.wrap}
				],
				layout: this.small.getBindGroupLayout(0)
			})
		)
		pass.draw(3)
		pass.end()
	}
}

export const paintPaper = Effect.fn('Paper.paintPaper')(function* (
	device: GPUDevice,
	random: GPUTexture,
	wrap: GPUSampler,
	onCompiled: () => void
) {
	const drawn = new Shader(device, 'Painted sheet', paperWgsl)
	const grain = grainOf(device, random, wrap)
	const half = new Shader(device, 'Painted sheet, smaller', paperHalfWgsl)
	function make(entryPoint: string, color: GPUBlendComponent) {
		return Effect.tap(
			Effect.promise(() =>
				device.createRenderPipelineAsync({
					fragment: {...drawn.stage(entryPoint), targets: [{blend: {alpha: OVER, color}, format: FORMAT}]},
					layout: grain.layout,
					primitive: {topology: 'triangle-strip'},
					vertex: {...drawn.stage('lay'), buffers: STROKE_BUFFERS}
				})
			),
			() => Effect.sync(onCompiled)
		)
	}
	const pipes = yield* Effect.all(
		{
			line: make('ink', {dstFactor: 'one', srcFactor: 'src-alpha'}),
			load: make('load', OVER),
			pen: make('ink', OVER),
			small: Effect.tap(
				Effect.promise(() =>
					device.createRenderPipelineAsync({
						fragment: {...half.stage('f'), targets: [{format: FORMAT}]},
						layout: 'auto',
						vertex: half.stage('v')
					})
				),
				() => Effect.sync(onCompiled)
			)
		},
		{concurrency: 'unbounded'}
	)
	return new Press(device, wrap, grain.group, pipes).out
})
