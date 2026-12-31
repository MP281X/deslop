// One picture from the graphics chip: who fights is posed, the sun and the pool are drawn, then what is seen where, and
// from that the paint and the ink.
import {Effect, Fiber, MutableRef, Number, Option, pipe} from 'effect'

import {synthesize, uploadGrain} from './brushwork.ts'
import {createCast} from './cast.ts'
import type {CastRenderer} from './cast.ts'
import {ChipClock} from './chip-clock.ts'
import type {Times} from './chip-clock.ts'
import commonWgsl from './common.wgsl?raw'
import {indexContacts} from './contacts.ts'
import {openDevice} from './device.ts'
import {FRAME, lightHour, projectEye} from './frame.ts'
import type {Frame} from './frame.ts'
import {hourOf} from './hour.ts'
import {Meter} from './meter.ts'
import type {Timer} from './meter.ts'
import {drawPool} from './paper.ts'
import type {Page, Paper} from './paper.ts'
import {Passes} from './passes.ts'
import {clipPool, poolBounds} from './pool.ts'
import type {Scenery} from './scenery.ts'
import {Sunlight} from './sunlight.ts'
import type {Look} from './sunlight.ts'
import {Tear} from './tear.ts'

import {f32} from '#rules/math.ts'
import type {Sky} from '#rules/weather.ts'
import {timed} from '#stage/phases.ts'
import {Step} from '#stage/steps.ts'

// Programs of the figures the cover waits for.
const FIGURE_PROGRAMS = 6
const NO_BRUSH = new Float32Array(48)
const NO_CAGE = new Float32Array(8)
export type Zone = {readonly radius: number; readonly wash: number; readonly x: number; readonly z: number}
export type Ebb = {readonly radius: number; readonly x: number; readonly y: number; readonly z: number}

export type CameraTuple = readonly [x: number, y: number, z: number, yaw: number, pitch: number, fov: number]

export type RenderStateOptions = {
	readonly brush?: Float32Array
	// The light in the nearest cage: place, strength and turn.
	readonly cage?: Float32Array
	readonly calm?: boolean
	readonly cut?: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly ebb?: Ebb
	readonly flip?: boolean
	readonly hero?: readonly [x: number, y: number, z: number, cloak: number]
	readonly near?: number
	readonly punch?: number
	readonly seals?: readonly number[]
	readonly sink?: number
	// 1 is paint, 0 ink.
	readonly style?: number
	readonly zone?: Zone
}

export type Journey = {readonly frame: Frame; readonly state: RenderStateOptions; readonly time: number}

export type DrawOptions = {
	readonly cam: CameraTuple
	// Only materialize the fight and HUD once the world can be shown.
	readonly picture: () => {
		readonly colour: RenderStateOptions
		// Last thing over the picture.
		readonly glass: (pass: GPURenderPassEncoder, viewProj: Float32Array<ArrayBuffer>) => void
	}
	readonly sky: Readonly<Sky>
	readonly state?: RenderStateOptions
	// Of the pictures.
	readonly time: number
}

export type EngineOptions = {
	readonly effects?: (pass: GPURenderPassEncoder) => void
	readonly mobile?: boolean
	readonly onCompile?: (group: string, count: number, start: number, ms: number) => void
	readonly onDeviceLost?: (reason: string) => void
	readonly onProgram?: (ratio: number) => void
	readonly onTimes?: Times
	readonly watch: Timer
}

export type GlassPassInfo = {readonly depthFormat: GPUTextureFormat; readonly format: GPUTextureFormat}

// By number: the picture's own numbers, the grain and how it is read, the still shadows and how they are compared, the
// tear, the pool's picture and how it is read, and the moving shadows.
function layoutsOf(device: GPUDevice) {
	const BOTH = GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT
	return {
		frame: device.createBindGroupLayout({
			entries: [
				{binding: 0, buffer: {}, visibility: BOTH},
				{binding: 1, texture: {}, visibility: BOTH},
				{binding: 2, sampler: {}, visibility: BOTH},
				{binding: 3, texture: {sampleType: 'depth'}, visibility: BOTH},
				{binding: 5, sampler: {type: 'comparison'}, visibility: BOTH},
				{binding: 8, buffer: {}, visibility: GPUShaderStage.FRAGMENT},
				{binding: 9, texture: {}, visibility: GPUShaderStage.FRAGMENT},
				{binding: 13, sampler: {}, visibility: GPUShaderStage.FRAGMENT},
				{binding: 16, texture: {sampleType: 'depth'}, visibility: BOTH}
			]
		}),
		shadow: device.createBindGroupLayout({entries: [{binding: 0, buffer: {}, visibility: BOTH}]})
	}
}

export type EngineParts = {
	readonly cast: CastRenderer
	readonly context: GPUCanvasContext
	readonly device: GPUDevice
	readonly format: GPUTextureFormat
	readonly grain: GPUTexture
	readonly layouts: ReturnType<typeof layoutsOf>
	readonly meter: Meter
	readonly options: EngineOptions
}

