import {Array, Effect, MutableHashMap, Number, Option, Predicate, Schema, pipe} from 'effect'

import bandShader from './cast-band.wgsl?raw'
import paintShader from './cast-paint.wgsl?raw'
import shadowShader from './cast-shadow.wgsl?raw'
import skinShader from './cast-skin.wgsl?raw'
import {Crowd} from './crowd.ts'
import {FigureModel, FigureSlot, FigureStore, RIBBONS, STUFFS, TONES, drawBands} from './figure.ts'
import type {CastView, CutIndex, FigureAsset, Geometry, SkinMesh} from './figure.ts'
import {Shader} from './shader.ts'

import {HERO_LOOK, PAVING_LOOK, STALKER_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Wake} from '#figure/wake.ts'
// Compute-skinned WebGPU figure renderer (lab/cast/figure.js), supporting N named figure slots.
import {f32} from '#rules/math.ts'

// A little behind the ball of the foot. The bind pose gives each
// fighter's stance and boot size; the skin includes network correction.
export function soles(pieces: Float32Array, look = HERO_LOOK, out: Float32Array = new Float32Array(8), offset = 0) {
	const feet = out
	for (const bone of [15, 16]) {
		const toe = look.joints[bone + 2]
		const across = toe?.[0] ?? 0
		const length = look === STALKER_LOOK ? 0.27 : (toe?.[2] ?? 0)
		const at = offset + (bone - 15) * 4
		for (const row of [0, 4, 8]) {
			const m = 12 * (look === STALKER_LOOK ? bone + 2 : bone) + row
			const z = look === STALKER_LOOK ? (toe?.[2] ?? 0) + 0.06 : length * 0.43
			feet[at + row / 4] = across * f32(pieces, m) + z * f32(pieces, m + 2) + f32(pieces, m + 3)
		}
		feet[at + 3] = length / 0.13
	}
	return feet
}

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
	frost: number
	ink: number
	// Of the light in his chest, 0 to 1.
	light: number
	// Of an arm that is only drawn: how its line trembles, how much paper is round it, and where its bone is across and ahead.
	line: Option.Option<readonly [number, number, number, number]>
	readonly pieces: Float32Array
	readonly plane: Float32Array<ArrayBuffer>
	readonly ribbons: RibbonPose[]
	soaked: number
	// Of a sheet: how far it is torn open, a 1, and the seconds its fire has burnt.
	tear: Option.Option<readonly [number, number, number]>
	readonly wake: Option.Option<Wake>
}

export type CastRenderer = {
	// From now on bodies of this kind can be shown.
	readonly add: (asset: FigureAsset) => void
	readonly compute: (pass: GPUComputePassEncoder, view: CastView) => void
	readonly destroy: () => void
	readonly draw: (pass: GPURenderPassEncoder) => void
	readonly hide: (nth: number) => void
	readonly lines: (pass: GPURenderPassEncoder) => void
	readonly mirror: (pass: GPURenderPassEncoder) => void
	readonly read: (nth: number) => Option.Option<FigureSlot>
	readonly reveal: (pass: GPURenderPassEncoder) => void
	readonly shadow: (pass: GPURenderPassEncoder) => void
	readonly slim: (look: Look, mesh: SkinMesh, full: Uint8Array, dim: Uint8Array, far: Uint8Array) => void
	// Both feet of every nearby fighter, after the same cull as the shadow pass.
	readonly soles: (out: Float32Array) => number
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
	if (Predicate.isUndefined(slot.batch)) return
	pass.setBindGroup(1, slot.batch.paint)
	pass.setVertexBuffer(0, slot.geometry.flat)

	pass.setIndexBuffer(cut.index, 'uint16')
	const pane: number = slot.model.look.pack.pane
	pass.setPipeline(body)
	pass.drawIndexed(cut.corners - pane, slot.instances, pane, 0, slot.row)
	// Close to the lens the sheet stands open: he is seen through it.
	if (pane === 0 || slot.fading) return
	Option.map(fire, firePipe => {
		pass.setPipeline(firePipe)
		pass.drawIndexed(pane, 1, 0, 0, slot.row)
	})
}

