import {Array, Effect, Fiber, MutableRef, Number, Option, Predicate, Record, pipe} from 'effect'

import {synthesize} from './brushwork.ts'
import {createCast} from './cast.ts'
import type {CastRenderer} from './cast.ts'
import {ChipClock} from './chip-clock.ts'
import type {GpuPass, Times} from './chip-clock.ts'
import commonWgsl from './common.wgsl?raw'
import {indexContacts, MASK_WORDS} from './contacts.ts'
import {ANSWER, ownDevice} from './device.ts'
import {hourOf} from './hour.ts'
import {Held, Meter} from './meter.ts'
import type {Timer} from './meter.ts'
import {FRAME, fillLight, projectMatrix} from './palette.ts'
import {clipPool, poolBounds} from './pool.ts'
import {Receivers} from './receivers.ts'
import {Shader} from './shader.ts'

import {f32, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Sky} from '#rules/weather.ts'
import {WIND_UNIT} from '#rules/weather.ts'
import {ACTORS} from '#rules/wire.ts'
import {timed} from '#stage/phases.ts'
import {Step} from '#stage/steps.ts'
import {standsStill} from '#stretch/signs.ts'

const NO_ZONE: Zone = {hole: 0, radius: 0, rim: 0, wash: 0, x: 0, z: 0}
const NO_EBB: Ebb = {radius: 0, x: 0, y: 0, z: 0}
export type Zone = {
	// Metres round its middle that are colour again.
	readonly hole: number
	readonly radius: number
	// How its edge is torn.
	readonly rim: number
	readonly wash: number
	readonly x: number
	readonly z: number
}
export type Ebb = {readonly radius: number; readonly x: number; readonly y: number; readonly z: number}

export class RenderError {
	readonly _tag = 'RenderError'
	readonly cause: unknown
	readonly message: string
	constructor(options: {readonly cause: unknown; readonly message: string}) {
		this.cause = options.cause
		this.message = options.message
	}
}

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

export type Journey = {readonly frame: Float32Array; readonly state: RenderStateOptions; readonly time: number}
export type Landmark = {
	readonly destroy: () => void
	readonly heels: readonly Float32Array[]
	readonly light: (
		encoder: GPUCommandEncoder,
		stamp: Pick<GPUComputePassDescriptor, 'timestampWrites'>
	) => {readonly whole: boolean}
	readonly mirror: (pass: GPURenderPassEncoder) => void
	readonly paint: (pass: GPURenderPassEncoder, frame: Float32Array) => void
	readonly prepare: (
		encoder: GPUCommandEncoder,
		frame: GPUBindGroup,
		width: number,
		height: number,
		stamps: {
			readonly bloom: Option.Option<Pick<GPURenderPassDescriptor, 'timestampWrites'>>
			readonly cull: Pick<GPUComputePassDescriptor, 'timestampWrites'>
			readonly late: () => Pick<GPURenderPassDescriptor, 'timestampWrites'>
			readonly pyramid: () => Pick<GPUComputePassDescriptor, 'timestampWrites'>
			readonly scene: Pick<GPURenderPassDescriptor, 'timestampWrites'>
		}
	) => GPUTextureView
	readonly shadow: (
		pass: GPURenderPassEncoder,
		snapshot: {readonly frame: Float32Array<ArrayBuffer>; readonly refresh: boolean}
	) => void
	readonly step: (
		x: number,
		z: number,
		view: Float32Array,
		journey: Journey
	) => {readonly mirror: boolean; readonly ready: boolean}
}