export class Engine {
	// Who is to be seen is written here before each picture.
	readonly cast: CastRenderer
	readonly device: GPUDevice
	readonly frameBuffer: GPUBuffer
	readonly frameLayout: GPUBindGroupLayout
	readonly glass: GlassPassInfo
	readonly meter: Meter
	// Of the pool's own picture, of the whole.
	readonly poolScale: number
	readonly shadowLayout: GPUBindGroupLayout
	private readonly context: GPUCanvasContext
	private readonly clock: Option.Option<ChipClock>
	private readonly effects: EngineOptions['effects']
	private readonly words = new Float32Array(FRAME.words)
	private readonly frame = FRAME.open(this.words)
	private readonly masks = new Uint32Array(
		this.words.buffer,
		this.frame.contacts.byteOffset,
		this.frame.contacts.length
	)
	private readonly shared: readonly GPUBindGroupEntry[]
	private readonly eyeGroup: GPUBindGroup
	private readonly poolGroup: GPUBindGroup
	private readonly sunlight: Sunlight
	private readonly tear: Tear
	private fences = 0

	constructor(parts: EngineParts) {
		const device: GPUDevice = parts.device
		const options: EngineOptions = parts.options
		this.cast = parts.cast
		this.context = parts.context
		this.device = device
		this.effects = options.effects
		this.frameLayout = parts.layouts.frame
		this.glass = {depthFormat: 'depth24plus', format: parts.format}
		this.meter = parts.meter
		this.poolScale = options.mobile === true ? 0.25 : 0.32
		this.shadowLayout = parts.layouts.shadow
		this.clock = pipe(
			Option.fromUndefinedOr(options.onTimes),
			Option.filter(() => device.features.has('timestamp-query')),
			Option.map(tell => new ChipClock(device, tell))
		)
		this.frameBuffer = device.createBuffer({
			size: this.words.byteLength,
			usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
		})
		this.sunlight = new Sunlight(device, this.shadowLayout)
		this.tear = new Tear(device)
		const linear: GPUSamplerDescriptor = {magFilter: 'linear', minFilter: 'linear'}
		const frame = {binding: 0, resource: {buffer: this.frameBuffer}}
		this.eyeGroup = device.createBindGroup({entries: [frame], layout: this.shadowLayout})
		this.shared = [
			frame,
			{binding: 1, resource: parts.grain.createView()},
			{
				binding: 2,
				resource: device.createSampler({
					...linear,
					addressModeU: 'repeat',
					addressModeV: 'repeat',
					maxAnisotropy: 4,
					mipmapFilter: 'linear'
				})
			},
			{binding: 3, resource: this.sunlight.still.createView()},
			{binding: 5, resource: device.createSampler({...linear, compare: 'less-equal'})},
			{binding: 8, resource: {buffer: this.tear.buffer}},
			{binding: 13, resource: device.createSampler(linear)},
			{binding: 16, resource: this.sunlight.moving.createView()}
		]
		// The pool cannot show itself while it is drawn: anything stands in for it.
		this.poolGroup = this.frameGroup(parts.grain)
	}

	// What every program of a picture reads, and what the pool shows.
	frameGroup(pool: GPUTexture) {
		return this.device.createBindGroup({
			entries: [...this.shared, {binding: 9, resource: pool.createView()}],
			layout: this.frameLayout
		})
	}

	// Whether the land for this view was here. Otherwise the last picture stays.
	draw(scenery: Scenery, options: DrawOptions) {
		const time: number = options.time
		const state = options.state ?? {}
		const page = this.page(scenery.paper)
		const look = this.look(options, page)
		if (!scenery.step(look.eye[0], look.eye[2], {frame: this.frame, state, time})) return false
		const picture = options.picture()
		const paint = {...picture.colour, ...state}
		const painted = (paint.style ?? 1) > 0
		const passes = new Passes(this.device, this.meter, this.clock)
		this.meter.mark(Step.Encode)
		this.sunlight.aim(this.frame, look, hourOf(options.sky))
		this.tell(paint, look, {page, time})
		this.pose(passes, look)
		this.tread(scenery.heels, time)
		this.device.queue.writeBuffer(this.frameBuffer, 0, this.words)
		this.sunlight.shadeLand(passes, scenery, look, {frame: this.frame, words: this.words})
		this.sunlight.shadeCast(passes, this.cast, this.eyeGroup)
		if (scenery.cove && painted) this.reflect(passes, page, scenery, time)
		scenery.draw(passes, page, this.cast)
		this.print(passes, page, scenery.paper, {glass: picture.glass, painted})
		passes.submit()
		return true
	}

	private page(paper: Paper) {
		return paper.fit(Number.max(1, this.context.canvas.width), Number.max(1, this.context.canvas.height))
	}

	private look(options: DrawOptions, page: Page) {
		const [x, y, z, yaw, pitch, wide] = options.cam
		const state = options.state ?? {}
		const aspect = page.width / page.height
		const angle =
			(wide > 0 ? wide : Number.clamp(1.2 / aspect, {maximum: 1.39, minimum: 1.04})) * (1 - (state.punch ?? 0))
		const look = {angle, aspect, eye: [x, y, z], sink: state.sink ?? 0} satisfies Look
		projectEye({...look, fov: angle, near: state.near, out: this.frame.viewProj, pitch, reach: this.frame.reach, yaw})
		lightHour(this.frame, hourOf(options.sky), {calm: state.calm === true})
		return look
	}

