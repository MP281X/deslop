// The page a picture is made on: first a record of what is seen where, then paint and ink from it in one stroke.
import {Array, Effect, Option, pipe} from 'effect'

import type {GpuPass} from './chip-clock.ts'
import type {Engine} from './engine.ts'
import {Held} from './meter.ts'
import type {Passes} from './passes.ts'
import type {Shader} from './shader.ts'

function read(binding: number, sampleType: GPUTextureSampleType = 'float') {
	return {binding, texture: {sampleType}, visibility: GPUShaderStage.FRAGMENT} satisfies GPUBindGroupLayoutEntry
}

const TARGET = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
const UNREAD = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TRANSIENT_ATTACHMENT

export const buildPrint = Effect.fn('World.buildPrint')(function* (engine: Engine, shader: Shader) {
	const device: GPUDevice = engine.device
	const bright = device.createBindGroupLayout({entries: [read(0), read(1)]})
	const record = device.createBindGroupLayout({
		entries: [read(0), read(1), read(3), read(4), read(5, 'unfilterable-float'), read(6), read(7, 'uint')]
	})
	const vertex = shader.stage('domeVertex')
	return yield* Effect.all(
		{
			bloom: Effect.promise(() =>
				device.createRenderPipelineAsync({
					fragment: {...shader.stage('bleed'), targets: [{format: 'rgba8unorm'}]},
					layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, bright]}),
					vertex
				})
			),
			print: Effect.promise(() =>
				device.createRenderPipelineAsync({
					depthStencil: {depthCompare: 'always', depthWriteEnabled: false, format: engine.glass.depthFormat},
					fragment: {...shader.stage('impression'), targets: [{format: engine.glass.format}]},
					layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, record]}),
					vertex
				})
			)
		},
		{concurrency: 'unbounded'}
	)
})
export type Print = Effect.Success<ReturnType<typeof buildPrint>>
export type Page = ReturnType<Paper['cut']>

// What the pool shows, upside down.
export function drawPool(passes: Passes, page: Page, work: (pass: GPURenderPassEncoder) => void) {
	const onto: GPURenderPassDescriptor = {
		colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: page.pool.createView()}],
		depthStencilAttachment: {
			depthClearValue: 1,
			depthLoadOp: 'clear',
			depthStoreOp: 'discard',
			view: page.poolDepth.createView()
		}
	}
	passes.render('reflection', onto, work)
}

// What is seen where. The late half goes on over the first.
export function drawSheet(passes: Passes, page: Page, half: GpuPass, work: (pass: GPURenderPassEncoder) => void) {
	const loadOp = half === 'scene' ? 'clear' : 'load'
	const onto: GPURenderPassDescriptor = {
		colorAttachments: Array.map(page.sheet, texture => ({loadOp, storeOp: 'store', view: texture.createView()})),
		depthStencilAttachment: {
			depthClearValue: 1,
			depthLoadOp: loadOp,
			depthStoreOp: 'store',
			view: page.depth.createView()
		}
	}
	passes.render(half, onto, pass => {
		pass.setBindGroup(0, page.frame)
		work(pass)
	})
}

export class Paper {
	private readonly engine: Engine
	private readonly nib: GPUTexture
	private readonly programs: Print
	private page = Option.none<Page>()

	constructor(engine: Engine, programs: Print, nib: GPUTexture) {
		this.engine = engine
		this.nib = nib
		this.programs = programs
	}

	// A new page only when the picture has another size.
	fit(width: number, height: number) {
		return pipe(
			this.page,
			Option.filter(page => page.width === width && page.height === height),
			Option.getOrElse(() => {
				for (const texture of Option.getOrUndefined(this.page)?.textures ?? []) texture.destroy()
				const page = this.cut(width, height)
				this.page = Option.some(page)
				return page
			})
		)
	}

	private cut(width: number, height: number) {
		const engine: Engine = this.engine
		const device: GPUDevice = engine.device
		function target(format: GPUTextureFormat, scale = 1, usage = TARGET) {
			return device.createTexture({
				format,
				label: Held.Target,
				size: [Math.ceil(width * scale), Math.ceil(height * scale)],
				usage
			})
		}
		function group(program: GPURenderPipeline, bound: readonly (readonly [binding: number, texture: GPUTexture])[]) {
			return device.createBindGroup({
				entries: Array.map(bound, one => ({binding: one[0], resource: one[1].createView()})),
				layout: program.getBindGroupLayout(1)
			})
		}
		const [colour, marks, detail] = [target('rgba8unorm'), target('rgba8unorm'), target('rgba8unorm')]
		const [metres, dye] = [target('r32float'), target('r32uint')]
		const depth = target(engine.glass.depthFormat)
		const glow = target('rgba8unorm', 0.25)
		// What the pool mirrors, and the depth of that, which nobody reads.
		const pool = target(engine.glass.format, engine.poolScale)
		const poolDepth = target(engine.glass.depthFormat, engine.poolScale, UNREAD)
		const sheet = [colour, marks, detail, metres, dye]
		return {
			bright: group(this.programs.bloom, [
				[0, colour],
				[1, marks]
			]),
			depth,
			frame: engine.frameGroup(pool),
			glow,
			height,
			pool,
			poolDepth,
			record: group(this.programs.print, [
				[0, colour],
				[1, marks],
				[3, glow],
				[4, detail],
				[5, metres],
				[6, this.nib],
				[7, dye]
			]),
			sheet,
			textures: [...sheet, depth, glow, pool, poolDepth],
			width
		}
	}

	bloom(passes: Passes, page: Page) {
		passes.render(
			'bloom',
			{colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: page.glow.createView()}]},
			pass => {
				pass.setBindGroup(0, page.frame)
				pass.setBindGroup(1, page.bright)
				pass.setPipeline(this.programs.bloom)
				pass.draw(3)
			}
		)
	}

	// The strokes that lie over the picture still end at what stands in front of them.
	print(
		passes: Passes,
		page: Page,
		onto: {readonly over: (pass: GPURenderPassEncoder) => void; readonly view: GPUTextureView}
	) {
		passes.render(
			'impression',
			{
				colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: onto.view}],
				depthStencilAttachment: {depthLoadOp: 'load', depthStoreOp: 'discard', view: page.depth.createView()}
			},
			pass => {
				pass.setBindGroup(0, page.frame)
				pass.setBindGroup(1, page.record)
				pass.setPipeline(this.programs.print)
				pass.draw(3)
				onto.over(pass)
			}
		)
	}
}
