// The page a picture is made on: first a record of what is seen where, then paint and ink from it in one stroke.
import {Array, Effect, Number, Option, pipe} from 'effect'

import {groupOf, layoutOf} from './bindings.ts'
import type {GpuPass} from './chip-clock.ts'
import type {Engine} from './engine.ts'
import {Held} from './meter.ts'
import type {Passes} from './passes.ts'
import {makeProgram} from './programs.ts'
import type {Shader} from './shader.ts'

const TARGET = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
const UNREAD = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TRANSIENT_ATTACHMENT
// About how high the small pictures are at most, which the water and the shade look at.
const SMALL = 108

export const buildPrint = Effect.fn('World.buildPrint')(function* (engine: Engine, shader: Shader) {
	const device: GPUDevice = engine.device
	const bright = [engine.frameLayout, layoutOf(device, ['picture', 'picture'])]
	// The sheet, the glow, and what the light needs: the small picture, what lies close together and the strokes.
	const record = layoutOf(device, [
		'picture',
		'picture',
		'picture',
		'picture',
		'exact',
		'whole',
		'picture',
		'picture',
		'picture'
	])
	function whole(fragment: string, format: GPUTextureFormat, bindGroupLayouts: GPUBindGroupLayout[]) {
		return Effect.promise(() =>
			device.createRenderPipelineAsync({
				fragment: {...shader.stage(fragment), targets: [{format}]},
				label: fragment,
				layout: device.createPipelineLayout({bindGroupLayouts}),
				vertex: shader.stage('domeVertex')
			})
		)
	}
	function page(constants: Record<string, number>) {
		const program = {buffers: [], constants, fragment: 'impression', onto: 'page', vertex: 'domeVertex'} as const
		return makeProgram({device, glass: engine.glass, shader}, program, [engine.frameLayout, record])
	}
	const programs = yield* Effect.all(
		{
			bloom: whole('bleed', 'rgba8unorm', bright),
			daub: whole('daub', 'rgba8unorm', bright),
			gather: whole('gather', 'rgba8unorm', [engine.frameLayout, record]),
			glimpse: whole('glimpse', 'rgba16float', [engine.frameLayout, record]),
			print: page({}),
			shrunk: whole('shrunk', 'rgba8unorm', bright)
		},
		{concurrency: 'unbounded'}
	)
	// Each leaves out what most pictures have nothing of, and is the faster for it. No opening waits for them.
	const later = Effect.all(
		{
			paint: page({inkless: 1, seamless: 1}),
			paintDry: page({inkless: 1, rainless: 1, seamless: 1}),
			whole: page({seamless: 1})
		},
		{concurrency: 1}
	)
	return {...programs, later}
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
	private readonly daubs: GPUTexture
	private readonly engine: Engine
	private readonly programs: Print
	private later = Option.none<Effect.Success<Print['later']>>()
	private page = Option.none<Page>()

	constructor(engine: Engine, programs: Print) {
		this.engine = engine
		this.programs = programs
		this.daubs = this.strokes()
	}

	get warm() {
		return Effect.map(this.programs.later, made => {
			this.later = Option.some(made)
		})
	}

	// The plate of strokes and its smaller levels, painted by the chip itself and only once.
	private strokes() {
		const device: GPUDevice = this.engine.device
		const levels = 9
		const plate = device.createTexture({
			format: 'rgba8unorm',
			label: Held.Atlas,
			mipLevelCount: levels,
			size: [1024, 1024],
			usage: TARGET
		})
		const encoder = device.createCommandEncoder()
		const frame = this.engine.frameGroup(this.engine.grain)
		function at(baseMipLevel: number) {
			return plate.createView({baseMipLevel, mipLevelCount: 1})
		}
		for (const level of Array.range(0, Number.decrement(levels))) {
			const from = level === 0 ? this.engine.grain : at(Number.decrement(level))
			const pass = encoder.beginRenderPass({colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: at(level)}]})
			pass.setPipeline(level === 0 ? this.programs.daub : this.programs.shrunk)
			pass.setBindGroup(0, frame)
			pass.setBindGroup(1, groupOf(device, this.programs.bloom.getBindGroupLayout(1), [from, this.engine.grain]))
			pass.draw(3)
			pass.end()
		}
		device.queue.submit([encoder.finish()])
		return plate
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
		const [colour, marks, detail] = [target('rgba8unorm'), target('rgba8unorm'), target('rgba8unorm')]
		const [metres, dye] = [target('r32float'), target('r32uint')]
		const depth = target(engine.glass.depthFormat)
		const glow = target('rgba8unorm', 0.25)
		// What the pool mirrors, and the depth of that, which nobody reads.
		const pool = target(engine.glass.format, engine.poolScale)
		const poolDepth = target(engine.glass.depthFormat, engine.poolScale, UNREAD)
		const sheet = [colour, marks, detail, metres, dye]
		const share = Number.min(0.25, SMALL / height)
		const glimpse = target('rgba16float', share)
		const gather = target('rgba8unorm', share)
		// Each reads only what was drawn before it: the grain stands in for the rest.
		const recordOf = (small: GPUTexture, close: GPUTexture) =>
			groupOf(device, this.programs.print.getBindGroupLayout(1), [
				colour,
				marks,
				glow,
				detail,
				metres,
				dye,
				small,
				close,
				this.daubs
			])
		return {
			bright: groupOf(device, this.programs.bloom.getBindGroupLayout(1), [colour, marks]),
			depth,
			frame: engine.frameGroup(pool),
			gather,
			gatherFrom: recordOf(glimpse, this.engine.grain),
			glimpse,
			glimpseFrom: recordOf(this.engine.grain, this.engine.grain),
			glow,
			height,
			pool,
			poolDepth,
			record: recordOf(glimpse, gather),
			sheet,
			textures: [...sheet, depth, glow, pool, poolDepth, glimpse, gather],
			width
		}
	}

	// What the shade and the water look at: the small picture, then what lies close together in it.
	look(passes: Passes, page: Page) {
		for (const name of ['glimpse', 'gather'] as const) {
			const onto: GPURenderPassDescriptor = {
				colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: page[name].createView()}]
			}
			passes.render(name, onto, pass => {
				pass.setBindGroup(0, page.frame)
				pass.setBindGroup(1, page[`${name}From`])
				pass.setPipeline(this.programs[name])
				pass.draw(3)
			})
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
		onto: {
			// What this picture has nothing of: a program that leaves it out is the faster one.
			readonly inkless: boolean
			readonly over: (pass: GPURenderPassEncoder) => void
			readonly rainless: boolean
			readonly seamless: boolean
			readonly view: GPUTextureView
		}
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
				pass.setPipeline(
					pipe(
						this.later,
						Option.filter(() => onto.seamless),
						Option.match({
							onNone: () => this.programs.print,
							onSome: later => {
								if (!onto.inkless) return later.whole
								return onto.rainless ? later.paintDry : later.paint
							}
						})
					)
				)
				pass.draw(3)
				onto.over(pass)
			}
		)
	}
}
