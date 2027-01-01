// One picture from the graphics chip: who fights is posed, the sun and the pool are drawn, then what is seen where, and
// from that the paint and the ink.
import {Effect, Fiber, MutableRef, Number, Option} from 'effect'

import {groupOf, layoutOf} from './bindings.ts'
import type {Resource} from './bindings.ts'
import {synthesize, uploadLevels} from './brushwork.ts'
import {bufferOf} from './buffers.ts'
import {Cast} from './cast.ts'
import {ChipClock} from './chip-clock.ts'
import type {Times} from './chip-clock.ts'
import {indexContacts} from './contacts.ts'
import {openDevice} from './device.ts'
import {FIGURE_PROGRAMS, buildFigurePrograms} from './figure-programs.ts'
import {FRAME, lightHour, projectEye} from './frame.ts'
import type {Frame} from './frame.ts'
import {hourOf} from './hour.ts'
import {Held, Meter} from './meter.ts'
import type {Timer} from './meter.ts'
import {Mood} from './mood.ts'
import {drawPool} from './paper.ts'
import type {Page, Paper} from './paper.ts'
import {Passes} from './passes.ts'
import type {Scenery} from './scenery.ts'
import {aimSoil} from './soil.ts'
import {Sunlight} from './sunlight.ts'
import type {Look} from './sunlight.ts'
import {seesFrom} from './survey.ts'
import {Tear} from './tear.ts'

import {f32, smooth} from '#rules/math.ts'
import type {Sky} from '#rules/weather.ts'
import {timed} from '#stage/phases.ts'
import {Step} from '#stage/steps.ts'

const NO_BRUSH = new Float32Array(48)
const NO_CAGE = new Float32Array(8)
export type Zone = {
	readonly hole: number
	readonly radius: number
	readonly rim: number
	readonly wash: number
	readonly x: number
	readonly z: number
}
export type Ebb = {readonly radius: number; readonly x: number; readonly y: number; readonly z: number}

export type CameraTuple = readonly [x: number, y: number, z: number, yaw: number, pitch: number, fov: number]

// What the fight does to the picture.
export type RenderStateOptions = {
	readonly brush?: Float32Array
	// The light in the nearest cage: place, strength and turn.
	readonly cage?: Float32Array
	readonly cut?: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly ebb?: Ebb
	// From him to who he is locked to.
	readonly fight?: readonly [x: number, z: number]
	readonly flip?: boolean
	// 1 is paint, 0 ink.
	readonly style?: number
	readonly zone?: Zone
}

// Who plays here, and how his picture is held.
export type Hold = {
	// Metres over the ground.
	readonly alt: number
	readonly calm: boolean
	readonly hero: readonly [x: number, y: number, z: number, cloak: number]
	readonly punch: number
	readonly seals: readonly number[]
	readonly sink: number
}

export type Journey = {readonly frame: Frame; readonly state: Hold; readonly time: number}

export type DrawOptions = {
	readonly cam: CameraTuple
	// Only materialize the fight and HUD once the world can be shown.
	readonly picture: () => {
		readonly colour: RenderStateOptions
		// Last thing over the picture.
		readonly glass: (pass: GPURenderPassEncoder, viewProj: Float32Array<ArrayBuffer>) => void
	}
	readonly sky: Readonly<Sky>
	readonly state: Hold
	// Of the pictures.
	readonly time: number
}

export type EngineOptions = {
	readonly effects: (pass: GPURenderPassEncoder) => void
	readonly mobile: boolean
	readonly onCompile: (group: string, count: number, start: number, ms: number) => void
	readonly onDeviceLost: (reason: string) => void
	readonly onProgram: (ratio: number) => void
	readonly onTimes: Times
	readonly watch: Timer
}

export type GlassPassInfo = {readonly depthFormat: GPUTextureFormat; readonly format: GPUTextureFormat}

// The picture's own numbers, the grain and how it is read, the still shadows and how they are compared, the tear, how the
// page and the pool are read, the moving shadows and the pool's picture.
function layoutsOf(device: GPUDevice) {
	return {
		frame: layoutOf(device, [
			'numbers',
			'picture',
			'sampler',
			'depth',
			'compare',
			'numbers',
			'sampler',
			'depth',
			'picture'
		]),
		shadow: layoutOf(device, ['numbers'])
	}
}

