import {Array, Effect, Function, MutableRef, Number, Option, Predicate, Record, pipe} from 'effect'

import {Air} from './air.ts'
import {createCast} from './cast.ts'
import type {CastRenderer} from './cast.ts'
import {ChipClock, GpuPass} from './chip-clock.ts'
import type {Times} from './chip-clock.ts'
import commonWgsl from './common.wgsl?raw'
import {hourOf} from './hour.ts'
import lookWgsl from './look.wgsl?raw'
import {FRAME, fillLight, makeNoiseTextureData, projectMatrix} from './palette.ts'
import {PAPER_BYTES, paintPaper} from './paper.ts'
import {Shader} from './shader.ts'
import shadowWgsl from './shadow.wgsl?raw'

import {clamp, f32, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Sky} from '#rules/weather.ts'
import {WIND} from '#rules/weather.ts'
import {timed} from '#stage/watch.ts'
import {standsStill} from '#stretch/signs.ts'

// Seconds the browser may take to hand over the graphics.
const ANSWER = 5
const NO_ZONE: Zone = {radius: 0, wash: 0, x: 0, z: 0}
const NO_EBB: Ebb = {radius: 0, x: 0, y: 0, z: 0}
export type Zone = {readonly radius: number; readonly wash: number; readonly x: number; readonly z: number}
export type Ebb = {readonly radius: number; readonly x: number; readonly y: number; readonly z: number}

export class Memory {
	bufferBytes = 0
	textureBytes = 0
	addBuffer(bytes: number) {
		this.bufferBytes += bytes
	}
	addTexture(bytes: number) {
		this.textureBytes += bytes
	}
}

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

// What opens so that he is seen: middle east and south, half sizes, turn, from which height to which, and how far.
export type Opening = readonly [number, number, number, number, number, number, number, number]

export type RenderStateOptions = {
	readonly brush?: Float32Array
	// The light in the nearest cage: place, strength and turn.
	readonly cage?: Float32Array
	readonly cut?: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly ebb?: Ebb
	readonly flip?: boolean
	readonly foe?: readonly [number, number, number, number]
	// Under the feet of the Doorman nearest to him, where the ground is dark: place and how wide.
	readonly heavy?: Float32Array
	readonly hero?: readonly [x: number, y: number, z: number, behind: number]
	readonly near?: number
	readonly open?: readonly Opening[]
	readonly punch?: number
	readonly red?: number
	readonly sink?: number
	// 1 is paint, 0 ink.
	readonly style?: number
	readonly zone?: Zone
}

export type Landmark = {
	readonly destroy: () => void
	readonly mirror: (pass: GPURenderPassEncoder) => void
	readonly paint: (pass: GPURenderPassEncoder) => void
	readonly prepare: (
		encoder: GPUCommandEncoder,
		frame: GPUBindGroup,
		width: number,
		height: number,
		stamps: {
			readonly bloom: Pick<GPURenderPassDescriptor, 'timestampWrites'>
			readonly scene: Pick<GPURenderPassDescriptor, 'timestampWrites'>
		}
	) => void
	readonly shadow: (pass: GPURenderPassEncoder, frame: GPUBindGroup) => void
	readonly step: (
		steps: readonly {readonly x: number; readonly y: number; readonly z: number}[],
		focus: {readonly x: number; readonly y: number; readonly z: number},
		time: number,
		options: {readonly calm: boolean}
	) => void
}

export type DrawOptions = {
	readonly cam: CameraTuple
	// Last thing over the picture.
	readonly glass?: (pass: GPURenderPassEncoder, viewProj: Float32Array<ArrayBuffer>) => void
	readonly landmark: Landmark
	readonly line?: number
	// Of the server's clock, which tells the hour and the weather.
	readonly seconds: number
	readonly sky: Readonly<Sky>
	readonly state?: RenderStateOptions
	// Of the pictures.
	readonly time: number
}