	// The fight in the picture's numbers.
	private tell(paint: RenderStateOptions, look: Look, options: {readonly page: Page; readonly time: number}) {
		const frame: Frame = this.frame
		const ebb: Ebb = paint.ebb ?? {radius: 0, x: 0, y: 0, z: 0}
		const zone: Zone = paint.zone ?? {radius: 0, wash: 0, x: 0, z: 0}
		const [x, y, z, cloak] = paint.hero ?? [...look.eye, 0]
		frame.eye.set(look.eye)
		frame.time.set([options.time])
		frame.screen.set([options.page.width, options.page.height])
		frame.style.set([paint.style ?? 1])
		frame.hero.set([x, y, z])
		frame.cloak.set([cloak])
		frame.cage.set(paint.cage ?? NO_CAGE)
		frame.brush.set(paint.brush ?? NO_BRUSH)
		frame.zone.set([zone.x, zone.z, zone.radius, zone.wash])
		frame.ebb.set([ebb.x, ebb.y, ebb.z, ebb.radius])
		this.tear.step(frame.viewProj, look, paint)
	}

	private pose(passes: Passes, look: Look) {
		const view = this.frame.viewProj
		const mx = Math.hypot(1, 1 / (Math.tan(look.angle * 0.5) * look.aspect))
		const my = Math.hypot(1, 1 / Math.tan(look.angle * 0.5))
		passes.compute('skin', pass => {
			this.cast.compute(pass, {
				eye: look.eye,
				// Whether a ball, from the eye, is in the picture.
				sees(dx, dy, dz, r) {
					const depth = f32(view, 3) * dx + f32(view, 7) * dy + f32(view, 11) * dz
					return (
						depth + r > 0.1 &&
						Math.abs(f32(view, 0) * dx + f32(view, 8) * dz) < depth + mx * r &&
						Math.abs(f32(view, 1) * dx + f32(view, 5) * dy + f32(view, 9) * dz) < depth + my * r
					)
				},
				zoom: Math.hypot(f32(view, 1), f32(view, 5), f32(view, 9))
			})
		})
	}

	// Which soles and wet steps touch which patch of ground.
	private tread(heels: readonly Float32Array[], time: number) {
		const feet = this.cast.soles(this.frame.feet)
		this.frame.footCount.set([feet])
		indexContacts(this.masks, this.frame.feet, feet, heels, time)
	}

	private reflect(passes: Passes, page: Page, scenery: Scenery, time: number) {
		Option.map(poolBounds(this.frame.viewProj, scenery.heels, time), bounds => {
			drawPool(passes, page, pass => {
				clipPool(pass, page.pool, bounds)
				pass.setBindGroup(0, this.poolGroup)
				this.cast.mirror(pass)
				scenery.echo(pass)
			})
		})
	}

	private print(
		passes: Passes,
		page: Page,
		paper: Paper,
		options: {readonly glass: ReturnType<DrawOptions['picture']>['glass']; readonly painted: boolean}
	) {
		if (options.painted) paper.bloom(passes, page)
		paper.print(passes, page, {
			over: pass => {
				this.effects?.(pass)
				options.glass(pass, this.frame.viewProj)
			},
			view: this.context.getCurrentTexture().createView()
		})
	}

	// Numbers the pictures from here on: times of earlier ones no longer count.
	fence() {
		this.fences += 1
		return Option.match(this.clock, {onNone: () => this.fences, onSome: one => one.fence()})
	}
}

export const createEngine = Effect.fn('Render.createEngine')(function* (
	canvas: HTMLCanvasElement,
	options: EngineOptions
) {
	const grain = yield* Effect.forkScoped(synthesize())
	const asked = performance.now()
	const opened = yield* openDevice(canvas)
	const device: GPUDevice = opened.device
	yield* Effect.promise(() => device.lost).pipe(
		Effect.map(lost => options.onDeviceLost?.(lost.reason)),
		Effect.forkScoped
	)
	const meter = new Meter(device, options.watch)
	const layouts = layoutsOf(device)
	const [noise] = yield* Fiber.join(grain)
	timed('device', asked)
	const compiled = performance.now()
	const ready = MutableRef.make(0)
	const cast = yield* createCast({
		common: commonWgsl,
		depthFormat: 'depth24plus',
		device,
		format: opened.format,
		frameLayout: layouts.frame,
		onProgram() {
			options.onProgram?.(MutableRef.incrementAndGet(ready) / FIGURE_PROGRAMS)
		},
		shadowDepthFormat: 'depth16unorm',
		shadowLayout: layouts.shadow
	})
	options.onCompile?.('figures', FIGURE_PROGRAMS, compiled, performance.now() - compiled)
	timed('firstPrograms', compiled)
	return new Engine({...opened, cast, grain: uploadGrain(device, noise), layouts, meter, options})
})