export type EngineParts = {
	readonly cast: Cast
	readonly context: GPUCanvasContext
	readonly device: GPUDevice
	readonly glass: GlassPassInfo
	readonly grain: GPUTexture
	readonly layouts: ReturnType<typeof layoutsOf>
	readonly meter: Meter
	readonly options: EngineOptions
}

export class Engine {
	// Who is to be seen is written here before each picture.
	readonly cast: Cast
	readonly device: GPUDevice
	readonly frameBuffer: GPUBuffer
	readonly frameLayout: GPUBindGroupLayout
	readonly glass: GlassPassInfo
	readonly grain: GPUTexture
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
	private readonly shared: readonly Resource[]
	private readonly eyeGroup: GPUBindGroup
	private readonly poolGroup: GPUBindGroup
	private readonly sunlight: Sunlight
	private readonly mood = new Mood()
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
		this.glass = parts.glass
		this.grain = parts.grain
		this.meter = parts.meter
		this.poolScale = options.mobile ? 0.25 : 0.32
		this.shadowLayout = parts.layouts.shadow
		this.clock = device.features.has('timestamp-query')
			? Option.some(new ChipClock(device, options.onTimes))
			: Option.none()
		this.frameBuffer = bufferOf(device, Held.Other, GPUBufferUsage.UNIFORM, this.words.byteLength)
		this.sunlight = new Sunlight(device)
		this.tear = new Tear(device)
		const linear: GPUSamplerDescriptor = {magFilter: 'linear', minFilter: 'linear'}
		this.eyeGroup = groupOf(device, this.shadowLayout, [this.frameBuffer])
		this.shared = [
			this.frameBuffer,
			parts.grain,
			device.createSampler({
				...linear,
				addressModeU: 'repeat',
				addressModeV: 'repeat',
				maxAnisotropy: 4,
				mipmapFilter: 'linear'
			}),
			this.sunlight.still,
			device.createSampler({...linear, compare: 'less-equal'}),
			this.tear.buffer,
			device.createSampler(linear),
			this.sunlight.moving
		]
		// The pool cannot show itself while it is drawn: anything stands in for it.
		this.poolGroup = this.frameGroup(parts.grain)
	}

	// What every program of a picture reads, and what the pool shows.
	frameGroup(pool: GPUTexture) {
		return groupOf(this.device, this.frameLayout, [...this.shared, pool])
	}

	// Whether the land for this view was here. Otherwise the last picture stays.
	draw(scenery: Scenery, options: DrawOptions) {
		const time: number = options.time
		const page = scenery.paper.fit(Number.max(1, this.context.canvas.width), Number.max(1, this.context.canvas.height))
		const look = this.look(options, page)
		if (!scenery.land.step(look.eye[0], look.eye[2], {frame: this.frame, state: options.state, time})) return false
		const picture = options.picture()
		const painted = (picture.colour.style ?? 1) > 0
		const passes = new Passes(this.device, this.meter, this.clock)
		this.meter.watch.mark(Step.Encode)
		this.sunlight.aim(this.frame, look.eye, {cove: scenery.land.cove, hour: hourOf(options.sky)})
		this.tell(options, picture.colour, look, page)
		this.tint(options, scenery.land.cold(look.eye[0], look.eye[2]))
		aimSoil(this.frame, look.eye)
		this.pose(passes, look)
		this.tread(scenery.environment.contacts, time)
		this.device.queue.writeBuffer(this.frameBuffer, 0, this.words)
		scenery.begin(page)
		this.sunlight.shade(passes, this.eyeGroup, {cast: this.cast, scenery})
		scenery.ground(passes, this.eyeGroup)
		if (scenery.land.pool && painted) {
			drawPool(passes, page, pass => {
				pass.setBindGroup(0, this.poolGroup)
				this.cast.mirror(pass)
				scenery.echo(pass)
			})
		}
		scenery.draw(passes, page, this.cast)
		this.print(passes, page, scenery.paper, {glass: picture.glass, painted})
		passes.submit()
		return true
	}

	private look(options: DrawOptions, page: Page) {
		const [x, y, z, yaw, pitch, wide] = options.cam
		const aspect = page.width / page.height
		const angle = wide * (1 - options.state.punch)
		const look = {angle, aspect, eye: [x, y, z], sink: options.state.sink} satisfies Look
		projectEye({...look, fov: angle, out: this.frame.viewProj, pitch, reach: this.frame.reach, yaw})
		lightHour(this.frame, hourOf(options.sky), {calm: options.state.calm})
		return look
	}

	// The colours of the light at this hour, in this weather and place.
	private tint(options: DrawOptions, cold: number) {
		this.mood.step(hourOf(options.sky), options.time, cold)
		this.frame.mood.set(this.mood.words)
		this.frame.wet.set([this.mood.wet])
	}

	// The fight in the picture's numbers.
	private tell(options: DrawOptions, paint: RenderStateOptions, look: Look, page: Page) {
		const frame: Frame = this.frame
		const ebb: Ebb = paint.ebb ?? {radius: 0, x: 0, y: 0, z: 0}
		const zone: Zone = paint.zone ?? {hole: 0, radius: 0, rim: 0, wash: 0, x: 0, z: 0}
		const [x, y, z, cloak] = options.state.hero
		frame.eye.set(look.eye)
		frame.time.set([options.time])
		frame.screen.set([page.width, page.height])
		frame.style.set([paint.style ?? 1])
		frame.hero.set([x, y, z])
		frame.aloft.set([smooth(options.state.alt, 1.6, 3)])
		frame.cloak.set([cloak])
		frame.fight.set(paint.fight ?? [0, 0])
		frame.cage.set(paint.cage ?? NO_CAGE)
		frame.brush.set(paint.brush ?? NO_BRUSH)
		frame.rim.set([zone.rim, zone.hole])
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
		const count = this.cast.soles(this.frame.feet)
		this.frame.footCount.set([count])
		indexContacts(this.masks, {count, feet: this.frame.feet}, heels, time)
	}

	private print(
		passes: Passes,
		page: Page,
		paper: Paper,
		options: {readonly glass: ReturnType<DrawOptions['picture']>['glass']; readonly painted: boolean}
	) {
		if (options.painted) {
			paper.bloom(passes, page)
			paper.look(passes, page)
		}
		const seamless = this.seamless()
		paper.print(passes, page, {
			inkless: seamless && !this.reclaims(),
			over: pass => {
				this.effects(pass)
				options.glass(pass, this.frame.viewProj)
			},
			rainless: f32(this.frame.rain, 0) <= 0,
			seamless,
			view: this.context.getCurrentTexture().createView()
		})
	}

	// Whether all is paint, and no torn edge crosses the picture.
	private seamless() {
		const frame: Frame = this.frame
		return f32(frame.style, 0) >= 1 && f32(frame.zone, 2) <= 0 && f32(frame.ebb, 3) <= 0
	}

	// Whether stones in the picture are still ink, until the fire of their shrine brings their colour back.
	private reclaims() {
		const frame: Frame = this.frame
		if (f32(frame.shrine, 3) <= 0.5 || f32(frame.shrine, 2) >= 19) return false
		return seesFrom(f32(frame.eye, 0), f32(frame.eye, 2), frame.viewProj)(
			f32(frame.shrine, 0),
			f32(frame.shrine, 1),
			19
		)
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
	const grain = yield* Effect.forkScoped(synthesize(512))
	const asked = performance.now()
	const opened = yield* openDevice(canvas)
	const device: GPUDevice = opened.device
	yield* Effect.promise(() => device.lost).pipe(
		Effect.map(lost => options.onDeviceLost(lost.reason)),
		Effect.forkScoped
	)
	const meter = new Meter(device, options.watch)
	const layouts = layoutsOf(device)
	const noise = yield* Fiber.join(grain)
	timed('device', asked)
	const compiled = performance.now()
	const ready = MutableRef.make(0)
	const glass = {depthFormat: 'depth24plus', format: opened.format} as const
	const programs = yield* buildFigurePrograms({
		device,
		frame: layouts.frame,
		glass,
		onProgram() {
			options.onProgram(MutableRef.incrementAndGet(ready) / FIGURE_PROGRAMS)
		},
		shadow: layouts.shadow
	})
	options.onCompile('figures', FIGURE_PROGRAMS, compiled, performance.now() - compiled)
	timed('firstPrograms', compiled)
	return new Engine({
		...opened,
		cast: new Cast(device, programs),
		glass,
		grain: uploadLevels(device, {format: 'rgba8unorm', height: 512, held: Held.Atlas, width: 512}, [noise]),
		layouts,
		meter,
		options
	})
})
