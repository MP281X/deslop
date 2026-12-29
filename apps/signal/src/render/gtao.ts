// Half-resolution screen-space contact AO (GTAO) passes: halfDepth -> gtao -> gtaoBlur -> aoComposite.
import {Effect, Number, Option} from 'effect'

import gtaoWgsl from './gtao.wgsl?raw'
import {Shader} from './shader.ts'

export type GtaoTargets = {
	readonly aoBlur: GPUTexture
	readonly aoRaw: GPUTexture
	readonly bindBlur: GPUBindGroup
	readonly bindComposite: GPUBindGroup
	readonly bindDepth: GPUBindGroup
	readonly bindGtao: GPUBindGroup
	readonly halfDepth: GPUTexture
	readonly scene: GPUTexture
}

type GtaoLayouts = {
	readonly blur: GPUBindGroupLayout
	readonly composite: GPUBindGroupLayout
	readonly depth: GPUBindGroupLayout
	readonly gtao: GPUBindGroupLayout
}

export class Gtao {
	private readonly blurPipe: GPURenderPipeline
	private readonly compositePipe: GPURenderPipeline
	private readonly depthPipe: GPURenderPipeline
	private readonly device: GPUDevice
	private readonly frameBuf: GPUBuffer
	private readonly gtaoPipe: GPURenderPipeline
	private readonly layouts: GtaoLayouts
	private readonly palBuf: GPUBuffer

	private constructor(options: {
		readonly blurPipe: GPURenderPipeline
		readonly compositePipe: GPURenderPipeline
		readonly depthPipe: GPURenderPipeline
		readonly device: GPUDevice
		readonly frameBuf: GPUBuffer
		readonly gtaoPipe: GPURenderPipeline
		readonly layouts: GtaoLayouts
		readonly palBuf: GPUBuffer
	}) {
		this.device = options.device
		this.frameBuf = options.frameBuf
		this.palBuf = options.palBuf
		this.layouts = options.layouts
		this.depthPipe = options.depthPipe
		this.gtaoPipe = options.gtaoPipe
		this.blurPipe = options.blurPipe
		this.compositePipe = options.compositePipe
	}