function drawSlotRibbons(
	pass: GPURenderPassEncoder,
	slot: FigureSlot,
	bandPipe: GPURenderPipeline,
	groupedSegments = 10
) {
	if (!slot.fading && slot.ribbons > 0) {
		const single = slot.ribbons === RIBBONS ? 54 : 75
		pass.setPipeline(bandPipe)
		drawBands(pass, slot.ribbons * slot.instances, slot.grouped ? groupedSegments : single, slot.row * slot.ribbons)
	}
}

function drawBandShadow(pass: GPURenderPassEncoder, slot: FigureSlot, pipeline: GPURenderPipeline) {
	if (slot.ribbons === 0) return
	pass.setPipeline(pipeline)
	const single = slot.ribbons === RIBBONS ? 10 : 15
	drawBands(pass, slot.ribbons * slot.instances, slot.grouped ? 3 : single, slot.row * slot.ribbons)
}

const DeferredPass = Schema.Literals(['behind', 'mirror', 'mirrorBand', 'mirrorPane', 'pane'])

export const createCast = Effect.fnUntraced(function* (options: {
	readonly common: string
	readonly depthFormat: GPUTextureFormat
	readonly device: GPUDevice
	readonly format: GPUTextureFormat
	readonly frameLayout: GPUBindGroupLayout
	readonly onProgram?: () => void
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
	const posed = Array.map([0, 1, 4], binding => ({
		binding,
		buffer: {type: 'read-only-storage' as const},
		visibility: GPUShaderStage.VERTEX
	}))
	const depthLayout = options.device.createBindGroupLayout({entries: posed})
	const paintLayout = options.device.createBindGroupLayout({
		entries: [
			...posed,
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
		`${options.common}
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
		alpha: {dstFactor: 'one-minus-src-alpha' as const, srcFactor: 'one' as const},
		color: {dstFactor: 'one-minus-src-alpha' as const, srcFactor: 'src-alpha' as const}
	}
	const mainLayout = options.device.createPipelineLayout({bindGroupLayouts: [options.frameLayout, paintLayout]})
	const darkLayout = options.device.createPipelineLayout({bindGroupLayouts: [options.shadowLayout, depthLayout]})

	type PipeOptions = {
		readonly behind?: boolean
		readonly blend?: typeof over
		readonly buffers: GPUVertexBufferLayout[]
		readonly cullMode?: GPUCullMode
		readonly fs?: string
		readonly mirror?: boolean
		readonly topology?: GPUPrimitiveTopology
		readonly vs: string
	}
	const makePipe = Effect.fnUntraced(function* (
		spec: PipeOptions & {readonly layout: GPUPipelineLayout; readonly module: Shader; readonly silent?: boolean}
	) {
		const blend = Predicate.isNotUndefined(spec.blend) ? {blend: spec.blend} : {}
		const writeMask = Predicate.isNotUndefined(spec.blend) || spec.behind === true ? 0 : GPUColorWrite.ALL
		const colourMask = spec.behind === true ? 0 : GPUColorWrite.ALL
		const detail: GPUColorTargetState =
			spec.behind === true
				? {
						blend: {alpha: {dstFactor: 'one', operation: 'min', srcFactor: 'one'}, color: {}},
						format: 'rgba8unorm',
						writeMask: GPUColorWrite.ALPHA
					}
				: {format: 'rgba8unorm', writeMask}
		const targets: GPUColorTargetState[] =
			spec.mirror === true
				? [{format: options.format}]
				: [
						{format: 'rgba8unorm', writeMask: colourMask, ...blend},
						{format: 'rgba8unorm', writeMask},
						detail,
						{format: 'r32float', writeMask},
						{format: 'r32uint', writeMask}
					]
		const pipeline = yield* Effect.promise(() =>
			options.device.createRenderPipelineAsync({
				depthStencil: {
					depthCompare: spec.behind === true ? 'greater' : 'less-equal',
					depthWriteEnabled: spec.behind !== true && Predicate.isUndefined(spec.blend),
					format: Predicate.isNotUndefined(spec.fs) ? options.depthFormat : options.shadowDepthFormat
				},
				...(Predicate.isNotUndefined(spec.fs) ? {fragment: {...spec.module.stage(spec.fs), targets}} : {}),
				label: `cast ${spec.vs}`,
				layout: spec.layout,
				primitive: {cullMode: spec.cullMode ?? 'none', topology: spec.topology ?? 'triangle-list'},
				vertex: {
					...spec.module.stage(spec.vs),
					buffers: spec.buffers,
					...(spec.mirror === true ? {constants: {reflected: 1}} : {})
				}
			})
		)
		if (spec.silent !== true) options.onProgram?.()
		return pipeline
	})

	// Only compile the 6 first-frame figure pipelines before the cover lifts.
	// Reflection, behind-wall silhouette and torn-pane fire pipelines compile in background right after.
	const [pSkin, pFill, pLine, pBand, pDepth, pBandDepth] = yield* Effect.all(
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
			makePipe({buffers: [flatBuffer], cullMode: 'back', fs: 'figure', layout: mainLayout, module: mPaint, vs: 'body'}),
			makePipe({
				blend: over,
				buffers: lineBuffers,
				fs: 'graphite',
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
			makePipe({buffers: [], layout: darkLayout, module: mDepth, vs: 'castDepth'}),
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
	function register(
		key: typeof DeferredPass.Type,
		spec: Omit<PipeOptions, 'buffers'> & {readonly buffers?: GPUVertexBufferLayout[]}
	) {
		return Effect.map(
			makePipe({buffers: [flatBuffer], ...spec, layout: mainLayout, module: mPaint, silent: true}),
			built => {
				deferred[key] = Option.some(built)
			}
		)
	}
	const warm = Effect.suspend(() => {
		if (deferred.started) return Effect.void
		deferred.started = true
		return Effect.all(
			[
				register('behind', {behind: true, buffers: [], cullMode: 'back', fs: 'hiddenInk', vs: 'hiddenBody'}),
				register('mirror', {fs: 'echo', mirror: true, vs: 'body'}),
				register('mirrorBand', {buffers: [], fs: 'echoBand', mirror: true, topology: 'triangle-strip', vs: 'ribbon'}),
				register('pane', {cullMode: 'back', fs: 'paneFire', vs: 'pane'}),
				register('mirrorPane', {fs: 'echoPane', mirror: true, vs: 'pane'})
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
	const crowds = new WeakMap<Geometry, Crowd>()
	const batches = Array.empty<Crowd>()
	const order = Array.empty<FigureSlot>()
	const group = {active: false}
	function enqueue(slot: FigureSlot) {
		const mesh: Geometry = slot.geometry
		const batch = crowds.get(mesh) ?? new Crowd(options.device, layouts, mesh, slot.model.tex)
		if (!crowds.has(mesh)) {
			crowds.set(mesh, batch)
			batches[batches.length] = batch
		}
		batch.members[batch.members.length] = slot
		// Join only adjacent, identical draws. Never move a fading body, window,
		// hidden row or individual hit across another fighter.
		const last = order[Number.decrement(order.length)]
		if (
			Predicate.isNotUndefined(last) &&
			last.geometry === mesh &&
			last.visible &&
			slot.visible &&
			!last.local &&
			!slot.local &&
			!last.fading &&
			!slot.fading &&
			last.inView === slot.inView &&
			slot.model.look.pack.pane === 0 &&
			last.grouped === slot.grouped &&
			(!slot.grouped || batch.members.length !== 7)
		) {
			last.instances += 1
		} else {
			order[order.length] = slot
		}
	}
	function dress(look: Look) {
		pipe(
			MutableHashMap.get(models, look),
			Option.product(MutableHashMap.get(slim, look)),
			Option.map(pair => {
				const [body, source] = pair
				const geometry = body.dress(store, source.mesh, source.full, source.dim)
				if (look === HERO_LOOK) {
					geometry.far = {corners: source.far.byteLength / 2, index: store.buffer(source.far, GPUBufferUsage.INDEX)}
				}
				MutableHashMap.remove(slim, look)
			})
		)
	}
	const slots = MutableHashMap.empty<number, FigureSlot>()
	function drawBody(pass: GPURenderPassEncoder, slot: FigureSlot) {
		const faded = slot.fading && slot.model.look === HERO_LOOK && group.active
		const mesh: Geometry = slot.geometry
		const travelling = slot.row < 6 ? mesh.far : mesh.dim
		const single = faded ? mesh.dim : mesh.cut
		const cut = slot.grouped ? travelling : single
		bindSlotMesh(pass, slot, pFill, deferred.pane, cut)
		drawSlotRibbons(pass, slot, pBand)
	}
	return {
		add(asset) {
			MutableHashMap.set(models, asset.look, new FigureModel(store, asset))
			dress(asset.look)
		},
		compute(pass, view) {
			pass.setPipeline(pSkin)
			order.length = 0
			for (const slot of list) if (slot.on) slot.focus(view)
			const friends = Array.filter(
				list,
				slot =>
					slot.visible && !slot.fading && !slot.local && slot.model.look === HERO_LOOK && Option.isSome(slot.model.slim)
			)
			group.active = friends.length >= 3
			if (group.active) {
				pipe(
					friends,
					Array.sortWith(slot => (slot.inView ? slot.distance : 1000 + slot.distance), Number.Order),
					Array.forEach((slot, rank) => {
						slot.group(rank)
						enqueue(slot)
					})
				)
			}
			for (const slot of list) if (slot.inRange && !slot.grouped) enqueue(slot)
			for (const batch of batches) batch.compute(pass)
		},
		destroy() {
			for (const batch of batches) batch.destroy()
			store.destroy()
		},
		draw(pass) {
			for (const slot of order) {
				if (slot.visible && slot.inView && !slot.local) {
					drawBody(pass, slot)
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
				if (slot.visible && slot.drawn && slot.count > 0 && Predicate.isNotUndefined(slot.batch)) {
					pass.setBindGroup(1, slot.batch.paint)
					pass.setPipeline(pLine)
					pass.setVertexBuffer(0, slot.geometry.strokes)
					pass.draw(4, slot.count, slot.row * 4)
				}
			}
		},
		mirror(pass) {
			Option.zipWith(deferred.mirror, deferred.mirrorBand, (mirrorPipe, bandPipe) => {
				for (const slot of order) {
					if (slot.visible && slot.drawn) {
						bindSlotMesh(pass, slot, mirrorPipe, deferred.mirrorPane, slot.geometry.dim)
						drawSlotRibbons(pass, slot, bandPipe, 3)
					}
				}
			})
		},
		read: nth => MutableHashMap.get(slots, nth),
		// Mark wall pixels behind which he stands. Visible front faces replace the mark.
		reveal(pass) {
			const hero = Option.getOrUndefined(MutableHashMap.get(slots, 0))
			if (Predicate.isUndefined(hero) || !hero.visible || !hero.inView) return
			Option.map(deferred.behind, behindPipe => {
				bindSlotMesh(pass, hero, behindPipe, deferred.pane, hero.geometry.cut)
			})
			drawBody(pass, hero)
		},
		shadow(pass) {
			for (const slot of order) {
				if (slot.visible && slot.drawn && Predicate.isNotUndefined(slot.batch)) {
					pass.setBindGroup(1, slot.batch.depth)
					pass.setPipeline(pDepth)
					pass.setIndexBuffer(slot.geometry.dim.index, 'uint16')
					pass.drawIndexed(slot.geometry.dim.corners, slot.instances, 0, 0, slot.row)
					drawBandShadow(pass, slot, pBandDepth)
				}
			}
		},
		slim(look, mesh, full, dim, far) {
			MutableHashMap.set(slim, look, {dim, far, full, mesh})
			dress(look)
		},
		soles(out) {
			const used = {feet: 0}
			for (const slot of list) {
				if (slot.visible && slot.drawn && slot.inView && slot.distance < 14 && slot.model.look !== PAVING_LOOK) {
					soles(slot.words, slot.model.look, out, used.feet * 4)
					used.feet += 2
				}
			}
			return used.feet
		},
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
							const slot = new FigureSlot(model, nth)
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