// ShaderText keeps only the declarations each material actually uses.
export function worldShader(device: GPUDevice, label: string, material = '') {
	return new Shader(device, label, Array.join([lookWgsl, material], '\n'))
}

export type EngineOptions = {
	readonly effects?: (pass: GPURenderPassEncoder, viewProj: Float32Array) => void
	readonly mobile?: boolean
	readonly onCompile?: (group: string, count: number, start: number, ms: number) => void
	readonly onDeviceLost?: (reason: string) => void
	readonly onProgram?: (ratio: number) => void
	readonly onTimes?: Times
}

export type GlassPassInfo = {
	readonly depthFormat: GPUTextureFormat
	readonly format: GPUTextureFormat
	readonly samples: number
}

// Nothing open: 32 numbers of the frame.
const CLOSED = new Float32Array(32)
const NO_BRUSH = new Float32Array(48)
const NO_CAGE = new Float32Array(8)

export type EngineMemory = {readonly buffers: number; readonly textures: number}

export type Engine = {
	// Who is to be seen is written here before each picture.
	readonly cast: CastRenderer
	readonly destroy: () => void
	readonly device: GPUDevice
	readonly draw: (options: DrawOptions) => void
	readonly fence: () => number
	readonly frameLayout: GPUBindGroupLayout
	readonly glass: GlassPassInfo
	readonly memory: () => EngineMemory
	readonly shadowLayout: GPUBindGroupLayout
	readonly stats: Memory
}
type ScreenTargets = {
	readonly attachments: readonly GPUTexture[]
	readonly byteLength: number
	readonly glass: GPUTexture
	readonly glassZ: GPUTexture
	readonly h: number
	readonly mirrorGroup: GPUBindGroup
	readonly msaa: Option.Option<GPUTexture>
	readonly paperGroup: GPUBindGroup
	readonly w: number
	readonly z: GPUTexture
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

function stampOf(clock: Option.Option<ChipClock>, id: number) {
	return Option.map(clock, one => one.pass(id))
}

function writeTearStrike(options: {
	readonly angle: number
	readonly aspect: number
	readonly bladeBuf: GPUBuffer
	readonly cut: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly flip: boolean
	readonly queue: GPUQueue
	readonly red: number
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
	options.strike.set([options.red], 3)
	options.strike.set([options.flip ? -1 : 1], 15)
	options.queue.writeBuffer(options.bladeBuf, 0, options.strike)
}

function writeGround(frame: Float32Array, state: RenderStateOptions) {
	const zone = state.zone ?? NO_ZONE
	const ebb = state.ebb ?? NO_EBB
	frame.set(state.cage ?? NO_CAGE, 296)
	frame.set(state.brush ?? NO_BRUSH, 304)
	frame.set(state.heavy ?? NO_CAGE, 284)
	frame.set([zone.x, zone.z, zone.radius, zone.wash, ebb.x, ebb.y, ebb.z, ebb.radius], 260)
	if (Predicate.isNotUndefined(state.foe)) frame.set(state.foe, 240)
}

function fieldOfView(camFov: number, aspect: number, punch = 0) {
	return (camFov > 0 ? camFov : Number.clamp(1.2 / aspect, {maximum: 1.39, minimum: 1.04})) * (1 - punch)
}

function writeFrameState(options: {
	readonly anchor: readonly [number, number, number, number, number, number]
	readonly angle: number
	readonly aspect: number
	readonly bladeBuf: GPUBuffer
	readonly dpr: number
	readonly drawOptions: DrawOptions
	readonly eye: Vec3
	readonly frame: Float32Array
	readonly ink: number
	readonly line: number
	readonly night: number
	readonly open: readonly Opening[]
	readonly queue: GPUQueue
	readonly rain: number
	readonly soles: readonly number[]
	readonly strike: Float32Array
	readonly targets: ScreenTargets
	readonly time: number
	readonly view: Float32Array
	readonly wasCut: boolean
}) {
	const [x, y, z0] = options.eye
	const state: RenderStateOptions = options.drawOptions.state ?? {}
	const styleValue = 1 - options.ink
	options.frame.set(
		[
			x,
			y,
			z0,
			options.time,
			options.targets.w,
			options.targets.h,
			options.dpr,
			options.open.length,
			styleValue,
			options.rain,
			options.night,
			0
		],
		48
	)
	options.frame.set(options.drawOptions.state?.hero ?? [...options.eye, 0], 80)
	options.frame.set([0, options.line, options.anchor[1] - 1.66, 0], 148)
	options.frame.set([0, 1, 0, 0], 156)
	options.frame.set([options.anchor[0], options.anchor[1] - 1.66, options.anchor[2], options.drawOptions.seconds], 204)
	options.frame.set(CLOSED, 208)
	options.frame.set(Array.flatten(options.open), 208)
	options.frame.set(options.soles, 244)
	writeGround(options.frame, state)
	const tear = styleValue > 0 && styleValue < 1
	const cut = state.cut ?? Option.none()
	if (tear && (!options.wasCut || Option.isSome(cut))) {
		writeTearStrike({
			angle: options.angle,
			aspect: options.aspect,
			bladeBuf: options.bladeBuf,
			cut,
			flip: state.flip === true,
			queue: options.queue,
			red: state.red ?? 0,
			strike: options.strike,
			view: options.view
		})
	}
	return tear
}
export const createEngine = Effect.fn('Render.createEngine')(function* (
	canvas: HTMLCanvasElement,
	options: EngineOptions = {}
) {
	if (Predicate.isUndefined(navigator.gpu)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU is unavailable in this browser'}))
	}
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
	const device = yield* Effect.raceFirst(
		Effect.tryPromise({
			catch: cause => new RenderError({cause, message: 'Could not request WebGPU device'}),
			try: () => adapter.requestDevice({requiredFeatures})
		}),
		standsStill('The graphics', MutableRef.make(0), ANSWER)
	)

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
		device.destroy()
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
	const airShader = worldShader(device, 'Air')

	const VF = GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT

	const fullLayout = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {type: 'uniform'}, visibility: VF},
			{binding: 1, texture: {}, visibility: VF},
			{binding: 2, sampler: {}, visibility: VF},
			{binding: 3, texture: {sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 4, texture: {viewDimension: '2d-array'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 5, sampler: {type: 'comparison'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 8, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 9, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 10, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 13, sampler: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 14, texture: {viewDimension: '3d'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 16, texture: {sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT}
		]
	})

	const basicLayout = device.createBindGroupLayout({entries: [{binding: 0, buffer: {type: 'uniform'}, visibility: VF}]})
	const mainSamples = options.mobile === true ? 1 : 4
	const mirrorScale = options.mobile === true ? 0.25 : 0.32
	const work = {ready: 0, total: 12}
	function done() {
		work.ready += 1
		options.onProgram?.(Number.min(1, work.ready / work.total))
	}
	const timedGroup = Effect.fnUntraced(function* <A, E>(group: string, count: number, task: Effect.Effect<A, E>) {
		const start = performance.now()
		const out = yield* task
		const ms = performance.now() - start
		timed(`compile.${group}`, start)
		options.onCompile?.(group, count, start, ms)
		return out
	})
	const owned = Array.empty<GPUBuffer | GPUTexture>()
	function own(resource: GPUBuffer | GPUTexture) {
		owned[owned.length] = resource
	}
	const stats = new Memory()

	function makeBuffer(usage: number, source: ArrayBufferView | number) {
		const size = Predicate.isNumber(source) ? source : source.byteLength
		const aligned = Number.max(4, Math.ceil(size / 4) * 4)
		const buf = device.createBuffer({
			mappedAtCreation: !Predicate.isNumber(source),
			size: aligned,
			usage: usage + GPUBufferUsage.COPY_DST
		})
		if (!Predicate.isNumber(source)) {
			new Uint8Array(buf.getMappedRange()).set(new Uint8Array(source.buffer, source.byteOffset, size))
			buf.unmap()
		}
		own(buf)
		stats.addBuffer(aligned)
		return buf
	}

	function makeTexture(
		width: number,
		height: number,
		fmt: GPUTextureFormat = format,
		samples = 1,
		flags: number = GPUTextureUsage.RENDER_ATTACHMENT
	) {
		const usage = flags === GPUTextureUsage.RENDER_ATTACHMENT ? flags + GPUTextureUsage.TRANSIENT_ATTACHMENT : flags
		return device.createTexture({format: fmt, sampleCount: samples, size: [width, height], usage})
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

	const noise = makeNoiseTextureData()
	const random = device.createTexture({
		format: 'rgba8unorm',
		size: [256, 256],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	device.queue.writeTexture({texture: random}, noise, {bytesPerRow: 1024}, [256, 256])
	own(random)
	stats.addTexture(256 * 256 * 4)

	timed('device', asked)
	const compiled = performance.now()

	const [airPipe, cast, paper] = yield* Effect.all(
		[
			timedGroup(
				'air',
				1,
				Effect.tap(
					Effect.tryPromise({
						catch: cause => new RenderError({cause, message: 'Air pipeline failed'}),
						try: () => device.createComputePipelineAsync({compute: airShader.stage('airTable'), layout: 'auto'})
					}),
					() => Effect.sync(done)
				)
			),
			timedGroup(
				'figures',
				7,
				createCast({
					common: commonWgsl,
					depthFormat,
					device,
					format,
					frameLayout: fullLayout,
					onProgram: done,
					samples: mainSamples,
					shadowCommon: shadowWgsl,
					shadowDepthFormat: 'depth16unorm',
					shadowLayout: basicLayout
				})
			),
			timedGroup('paper', 4, paintPaper(device, random, wrap, done))
		],
		{concurrency: 'unbounded'}
	)
	timed('firstPrograms', compiled)
	const frame = new Float32Array(FRAME)
	const palette = new Float32Array(24)
	const strike = new Float32Array(16)
	const frameBuf = makeBuffer(GPUBufferUsage.UNIFORM, frame.byteLength)
	const palBuf = makeBuffer(GPUBufferUsage.UNIFORM, 96)
	const bladeBuf = makeBuffer(GPUBufferUsage.UNIFORM, 64)
	const eyeGroup = device.createBindGroup({entries: [{binding: 0, resource: {buffer: frameBuf}}], layout: basicLayout})

	own(paper)
	stats.addTexture(PAPER_BYTES)
	const depthBinding: number = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
	const shadow = makeTexture(2048, 2048, 'depth16unorm', 1, depthBinding + GPUTextureUsage.COPY_DST)
	const movingDepth = makeTexture(2048, 2048, 'depth16unorm', 1, depthBinding)
	own(movingDepth)
	stats.addTexture(2048 * 2048 * 4 + 128 * 16 * 4 * 8)
	own(shadow)
	const air = new Air(device, airPipe, frameBuf)
	own(air.table)
	const view = frame.subarray(0, 16)
	const sunView = frame.subarray(16, 32)
	const inverse = frame.subarray(32, 48)
	const screenTargets = MutableRef.make(Option.none<ScreenTargets>())

	function makeFrameBind(glassTex: GPUTexture, buffer: GPUBuffer) {
		return device.createBindGroup({
			entries: [
				{binding: 0, resource: {buffer}},
				{binding: 1, resource: random.createView()},
				{binding: 2, resource: wrap},
				{binding: 3, resource: shadow.createView()},
				{binding: 4, resource: paper.createView()},
				{binding: 5, resource: compare},
				{binding: 8, resource: {buffer: bladeBuf}},
				{binding: 9, resource: glassTex.createView()},
				{binding: 10, resource: {buffer: palBuf}},
				{binding: 13, resource: clampEdge},
				{binding: 14, resource: air.table.createView()},
				{binding: 16, resource: movingDepth.createView()}
			],
			layout: fullLayout
		})
	}

	const fallbackFence = MutableRef.make(0)
	const anchorState = {wasCut: false}
	// The lagoon is a single static mesh. Renew its shadow only when the camera
	// moves beyond the centre of the projection or the sun changes.
	const anchor: [number, number, number, number, number, number] = [Infinity, 0, 0, 0, 0, 0]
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
			device.destroy()
		},
		device,
		draw(drawOptions: DrawOptions) {
			const hour = hourOf(drawOptions.sky)
			const state = drawOptions.state ?? {}
			const line = drawOptions.line ?? 2
			const ink = 1 - (state.style ?? 1)
			const targets = pipe(
				screenTargets.current,
				Option.filter(existing => existing.w === canvas.width && existing.h === canvas.height),
				Option.getOrElse(() => {
					const prevBytes = Option.match(screenTargets.current, {
						onNone: Function.constant(0),
						onSome: prev => {
							for (const tex of prev.attachments) tex.destroy()
							return prev.byteLength
						}
					})
					const safeW = Number.max(1, canvas.width)
					const safeH = Number.max(1, canvas.height)
					const msaaSamples = mainSamples > 1 ? mainSamples : 0
					const msaa = pipe(
						msaaSamples,
						Option.liftPredicate(n => n > 1),
						Option.map(samples => makeTexture(safeW, safeH, format, samples))
					)
					const zTex = makeTexture(safeW, safeH, depthFormat, mainSamples)
					const mw = Number.max(1, Math.ceil(safeW * mirrorScale))
					const mh = Number.max(1, Math.ceil(safeH * mirrorScale))
					const glassTex = makeTexture(
						mw,
						mh,
						format,
						1,
						GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
					)
					const glassZ = makeTexture(mw, mh, depthFormat)
					const byteLength = safeW * safeH * (msaaSamples + mainSamples) * 4 + mw * mh * 8
					stats.addTexture(byteLength - prevBytes)
					const nextTargets: ScreenTargets = {
						attachments: [...Option.toArray(msaa), zTex, glassTex, glassZ],
						byteLength,
						glass: glassTex,
						glassZ,
						h: safeH,
						mirrorGroup: makeFrameBind(random, frameBuf),
						msaa,
						paperGroup: makeFrameBind(glassTex, frameBuf),
						w: safeW,
						z: zTex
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
			projectMatrix({aspect, eye, fov: angle, gate: 0, inv: inverse, near: state.near, out: view, pitch, sink, yaw})
			fillLight({...hour, frame, palette})

			frame.set([WIND.x, WIND.z, 0.68 * hour.wind, 1], 292)
			const sx = f32(frame, 60)
			const sy = f32(frame, 61)
			const sz = f32(frame, 62)
			const dpr = targets.w / (canvas.clientWidth > 0 ? canvas.clientWidth : targets.w)
			const encoder = device.createCommandEncoder()
			const refresh =
				Math.hypot(x - anchor[0], y - anchor[1], z0 - anchor[2]) > 6 ||
				Math.hypot(sx - anchor[3], sy - anchor[4], sz - anchor[5]) > 0.028
			if (refresh) {
				anchor[0] = x
				anchor[1] = y
				anchor[2] = z0
				anchor[3] = sx
				anchor[4] = sy
				anchor[5] = sz
				projectMatrix({
					aspect: 1,
					eye: [x + sx * 110, y + sy * 110, z0 + sz * 110],
					fov: 0,
					out: sunView,
					pitch: -Math.asin(clamp(sy, -1, 1)),
					span: 29,
					yaw: Math.atan2(-sx, -sz)
				})
			}
			const open = state.open ?? []
			anchorState.wasCut = writeFrameState({
				anchor,
				angle,
				aspect,
				bladeBuf,
				dpr,
				drawOptions,
				eye,
				frame,
				ink,
				line,
				night: hour.night,
				open,
				queue: device.queue,
				rain: hour.rain,
				soles: cast.soles(),
				strike,
				targets,
				time: drawOptions.time,
				view,
				wasCut: anchorState.wasCut
			})
			const skins = encoder.beginComputePass(
				Option.match(stampOf(clock, GpuPass.Skin), {
					onNone: Function.constUndefined,
					onSome: timestampWrites => ({timestampWrites})
				})
			)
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
			device.queue.writeBuffer(frameBuf, 0, frame)
			device.queue.writeBuffer(palBuf, 0, palette)
			air.update(
				encoder,
				frame,
				Option.map(clock, one => () => one.pass(GpuPass.Air))
			)

			if (refresh) {
				const sun = encoder.beginRenderPass({
					colorAttachments: [],
					depthStencilAttachment: depthView(shadow, {store: true}),
					...stampSpread(stampOf(clock, GpuPass.SunShade))
				})
				drawOptions.landmark.shadow(sun, eyeGroup)
				sun.end()
			}
			const motionPass = encoder.beginRenderPass({
				colorAttachments: [],
				depthStencilAttachment: depthView(movingDepth, {store: true}),
				...stampSpread(stampOf(clock, GpuPass.MovingShadow))
			})
			motionPass.setBindGroup(0, eyeGroup)
			cast.shadow(motionPass)
			motionPass.end()
			const mirrorPass = encoder.beginRenderPass({
				colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: targets.glass.createView()}],
				depthStencilAttachment: depthView(targets.glassZ, {store: false}),
				...stampSpread(stampOf(clock, GpuPass.Mirror))
			})
			mirrorPass.setBindGroup(0, targets.mirrorGroup)
			cast.mirror(mirrorPass)
			mirrorPass.setBindGroup(0, targets.mirrorGroup)
			drawOptions.landmark.mirror(mirrorPass)
			mirrorPass.end()
			drawOptions.landmark.prepare(encoder, targets.paperGroup, targets.w, targets.h, {
				bloom: stampSpread(stampOf(clock, GpuPass.LagoonBloom)),
				scene: stampSpread(stampOf(clock, GpuPass.LagoonScene))
			})
			const swapView = context.getCurrentTexture().createView()
			const mainColor: GPURenderPassColorAttachment = Option.match(targets.msaa, {
				onNone: () => ({loadOp: 'clear', storeOp: 'store', view: swapView}),
				onSome: msaa => ({loadOp: 'clear', resolveTarget: swapView, storeOp: 'discard', view: msaa.createView()})
			})
			const mainPass = encoder.beginRenderPass({
				colorAttachments: [mainColor],
				depthStencilAttachment: depthView(targets.z, {store: false}),
				...stampSpread(stampOf(clock, GpuPass.Main))
			})
			mainPass.setBindGroup(0, targets.paperGroup)

			cast.draw(mainPass, line, true)
			mainPass.setBindGroup(0, targets.paperGroup)
			drawOptions.landmark.paint(mainPass)
			mainPass.setBindGroup(0, targets.paperGroup)
			cast.reveal(mainPass, line)
			cast.lines(mainPass)
			mainPass.setBindGroup(0, targets.paperGroup)
			options.effects?.(mainPass, view)
			drawOptions.glass?.(mainPass, view)
			mainPass.end()
			Option.match(clock, {
				onNone: () => {
					device.queue.submit([encoder.finish()])
				},
				onSome: one => {
					one.submit(device.queue, encoder)
				}
			})
		},
		fence: () =>
			Option.match(clock, {onNone: () => MutableRef.incrementAndGet(fallbackFence), onSome: one => one.fence()}),
		frameLayout: fullLayout,
		glass: {depthFormat, format, samples: mainSamples},
		memory: () => ({
			buffers: stats.bufferBytes + cast.bufferBytes(),
			textures: stats.textureBytes + cast.textureBytes()
		}),
		shadowLayout: basicLayout,
		stats
	} satisfies Engine
})