	static readonly make = Effect.fnUntraced(function* (options: {
		readonly device: GPUDevice
		readonly format: GPUTextureFormat
		readonly frameBuf: GPUBuffer
		readonly palBuf: GPUBuffer
	}) {
		const shader = new Shader(options.device, 'GTAO', gtaoWgsl)
		const layouts: GtaoLayouts = {
			blur: options.device.createBindGroupLayout({
				entries: [
					{binding: 3, texture: {sampleType: 'unfilterable-float'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 4, texture: {sampleType: 'float'}, visibility: GPUShaderStage.FRAGMENT}
				]
			}),
			composite: options.device.createBindGroupLayout({
				entries: [
					{binding: 0, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 1, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 2, texture: {multisampled: true, sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 3, texture: {sampleType: 'unfilterable-float'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 4, texture: {sampleType: 'float'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 5, texture: {sampleType: 'float'}, visibility: GPUShaderStage.FRAGMENT}
				]
			}),
			depth: options.device.createBindGroupLayout({
				entries: [
					{binding: 0, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 2, texture: {multisampled: true, sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT}
				]
			}),
			gtao: options.device.createBindGroupLayout({
				entries: [
					{binding: 0, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 1, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
					{binding: 3, texture: {sampleType: 'unfilterable-float'}, visibility: GPUShaderStage.FRAGMENT}
				]
			})
		}
		const vert = shader.stage('fsTri')

		function pipeFor(frag: string, target: GPUTextureFormat, bindGroupLayout: GPUBindGroupLayout) {
			return Effect.promise(() =>
				options.device.createRenderPipelineAsync({
					fragment: {...shader.stage(frag), targets: [{format: target}]},
					label: `GTAO ${frag}`,
					layout: options.device.createPipelineLayout({bindGroupLayouts: [bindGroupLayout]}),
					primitive: {topology: 'triangle-list'},
					vertex: vert
				})
			)
		}

		const [depthPipe, gtaoPipe, blurPipe, compositePipe] = yield* Effect.all(
			[
				pipeFor('halfDepth', 'r32float', layouts.depth),
				pipeFor('gtao', 'r8unorm', layouts.gtao),
				pipeFor('gtaoBlur', 'r8unorm', layouts.blur),
				pipeFor('aoComposite', options.format, layouts.composite)
			],
			{concurrency: 'unbounded'}
		)
		return new Gtao({
			blurPipe,
			compositePipe,
			depthPipe,
			device: options.device,
			frameBuf: options.frameBuf,
			gtaoPipe,
			layouts,
			palBuf: options.palBuf
		})
	})

	createTargets(options: {
		readonly format: GPUTextureFormat
		readonly height: number
		readonly sceneDepth: GPUTexture
		readonly width: number
	}) {
		const usage = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		const halfW = Number.max(1, Math.ceil(options.width / 2))
		const halfH = Number.max(1, Math.ceil(options.height / 2))
		const scene = this.device.createTexture({format: options.format, size: [options.width, options.height], usage})
		const halfDepth = this.device.createTexture({format: 'r32float', size: [halfW, halfH], usage})
		const aoRaw = this.device.createTexture({format: 'r8unorm', size: [halfW, halfH], usage})
		const aoBlur = this.device.createTexture({format: 'r8unorm', size: [halfW, halfH], usage})
		const depthView = options.sceneDepth.createView()
		const halfView = halfDepth.createView()
		const rawView = aoRaw.createView()
		const blurView = aoBlur.createView()
		const sceneView = scene.createView()

		return {
			aoBlur,
			aoRaw,
			bindBlur: this.device.createBindGroup({
				entries: [
					{binding: 3, resource: halfView},
					{binding: 4, resource: rawView}
				],
				layout: this.layouts.blur
			}),
			bindComposite: this.device.createBindGroup({
				entries: [
					{binding: 0, resource: {buffer: this.frameBuf}},
					{binding: 1, resource: {buffer: this.palBuf}},
					{binding: 2, resource: depthView},
					{binding: 3, resource: halfView},
					{binding: 4, resource: blurView},
					{binding: 5, resource: sceneView}
				],
				layout: this.layouts.composite
			}),
			bindDepth: this.device.createBindGroup({
				entries: [
					{binding: 0, resource: {buffer: this.frameBuf}},
					{binding: 2, resource: depthView}
				],
				layout: this.layouts.depth
			}),
			bindGtao: this.device.createBindGroup({
				entries: [
					{binding: 0, resource: {buffer: this.frameBuf}},
					{binding: 1, resource: {buffer: this.palBuf}},
					{binding: 3, resource: halfView}
				],
				layout: this.layouts.gtao
			}),
			halfDepth,
			scene
		} satisfies GtaoTargets
	}

	run(options: {
		readonly encoder: GPUCommandEncoder
		readonly endStamp: Option.Option<GPURenderPassTimestampWrites>
		readonly out: GPUTextureView
		readonly targets: GtaoTargets
	}) {
		function drawPass(
			pipeline: GPURenderPipeline,
			bind: GPUBindGroup,
			view: GPUTextureView,
			timestampWrites: Option.Option<GPURenderPassTimestampWrites>
		) {
			const pass = options.encoder.beginRenderPass({
				colorAttachments: [{loadOp: 'clear', storeOp: 'store', view}],
				...Option.match(timestampWrites, {onNone: () => ({}), onSome: writes => ({timestampWrites: writes})})
			})
			pass.setPipeline(pipeline)
			pass.setBindGroup(0, bind)
			pass.draw(3)
			pass.end()
		}

		drawPass(this.depthPipe, options.targets.bindDepth, options.targets.halfDepth.createView(), Option.none())
		drawPass(this.gtaoPipe, options.targets.bindGtao, options.targets.aoRaw.createView(), Option.none())
		drawPass(this.blurPipe, options.targets.bindBlur, options.targets.aoBlur.createView(), Option.none())
		drawPass(this.compositePipe, options.targets.bindComposite, options.out, options.endStamp)
	}
}
