import {Array, Effect, MutableHashMap, Number, Option, Predicate, Struct, pipe} from 'effect'

import bandShader from './cast-band.wgsl?raw'
import paintShader from './cast-paint.wgsl?raw'
import shadowShader from './cast-shadow.wgsl?raw'
import skinShader from './cast-skin.wgsl?raw'
import {Crowd} from './crowd.ts'
import {FigureModel, FigureSlot, FigureStore, RIBBONS, STUFFS, TONES, drawBands} from './figure.ts'
import type {CastView, CutIndex, FigureAsset, SkinMesh} from './figure.ts'
import {Shader} from './shader.ts'

import {HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Wake} from '#figure/wake.ts'
// Compute-skinned WebGPU figure renderer (lab/cast/figure.js), supporting N named figure slots.
import {f32} from '#rules/math.ts'

// Where a foot's contact lies, seen from its bone.
const SOLES = [
	{across: 0.095, bone: 15},
	{across: -0.095, bone: 16}
] as const

export const SKIN_BUFFERS: GPUVertexBufferLayout[] = [
	{
		arrayStride: 20,
		attributes: [
			{format: 'float32x3', offset: 0, shaderLocation: 0},
			{format: 'snorm8x4', offset: 12, shaderLocation: 1},
			{format: 'snorm8x4', offset: 16, shaderLocation: 2}
		]
	}
]

export type RibbonPose = {
	readonly name: string
	readonly points: Float32Array<ArrayBuffer>
	readonly width: Float32Array<ArrayBuffer>
}

export type ActorPose = {
	readonly cloth: Record<string, Float32Array<ArrayBuffer>>
	// His cloak, -1 for an enemy.
	colour: number
	ink: number
	// Of the light in his chest, 0 to 1.
	light: number
	// Of an arm that is only drawn: how its line trembles, how much paper is round it, and where its bone is across and ahead.
	line: Option.Option<readonly [number, number, number, number]>
	readonly pieces: Float32Array<ArrayBuffer>
	readonly ribbons: RibbonPose[]
	// Of a sheet: how far it is torn open, a 1, and the seconds its fire has burnt.
	tear: Option.Option<readonly [number, number, number]>
	readonly wake: Option.Option<Wake>
}

export type CastRenderer = {
	// From now on bodies of this kind can be shown.
	readonly add: (asset: FigureAsset) => void
	readonly bufferBytes: () => number
	readonly bytes: () => number
	readonly compute: (pass: GPUComputePassEncoder, view: CastView) => void
	readonly destroy: () => void
	readonly draw: (pass: GPURenderPassEncoder, line: number, covered: boolean) => void
	readonly hide: (nth: number) => void
	readonly lines: (pass: GPURenderPassEncoder) => void
	readonly mirror: (pass: GPURenderPassEncoder) => void
	readonly read: (nth: number) => Option.Option<FigureSlot>
	readonly reveal: (pass: GPURenderPassEncoder, line: number) => void
	readonly shadow: (pass: GPURenderPassEncoder) => void
	readonly slim: (look: Look, mesh: SkinMesh, full: Uint8Array, dim: Uint8Array, far: Uint8Array) => void
	// Both of the first one's as they stand, each with a 1 behind it, or zeroes.
	readonly soles: () => readonly number[]
	readonly textureBytes: () => number
	readonly warm: Effect.Effect<void>
	readonly write: (nth: number, look: Look, pose: ActorPose) => void
}

function bindSlotMesh(
	pass: GPURenderPassEncoder,
	slot: FigureSlot,
	body: GPURenderPipeline,
	fire: Option.Option<GPURenderPipeline>,
	cut: CutIndex
) {
	pass.setBindGroup(1, slot.paint)
	pass.setVertexBuffer(0, slot.out)
	pass.setVertexBuffer(1, slot.geometry.flat)

	pass.setIndexBuffer(cut.index, 'uint16')
	const pane: number = slot.model.look.pack.pane
	pass.setPipeline(body)
	pass.drawIndexed(cut.corners - pane, 1, pane)
	// Close to the lens the sheet stands open: he is seen through it.
	if (pane === 0 || slot.fading) return
	Option.map(fire, firePipe => {
		pass.setPipeline(firePipe)
		pass.drawIndexed(pane)
	})
}