export type DrawOptions = {
	readonly cam: CameraTuple
	readonly landmark: Landmark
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

// ShaderText keeps only the declarations each material actually uses.
export function worldShader(device: GPUDevice, label: string, material = '') {
	return new Shader(device, label, Array.join([commonWgsl, material], '\n'))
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

const NO_BRUSH = new Float32Array(48)
const NO_CAGE = new Float32Array(8)

export type Engine = {
	// Who is to be seen is written here before each picture.
	readonly cast: CastRenderer
	readonly destroy: () => void
	readonly device: GPUDevice
	readonly draw: (options: DrawOptions) => boolean
	readonly fence: () => number
	readonly frameBuffer: GPUBuffer
	readonly frameLayout: GPUBindGroupLayout
	readonly glass: GlassPassInfo
	readonly meter: Meter
	readonly shadowLayout: GPUBindGroupLayout
}
type ScreenTargets = {
	readonly attachments: readonly GPUTexture[]
	readonly glass: GPUTexture
	readonly glassZ: GPUTexture
	readonly h: number
	readonly mirrorGroup: GPUBindGroup
	readonly paperGroup: GPUBindGroup
	readonly w: number
}
function depthView(tex: GPUTexture, options: {readonly store: boolean}) {
	return {
		depthClearValue: 1,
		depthLoadOp: 'clear' as const,
		depthStoreOp: options.store ? ('store' as const) : ('discard' as const),
		view: tex.createView()
	} satisfies GPURenderPassDepthStencilAttachment
}
function stampSpread(stamp: Option.Option<GPURenderPassTimestampWrites>) {
	return Option.match(stamp, {onNone: Record.empty, onSome: timestampWrites => ({timestampWrites})})
}

function stampOf(clock: Option.Option<ChipClock>, name: GpuPass) {
	return Option.map(clock, one => one.pass(name))
}

function writeTearStrike(options: {
	readonly angle: number
	readonly aspect: number
	readonly bladeBuf: GPUBuffer
	readonly cut: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly flip: boolean
	readonly queue: GPUQueue
	readonly strike: Float32Array
	readonly view: Float32Array
}) {
	const invX = Math.tan(options.angle * 0.5) * options.aspect
	const invY = Math.tan(options.angle * 0.5)
	forRange(0, 4, j => {
		options.strike.set(
			[
				f32(options.view, 4 * j) * invX,
				f32(options.view, Number.increment(4 * j)) * invY,
				-f32(options.view, 4 * j + 3)
			],
			4 * j
		)
	})
	Option.map(options.cut, cut => {
		const w = Number.max(
			1e-5,
			f32(options.view, 3) * cut.x +
				f32(options.view, 7) * cut.y +
				f32(options.view, 11) * cut.z +
				f32(options.view, 15)
		)
		const cx =
			((f32(options.view, 0) * cut.x +
				f32(options.view, 4) * cut.y +
				f32(options.view, 8) * cut.z +
				f32(options.view, 12)) /
				w) *
			invY *
			options.aspect
		const cy =
			((f32(options.view, 1) * cut.x +
				f32(options.view, 5) * cut.y +
				f32(options.view, 9) * cut.z +
				f32(options.view, 13)) /
				w) *
			invY
		const ang = 0.97 - cut.a
		const cosA = Math.cos(ang)
		const sinA = Math.sin(ang)
		forRange(0, 4, col => {
			const j = col * 4
			const sz = f32(options.strike, j + 2)
			const sx = f32(options.strike, j) + cx * sz
			const sy = f32(options.strike, Number.increment(j)) + cy * sz
			options.strike.set([cosA * sx - sinA * sy + (0.01 / 7) * sz, sinA * sx + cosA * sy + (1 / 7) * sz], j)
		})
	})
	options.strike.set([options.flip ? -1 : 1], 15)
	options.queue.writeBuffer(options.bladeBuf, 0, options.strike)
}

function writeGround(frame: Float32Array, state: RenderStateOptions) {
	const zone = state.zone ?? NO_ZONE
	const ebb = state.ebb ?? NO_EBB
	frame.set(state.cage ?? NO_CAGE, 108)
	frame.set(state.brush ?? NO_BRUSH, 116)
	frame.set([zone.rim, zone.hole], 82)
	frame.set([zone.x, zone.z, zone.radius, zone.wash, ebb.x, ebb.y, ebb.z, ebb.radius], 96)
}

function fieldOfView(camFov: number, aspect: number, punch = 0) {
	return (camFov > 0 ? camFov : Number.clamp(1.2 / aspect, {maximum: 1.39, minimum: 1.04})) * (1 - punch)
}

function writeFrameState(options: {
	readonly angle: number
	readonly aspect: number
	readonly bladeBuf: GPUBuffer
	readonly eye: Vec3
	readonly frame: Float32Array
	readonly night: number
	readonly queue: GPUQueue
	readonly rain: number
	readonly state: RenderStateOptions
	readonly strike: Float32Array
	readonly targets: ScreenTargets
	readonly time: number
	readonly view: Float32Array
	readonly wasCut: boolean
}) {
	const [x, y, z0] = options.eye
	const styleValue = options.state.style ?? 1
	options.frame.set([x, y, z0, options.time, options.targets.w, options.targets.h], 48)
	options.frame.set([styleValue, options.rain, options.night], 56)
	options.frame.set(options.state.hero ?? [...options.eye, 0], 76)
	writeGround(options.frame, options.state)
	const tear = styleValue > 0 && styleValue < 1
	const cut = options.state.cut ?? Option.none()
	if (tear && (!options.wasCut || Option.isSome(cut))) {
		writeTearStrike({
			angle: options.angle,
			aspect: options.aspect,
			bladeBuf: options.bladeBuf,
			cut,
			flip: options.state.flip === true,
			queue: options.queue,
			strike: options.strike,
			view: options.view
		})
	}
	return tear
}
export const createEngine = Effect.fn('Render.createEngine')(function* (
	canvas: HTMLCanvasElement,
	options: EngineOptions
) {
	if (Predicate.isUndefined(navigator.gpu)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU is unavailable in this browser'}))
	}
	const grain = yield* Effect.forkScoped(synthesize())
	const gpu = navigator.gpu
	const asked = performance.now()
	const adapter = yield* Effect.raceFirst(
		Effect.tryPromise({
			catch: cause => new RenderError({cause, message: 'Could not request WebGPU adapter'}),
			try: () => gpu.requestAdapter({powerPreference: 'high-performance'})
		}),
		standsStill('The graphics', MutableRef.make(0), ANSWER)
	)
	if (Predicate.isNull(adapter)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU adapter unavailable'}))
	}

	const requiredFeatures = Array.filter<GPUFeatureName>(['texture-compression-astc', 'timestamp-query'], feature =>
		adapter.features.has(feature)
	)
	const device = yield* ownDevice(
		Effect.tryPromise({
			catch: cause => new RenderError({cause, message: 'Could not request WebGPU device'}),
			try: () => adapter.requestDevice({requiredFeatures})
		})
	)

	const meter = new Meter(device, options.watch)

	if (Predicate.isNotUndefined(options.onDeviceLost)) {
		const notify = options.onDeviceLost
		yield* Effect.promise(() => device.lost).pipe(
			Effect.map(lostDetail => {
				notify(lostDetail.reason)
			}),
			Effect.forkScoped
		)
	}

	const rawContext = canvas.getContext('webgpu')
	if (Predicate.isNull(rawContext)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'Could not acquire WebGPU canvas context'}))
	}
	const context: GPUCanvasContext = rawContext

	const format = gpu.getPreferredCanvasFormat()
	const depthFormat: GPUTextureFormat = 'depth24plus'
	context.configure({alphaMode: 'opaque', device, format})

	const clock = pipe(
		Option.fromUndefinedOr(options.onTimes),
		Option.filter(() => device.features.has('timestamp-query')),
		Option.map(tell => new ChipClock(device, tell))
	)

	const VF = GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT

	const fullLayout = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {type: 'uniform'}, visibility: VF},
			{binding: 1, texture: {}, visibility: VF},
			{binding: 2, sampler: {}, visibility: VF},
			{binding: 3, texture: {sampleType: 'depth'}, visibility: VF},
			{binding: 5, sampler: {type: 'comparison'}, visibility: VF},
			{binding: 8, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 9, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 13, sampler: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 16, texture: {sampleType: 'depth'}, visibility: VF}
		]
	})

	const basicLayout = device.createBindGroupLayout({entries: [{binding: 0, buffer: {type: 'uniform'}, visibility: VF}]})

	const mirrorScale = options.mobile === true ? 0.25 : 0.32
	const work = {ready: 0, total: 6}
	const owned = Array.empty<GPUBuffer | GPUTexture>()
	function own(resource: GPUBuffer | GPUTexture) {
		owned[owned.length] = resource
	}

	function makeBuffer(usage: number, size: number) {
		const buf = device.createBuffer({size, usage: usage + GPUBufferUsage.COPY_DST})
		own(buf)
		return buf
	}

	function makeTexture(
		width: number,
		height: number,
		fmt: GPUTextureFormat = format,
		flags: number = GPUTextureUsage.RENDER_ATTACHMENT,
		label: string = Held.Target
	) {
		const usage = flags === GPUTextureUsage.RENDER_ATTACHMENT ? flags + GPUTextureUsage.TRANSIENT_ATTACHMENT : flags
		return device.createTexture({format: fmt, label, size: [width, height], usage})
	}

	const wrap = device.createSampler({
		addressModeU: 'repeat',
		addressModeV: 'repeat',
		magFilter: 'linear',
		maxAnisotropy: 4,
		minFilter: 'linear',
		mipmapFilter: 'linear'
	})
	const compare = device.createSampler({compare: 'less-equal', magFilter: 'linear', minFilter: 'linear'})
	const clampEdge = device.createSampler({magFilter: 'linear', minFilter: 'linear'})

	const [noise] = yield* Fiber.join(grain)
	const random = device.createTexture({
		format: 'rgba8unorm',
		label: Held.Atlas,
		size: [512, 512],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	device.queue.writeTexture({texture: random}, noise, {bytesPerRow: 2048}, [512, 512])
	own(random)

	timed('device', asked)
	const compiled = performance.now()

	const cast = yield* createCast({
		common: commonWgsl,
		depthFormat,
		device,
		format,
		frameLayout: fullLayout,
		onProgram() {
			work.ready += 1
			options.onProgram?.(Number.min(1, work.ready / work.total))
		},
		shadowDepthFormat: 'depth16unorm',
		shadowLayout: basicLayout
	})
	options.onCompile?.('figures', work.total, compiled, performance.now() - compiled)
	timed('firstPrograms', compiled)
	const frame = new Float32Array(FRAME + ACTORS * 8 + MASK_WORDS)
	const contacts = frame.subarray(FRAME, FRAME + ACTORS * 8)
	const masks = new Uint32Array(frame.buffer, contacts.byteOffset + contacts.byteLength)
	const strike = new Float32Array(16)
	const frameBuf = makeBuffer(GPUBufferUsage.UNIFORM, frame.byteLength)
	const bladeBuf = makeBuffer(GPUBufferUsage.UNIFORM, 64)
	const eyeGroup = device.createBindGroup({entries: [{binding: 0, resource: {buffer: frameBuf}}], layout: basicLayout})

	const depthBinding: number = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
	const shadow = makeTexture(2048, 2048, 'depth16unorm', depthBinding + GPUTextureUsage.COPY_DST, Held.Shadow)
	const movingDepth = makeTexture(2048, 2048, 'depth16unorm', depthBinding, Held.Shadow)
	own(movingDepth)
	own(shadow)
	const view = frame.subarray(0, 16)
	const sunView = frame.subarray(16, 32)
	const inverse = frame.subarray(32, 40)
	const screenTargets = MutableRef.make(Option.none<ScreenTargets>())

	function makeFrameBind(glassTex: GPUTexture) {
		return device.createBindGroup({
			entries: [
				{binding: 0, resource: {buffer: frameBuf}},
				{binding: 1, resource: random.createView()},
				{binding: 2, resource: wrap},
				{binding: 3, resource: shadow.createView()},
				{binding: 5, resource: compare},
				{binding: 8, resource: {buffer: bladeBuf}},
				{binding: 9, resource: glassTex.createView()},
				{binding: 13, resource: clampEdge},
				{binding: 16, resource: movingDepth.createView()}
			],
			layout: fullLayout
		})
	}

	const fallbackFence = MutableRef.make(0)
	// Project the whole basin from a fixed origin. A camera orbit must not
	// change which part of a board receives a shadow texel.
	const receivers = new Receivers()
	const drawing = {hour: -1, mirror: false, wasCut: false, x: 0, y: 0, z: 0}
	return {
		cast,
		destroy() {
			cast.destroy()
			Option.map(screenTargets.current, targets => {
				for (const tex of targets.attachments) tex.destroy()
			})
			for (const item of owned) item.destroy()
			Option.map(clock, one => {
				one.destroy()
			})
			context.unconfigure()
		},
		device,
		draw(drawOptions: DrawOptions) {
			const hour = hourOf(drawOptions.sky)
			const state = drawOptions.state ?? {}

			const targets = pipe(
				screenTargets.current,
				Option.filter(existing => existing.w === canvas.width && existing.h === canvas.height),
				Option.getOrElse(() => {
					Option.map(screenTargets.current, prev => {
						for (const tex of prev.attachments) tex.destroy()
					})
					const safeW = Number.max(1, canvas.width)
					const safeH = Number.max(1, canvas.height)
					const mw = Number.max(1, Math.ceil(safeW * mirrorScale))
					const mh = Number.max(1, Math.ceil(safeH * mirrorScale))
					const glassTex = makeTexture(
						mw,
						mh,
						format,
						GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
					)
					const glassZ = makeTexture(mw, mh, depthFormat)
					const nextTargets: ScreenTargets = {
						attachments: [glassTex, glassZ],
						glass: glassTex,
						glassZ,
						h: safeH,
						mirrorGroup: makeFrameBind(random),
						paperGroup: makeFrameBind(glassTex),
						w: safeW
					}
					screenTargets.current = Option.some(nextTargets)
					return nextTargets
				})
			)

			const [x, y, z0, yaw, pitch, camFov] = drawOptions.cam
			const eye: Vec3 = [x, y, z0]
			const aspect = targets.w / targets.h
			const angle = fieldOfView(camFov, aspect, state.punch)
			const sink = state.sink ?? 0
			const mx = Math.hypot(1, 1 / (Math.tan(angle * 0.5) * aspect))
			const my = Math.hypot(1, 1 / Math.tan(angle * 0.5))
			projectMatrix({aspect, eye, fov: angle, inv: inverse, near: state.near, out: view, pitch, sink, yaw})
			fillLight({...hour, frame})

			frame.set([WIND_UNIT.x, WIND_UNIT.z, state.calm === true ? 0 : 1, drawOptions.sky.wind], 104)
			const land = drawOptions.landmark.step(x, z0, view, {frame, state, time: drawOptions.time})
			if (!land.ready) return false
			const picture = drawOptions.picture()
			const paint = {...picture.colour, ...state}
			const encoder = device.createCommandEncoder()
			meter.mark(Step.Encode)
			const refresh =
				drawing.hour !== hour.night ||
				Math.abs(x - drawing.x) > 9 ||
				Math.abs(z0 - drawing.z) > 9 ||
				Math.abs(y - drawing.y) > 12
			if (refresh) {
				drawing.hour = hour.night
				drawing.x = Math.floor(x / 8 + 0.5) * 8
				drawing.y = Math.floor(y / 8 + 0.5) * 8
				drawing.z = Math.floor(z0 / 8 + 0.5) * 8
				projectMatrix({
					aspect: 1,
					eye: [drawing.x + f32(frame, 60) * 110, drawing.y + f32(frame, 61) * 110, drawing.z + f32(frame, 62) * 110],
					fov: 0,
					out: sunView,
					pitch: -hour.sun[1],
					span: 29,
					yaw: hour.sun[0] + Math.PI
				})
			}
			drawing.wasCut = writeFrameState({
				angle,
				aspect,
				bladeBuf,
				eye,
				frame,
				night: hour.night,
				queue: device.queue,
				rain: hour.rain,
				state: paint,
				strike,
				targets,
				time: drawOptions.time,
				view,
				wasCut: drawing.wasCut
			})
			const skins = encoder.beginComputePass(stampSpread(stampOf(clock, 'skin')))
			cast.compute(skins, {
				eye,
				// Whether a ball, from the eye, is in the picture.
				sees(dx: number, dy: number, dz: number, r: number) {
					const depth = f32(view, 3) * dx + f32(view, 7) * dy + f32(view, 11) * dz

					return (
						depth + r > 0.1 &&
						Math.abs(f32(view, 0) * dx + f32(view, 8) * dz) < depth + mx * r &&
						Math.abs(f32(view, 1) * dx + f32(view, 5) * dy + f32(view, 9) * dz) < depth + my * r
					)
				},
				zoom: Math.hypot(f32(view, 1), f32(view, 5), f32(view, 9))
			})
			skins.end()
			frame[80] = cast.soles(contacts)
			indexContacts(masks, contacts, f32(frame, 80), drawOptions.landmark.heels, drawOptions.time)
			device.queue.writeBuffer(frameBuf, 0, frame)
			if (refresh || land.mirror !== drawing.mirror || !receivers.covers(eye, view, inverse, sink)) {
				drawing.mirror = land.mirror
				receivers.remember(eye, view, drawOptions.landmark.light(encoder, stampSpread(stampOf(clock, 'light'))))
				const sun = meter.pass(encoder, {
					colorAttachments: [],
					depthStencilAttachment: depthView(shadow, {store: true}),
					...stampSpread(stampOf(clock, 'staticShadow'))
				})
				drawOptions.landmark.shadow(sun, {frame, refresh})
				sun.end()
			}
			const motionPass = meter.pass(encoder, {
				colorAttachments: [],
				depthStencilAttachment: depthView(movingDepth, {store: true}),
				...stampSpread(stampOf(clock, 'movingShadow'))
			})
			motionPass.setBindGroup(0, eyeGroup)
			cast.shadow(motionPass)
			motionPass.end()
			// picture() has just recorded this frame's incoming heel strikes.
			if (land.mirror && (paint.style ?? 1) > 0) {
				Option.map(poolBounds(view, drawOptions.landmark.heels, drawOptions.time), pool => {
					const mirrorPass = meter.pass(encoder, {
						colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: targets.glass.createView()}],
						depthStencilAttachment: depthView(targets.glassZ, {store: false}),
						...stampSpread(stampOf(clock, 'reflection'))
					})
					clipPool(mirrorPass, targets.glass, pool)
					mirrorPass.setBindGroup(0, targets.mirrorGroup)
					cast.mirror(mirrorPass)
					mirrorPass.setBindGroup(0, targets.mirrorGroup)
					drawOptions.landmark.mirror(mirrorPass)
					mirrorPass.end()
				})
			}
			const depth = drawOptions.landmark.prepare(encoder, targets.paperGroup, targets.w, targets.h, {
				bloom: (paint.style ?? 1) > 0 ? Option.some(stampSpread(stampOf(clock, 'bloom'))) : Option.none(),
				cull: stampSpread(stampOf(clock, 'cull')),
				late: () => stampSpread(stampOf(clock, 'late')),
				pyramid: () => stampSpread(stampOf(clock, 'pyramid')),
				scene: stampSpread(stampOf(clock, 'scene'))
			})
			const swapView = context.getCurrentTexture().createView()
			const mainPass = meter.pass(encoder, {
				colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: swapView}],
				// The opaque scene already wrote this exact depth. Preserve it for strokes.
				depthStencilAttachment: {depthLoadOp: 'load', depthStoreOp: 'discard', view: depth},
				...stampSpread(stampOf(clock, 'impression'))
			})
			mainPass.setBindGroup(0, targets.paperGroup)

			drawOptions.landmark.paint(mainPass, frame)
			mainPass.setBindGroup(0, targets.paperGroup)
			options.effects?.(mainPass)
			picture.glass(mainPass, view)
			mainPass.end()
			Option.match(clock, {
				onNone: () => {
					device.queue.submit([encoder.finish()])
				},
				onSome: one => {
					one.submit(device.queue, encoder)
				}
			})
			return true
		},
		fence: () =>
			Option.match(clock, {onNone: () => MutableRef.incrementAndGet(fallbackFence), onSome: one => one.fence()}),
		frameBuffer: frameBuf,
		frameLayout: fullLayout,
		glass: {depthFormat, format},
		meter,
		shadowLayout: basicLayout
	} satisfies Engine
})