function drawSlotRibbons(pass: GPURenderPassEncoder, slot: FigureSlot, bandPipe: GPURenderPipeline) {
	if (!slot.fading && slot.ribbons > 0) {
		pass.setPipeline(bandPipe)
		drawBands(pass, slot.ribbons, slot.ribbons === RIBBONS ? 54 : 75)
	}
}

export const createCast = Effect.fnUntraced(function* (options: {
	readonly common: string
	readonly depthFormat: GPUTextureFormat
	readonly device: GPUDevice
	readonly format: GPUTextureFormat
	readonly frameLayout: GPUBindGroupLayout
	readonly onProgram?: () => void
	readonly samples: number
	readonly shadowCommon: string
	readonly shadowDepthFormat: GPUTextureFormat
	readonly shadowLayout: GPUBindGroupLayout
}) {
	const store = new FigureStore(options.device)

	const skinLayout = options.device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.COMPUTE},
			{binding: 1, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.COMPUTE},
			{binding: 2, buffer: {type: 'storage'}, visibility: GPUShaderStage.COMPUTE}
		]
	})
	const depthLayout = options.device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX},
			{binding: 1, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}
		]
	})
	const paintLayout = options.device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX},
			{binding: 1, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX},
			{binding: 2, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 3, sampler: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})

	// How the shaders find one body's rows among several.
	const rows = `const TONES=${TONES}u;const ROW=${TONES + STUFFS * 3}u;const LAST=${Number.decrement(STUFFS)}u;`
	const mSkin = new Shader(
		options.device,
		'cast skin',
		`diagnostic(off, derivative_uniformity);
${rows}
${skinShader}`
	)
	const mPaint = new Shader(
		options.device,
		'cast paint',
		`${options.common}
${rows}
${bandShader}
${paintShader}`
	)
	const mDepth = new Shader(
		options.device,
		'cast depth',
		`${options.shadowCommon}
${rows}
${bandShader}
${shadowShader}`
	)

	const flatBuffer: GPUVertexBufferLayout = {
		arrayStride: 8,
		attributes: [
			{format: 'unorm16x2', offset: 0, shaderLocation: 3},
			{format: 'uint32', offset: 4, shaderLocation: 4}
		]
	}
	const lineBuffers: GPUVertexBufferLayout[] = [
		{
			arrayStride: 60,
			attributes: [
				{format: 'float32x3', offset: 0, shaderLocation: 0},
				{format: 'float32x3', offset: 12, shaderLocation: 1},
				{format: 'float32x3', offset: 24, shaderLocation: 2},
				{format: 'float32x3', offset: 36, shaderLocation: 3},
				{format: 'float32x2', offset: 48, shaderLocation: 4},
				{format: 'uint32', offset: 56, shaderLocation: 5}
			],
			stepMode: 'instance'
		}
	]

	const over = {
		alpha: {dstFactor: 'one' as const, srcFactor: 'zero' as const},
		color: {dstFactor: 'one-minus-src-alpha' as const, srcFactor: 'src-alpha' as const}
	}
	const mainLayout = options.device.createPipelineLayout({bindGroupLayouts: [options.frameLayout, paintLayout]})
	const darkLayout = options.device.createPipelineLayout({bindGroupLayouts: [options.shadowLayout, depthLayout]})

	function makePipe(spec: {
		readonly behind?: boolean
		readonly blend?: typeof over
		readonly buffers: GPUVertexBufferLayout[]
		readonly count?: number
		readonly cullMode?: GPUCullMode
		readonly fs?: string
		readonly layout: GPUPipelineLayout
		readonly module: Shader
		readonly silent?: boolean
		readonly topology?: GPUPrimitiveTopology
		readonly vs: string
	}) {
		const target: GPUColorTargetState = Predicate.isNotUndefined(spec.blend)
			? {blend: spec.blend, format: options.format}
			: {format: options.format}
		return Effect.tap(
			Effect.promise(() =>
				options.device.createRenderPipelineAsync({
					depthStencil: {
						depthCompare: spec.behind === true ? 'greater' : 'less-equal',
						depthWriteEnabled: spec.behind !== true && Predicate.isUndefined(spec.blend),
						format: Predicate.isNotUndefined(spec.fs) ? options.depthFormat : options.shadowDepthFormat
					},
					...(Predicate.isNotUndefined(spec.fs) ? {fragment: {...spec.module.stage(spec.fs), targets: [target]}} : {}),
					label: `cast ${spec.vs}`,
					layout: spec.layout,
					multisample: {count: Predicate.isNotUndefined(spec.fs) ? (spec.count ?? options.samples) : 1},
					primitive: {cullMode: spec.cullMode ?? 'none', topology: spec.topology ?? 'triangle-list'},
					vertex: {...spec.module.stage(spec.vs), buffers: spec.buffers}
				})
			),
			() =>
				Effect.sync(() => {
					if (spec.silent !== true) options.onProgram?.()
				})
		)
	}

	// Only compile the 7 first-frame figure pipelines before the cover lifts.
	// Reflection, behind-wall silhouette and torn-pane fire pipelines compile in background right after.
	const [pSkin, pFill, pRim, pLine, pBand, pDepth, pBandDepth] = yield* Effect.all(
		[
			Effect.tap(
				Effect.promise(() =>
					options.device.createComputePipelineAsync({
						compute: mSkin.stage('skin'),
						layout: options.device.createPipelineLayout({bindGroupLayouts: [skinLayout]})
					})
				),
				() => Effect.sync(() => options.onProgram?.())
			),
			makePipe({
				buffers: [...SKIN_BUFFERS, flatBuffer],
				cullMode: 'back',
				fs: 'figure',
				layout: mainLayout,
				module: mPaint,
				vs: 'body'
			}),
			makePipe({
				buffers: SKIN_BUFFERS,
				cullMode: 'front',
				fs: 'contourInk',
				layout: mainLayout,
				module: mPaint,
				vs: 'contour'
			}),
			makePipe({
				blend: over,
				buffers: lineBuffers,
				fs: 'creaseInk',
				layout: mainLayout,
				module: mPaint,
				topology: 'triangle-strip',
				vs: 'crease'
			}),
			makePipe({
				buffers: [],
				fs: 'ribbonInk',
				layout: mainLayout,
				module: mPaint,
				topology: 'triangle-strip',
				vs: 'ribbon'
			}),
			makePipe({buffers: SKIN_BUFFERS, layout: darkLayout, module: mDepth, vs: 'castDepth'}),
			makePipe({buffers: [], layout: darkLayout, module: mDepth, topology: 'triangle-strip', vs: 'bandDepth'})
		],
		{concurrency: 'unbounded'}
	)

	const deferred = {
		behind: Option.none<GPURenderPipeline>(),
		mirror: Option.none<GPURenderPipeline>(),
		mirrorBand: Option.none<GPURenderPipeline>(),
		mirrorPane: Option.none<GPURenderPipeline>(),
		pane: Option.none<GPURenderPipeline>(),
		started: false
	}
	const warm = Effect.suspend(() => {
		if (deferred.started) return Effect.void
		deferred.started = true
		return Effect.all(
			[
				Effect.map(
					makePipe({
						behind: true,
						buffers: SKIN_BUFFERS,
						cullMode: 'back',
						fs: 'hiddenInk',
						layout: mainLayout,
						module: mPaint,
						silent: true,
						vs: 'hiddenBody'
					}),
					built => {
						deferred.behind = Option.some(built)
					}
				),
				Effect.map(
					makePipe({
						buffers: [...SKIN_BUFFERS, flatBuffer],
						count: 1,
						fs: 'echo',
						layout: mainLayout,
						module: mPaint,
						silent: true,
						vs: 'body'
					}),
					built => {
						deferred.mirror = Option.some(built)
					}
				),
				Effect.map(
					makePipe({
						buffers: [],
						count: 1,
						fs: 'ribbonInk',
						layout: mainLayout,
						module: mPaint,
						silent: true,
						topology: 'triangle-strip',
						vs: 'ribbon'
					}),
					built => {
						deferred.mirrorBand = Option.some(built)
					}
				),
				Effect.map(
					makePipe({
						buffers: [...SKIN_BUFFERS, flatBuffer],
						cullMode: 'back',
						fs: 'paneFire',
						layout: mainLayout,
						module: mPaint,
						silent: true,
						vs: 'pane'
					}),
					built => {
						deferred.pane = Option.some(built)
					}
				),
				Effect.map(
					makePipe({
						buffers: [...SKIN_BUFFERS, flatBuffer],
						count: 1,
						fs: 'paneFire',
						layout: mainLayout,
						module: mPaint,
						silent: true,
						vs: 'pane'
					}),
					built => {
						deferred.mirrorPane = Option.some(built)
					}
				)
			],
			{concurrency: 2, discard: true}
		)
	})

	const sampler = options.device.createSampler({
		magFilter: 'linear',
		maxAnisotropy: 4,
		minFilter: 'linear',
		mipmapFilter: 'linear'
	})

	const models = MutableHashMap.empty<Look, FigureModel>()
	const list = Array.empty<FigureSlot>()
	const slim = MutableHashMap.empty<
		Look,
		{readonly dim: Uint8Array; readonly far: Uint8Array; readonly full: Uint8Array; readonly mesh: SkinMesh}
	>()
	const layouts = {depth: depthLayout, paint: paintLayout, sampler, skin: skinLayout}
	const group = {active: Option.none<Crowd>(), build: Option.none<() => Crowd>(), ready: Option.none<Crowd>()}
	function dress(look: Look) {
		pipe(
			MutableHashMap.get(models, look),
			Option.product(MutableHashMap.get(slim, look)),
			Option.map(pair => {
				const [body, source] = pair
				const geometry = body.dress(store, source.mesh, source.full, source.dim)
				if (look === HERO_LOOK) {
					group.build = Option.some(
						() =>
							new Crowd(store, layouts, {
								dim: source.dim,
								far: source.far,
								flat: source.mesh.flat,
								geometry,
								texture: body.tex
							})
					)
				}
				MutableHashMap.remove(slim, look)
			})
		)
	}
	const slots = MutableHashMap.empty<number, FigureSlot>()
	function drawBody(pass: GPURenderPassEncoder, slot: FigureSlot, line: number) {
		// A crowd uses the same silhouette even when a friend crosses the lens.
		// Its individual fade is not shared with the rest of the batch.
		bindSlotMesh(
			pass,
			slot,
			pFill,
			deferred.pane,
			slot.fading && slot.model.look === HERO_LOOK && Option.isSome(group.active)
				? slot.geometry.dim
				: slot.geometry.cut
		)
		if (line > 0 && !slot.fading) {
			pass.setPipeline(pRim)
			pass.drawIndexed(slot.geometry.cut.corners, 1, 0)
		}
		drawSlotRibbons(pass, slot, pBand)
	}
	return {
		add(asset) {
			MutableHashMap.set(models, asset.look, new FigureModel(store, asset))
			dress(asset.look)
		},
		bufferBytes: () => store.bufferBytes.current,
		bytes: () => store.bytes.current,
		compute(pass, view) {
			pass.setPipeline(pSkin)
			for (const slot of list) if (slot.on) slot.focus(view)
			group.active = Option.none()
			const friends = Array.filter(
				list,
				slot => slot.visible && !slot.fading && !slot.local && slot.model.look === HERO_LOOK
			)
			if (friends.length >= 3) {
				group.active = Option.map(group.build, build => {
					const crowd = Option.getOrElse(group.ready, build)
					group.ready = Option.some(crowd)
					crowd.compute(pass, friends)
					return crowd
				})
			}

			for (const slot of list) {
				if (slot.inRange && !slot.grouped) {
					pass.setBindGroup(0, slot.skin)
					pass.dispatchWorkgroups(Math.ceil(slot.geometry.points / 64))
				}
			}
		},
		destroy() {
			store.destroy()
		},
		draw(pass, line, covered) {
			Option.map(group.active, crowd =>
				crowd.draw(
					pass,
					pFill,
					pBand,
					Option.liftPredicate(pRim, () => line > 0),
					'paint'
				)
			)
			for (const slot of list) {
				if (!slot.grouped && slot.visible && slot.inView && (!covered || !slot.local)) {
					drawBody(pass, slot, line)
				}
			}
		},
		hide(nth) {
			pipe(
				slots,
				MutableHashMap.get(nth),
				Option.map(slot => {
					slot.hide()
				})
			)
		},
		lines(pass) {
			for (const slot of list) {
				if (slot.visible && slot.drawn && slot.count > 0) {
					pass.setBindGroup(1, slot.paint)
					pass.setPipeline(pLine)
					pass.setVertexBuffer(0, slot.geometry.strokes)
					pass.draw(slot.short ? 6 : 14, slot.count, slot.short ? 100 : 0)
				}
			}
		},
		mirror(pass) {
			Option.zipWith(deferred.mirror, deferred.mirrorBand, (mirrorPipe, bandPipe) => {
				Option.map(group.active, crowd => crowd.draw(pass, mirrorPipe, bandPipe, Option.none(), 'mirror'))
				for (const slot of list) {
					if (slot.visible && slot.drawn && !slot.grouped) {
						bindSlotMesh(pass, slot, mirrorPipe, deferred.mirrorPane, slot.geometry.dim)
						drawSlotRibbons(pass, slot, bandPipe)
					}
				}
			})
		},
		read: nth => MutableHashMap.get(slots, nth),
		// The scenery and other players have written depth, but he has not.
		// Only fragments farther away than the wall can leave the flat print.
		// His normal front faces then cover it wherever he is actually visible.
		reveal(pass, line) {
			const hero = Option.getOrUndefined(MutableHashMap.get(slots, 0))
			if (Predicate.isUndefined(hero) || !hero.visible || !hero.inView) return
			Option.map(deferred.behind, behindPipe => {
				bindSlotMesh(pass, hero, behindPipe, deferred.pane, hero.geometry.cut)
			})
			drawBody(pass, hero, line)
		},
		shadow(pass) {
			Option.map(group.active, crowd => crowd.draw(pass, pDepth, pBandDepth, Option.none(), 'shadow'))
			for (const slot of list) {
				if (slot.visible && slot.drawn && !slot.grouped) {
					pass.setBindGroup(1, slot.depth)
					pass.setPipeline(pDepth)
					pass.setVertexBuffer(0, slot.out)
					pass.setIndexBuffer(slot.geometry.dim.index, 'uint16')
					pass.drawIndexed(slot.geometry.dim.corners)
					if (slot.ribbons > 0) {
						pass.setPipeline(pBandDepth)
						drawBands(pass, slot.ribbons, slot.ribbons === RIBBONS ? 10 : 15)
					}
				}
			}
		},
		slim(look, mesh, full, dim, far) {
			MutableHashMap.set(slim, look, {dim, far, full, mesh})
			dress(look)
		},
		soles: () =>
			pipe(
				MutableHashMap.get(slots, 0),
				Option.filter(Struct.get('on')),
				Option.match({
					onNone: () => Array.replicate(0, 8),
					onSome: slot =>
						Array.flatMap(SOLES, sole => [
							...Array.map([0, 4, 8], row => {
								const m = 12 * sole.bone + row
								return sole.across * f32(slot.words, m) + 0.056 * f32(slot.words, m + 2) + f32(slot.words, m + 3)
							}),
							1
						])
				})
			),
		textureBytes: () => store.textureBytes.current,
		warm,
		write(nth, look, pose) {
			pipe(
				slots,
				MutableHashMap.get(nth),
				Option.filter(slot => {
					if (slot.model.look !== look) slot.hide()
					return slot.model.look === look
				}),
				// Another kind stands in this place now.
				Option.orElse(() => Array.findFirst(list, slot => slot.nth === nth && slot.model.look === look)),
				// Made when somebody first stands in it, and never before his kind has arrived.
				Option.orElse(() =>
					pipe(
						models,
						MutableHashMap.get(look),
						Option.map(model => {
							const slot = new FigureSlot(store, layouts, model, nth)
							list[list.length] = slot
							return slot
						})
					)
				),
				Option.map(slot => {
					MutableHashMap.set(slots, nth, slot)
					slot.show(pose)
				})
			)
		}
	} satisfies CastRenderer
})
