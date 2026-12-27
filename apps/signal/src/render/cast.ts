// Compute-skinned WebGPU figure renderer (lab/cast/figure.js), supporting N named figure slots.
import {Array, Effect, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import paintShader from './cast-paint.wgsl?raw'
import shadowShader from './cast-shadow.wgsl?raw'
import skinShader from './cast-skin.wgsl?raw'

import {atNum, forRange} from '#rules/math.ts'

// Where a foot's contact lies, seen from its bone.
const SOLES = [
	{across: 0.095, bone: 15},
	{across: -0.095, bone: 16}
] as const

export type RibbonPose = {
	readonly name: string
	readonly points: Float32Array<ArrayBuffer>
	readonly width: Float32Array<ArrayBuffer>
}

export type ActorPose = {
	readonly cloth: Record<string, Float32Array<ArrayBuffer>>
	ink: number
	readonly pieces: Float32Array<ArrayBuffer>
	readonly ribbons: RibbonPose[]
}

export const TONES = 241
export const RIBBONS = 8

// Exact sun, sky and shade tone table from lab/cast/paint.wgsl.js.
export const CAST_TONES = new Float32Array([
	0.76, 0.67, 0.535, 0, 0.565, 0.48, 0.395, 0, 0.3, 0.24, 0.24, 0, 1, 0.965, 0.87, 0, 0.905, 0.85, 0.745, 0, 0.66, 0.59,
	0.545, 0, 0.85, 0.318, 0.165, 0, 0.665, 0.205, 0.122, 0, 0.37, 0.098, 0.095, 0, 0.42, 0.145, 0.115, 0, 0.3, 0.095,
	0.09, 0, 0.17, 0.056, 0.072, 0, 0.53, 0.375, 0.265, 0, 0.385, 0.26, 0.195, 0, 0.185, 0.12, 0.115, 0, 0.52, 0.16, 0.1,
	0, 0.355, 0.105, 0.08, 0, 0.16, 0.06, 0.065, 0, 0.86, 0.785, 0.66, 0, 0.65, 0.575, 0.495, 0, 0.355, 0.295, 0.295, 0,
	0.605, 0.525, 0.42, 0, 0.44, 0.37, 0.3, 0, 0.225, 0.18, 0.175, 0, 0.56, 0.45, 0.34, 0, 0.405, 0.315, 0.245, 0, 0.19,
	0.145, 0.14, 0, 0.66, 0.2, 0.125, 0, 0.48, 0.13, 0.095, 0, 0.23, 0.068, 0.075, 0, 0.075, 0.05, 0.07, 0, 0.06, 0.04,
	0.06, 0, 0.04, 0.028, 0.048, 0, 0.7, 0.535, 0.39, 0, 0.505, 0.375, 0.285, 0, 0.238, 0.172, 0.16, 0, 0.2, 0.15, 0.14,
	0, 0.14, 0.105, 0.108, 0, 0.07, 0.052, 0.066, 0, 0.44, 0.345, 0.28, 0, 0.32, 0.245, 0.21, 0, 0.165, 0.122, 0.128, 0,
	0.56, 0.33, 0.23, 0, 0.37, 0.225, 0.18, 0, 0.15, 0.1, 0.11, 0, 0.59, 0.44, 0.325, 0, 0.42, 0.308, 0.24, 0, 0.202,
	0.148, 0.142, 0
])

export type FigureAsset = {
	readonly artBytes: Uint8Array<ArrayBuffer>
	readonly artFormat: GPUTextureFormat
	readonly artHeight: number
	readonly artLevels: number
	readonly artWidth: number
	readonly flat: Uint8Array<ArrayBuffer>
	readonly hoodRest: Option.Option<readonly number[]>
	readonly index: Uint8Array<ArrayBuffer>
	readonly indexCount: number
	readonly kind: string
	readonly name: string
	readonly strokeCount: number
	readonly strokes: Uint8Array<ArrayBuffer>
	readonly vertCount: number
	readonly verts: Uint8Array<ArrayBuffer>
}

type CastSlot = {
	readonly bandData: Float32Array<ArrayBuffer>
	readonly bands: GPUBuffer
	readonly depth: GPUBindGroup
	readonly flatB: GPUBuffer
	readonly grids: readonly (readonly [string, number, number, number])[]
	readonly hoodRest: Option.Option<readonly number[]>
	readonly index: GPUBuffer
	readonly indexCount: number
	readonly name: string
	on: boolean
	readonly out: GPUBuffer
	readonly paint: GPUBindGroup
	ribbons: number
	readonly skin: GPUBindGroup
	readonly state: GPUBuffer
	readonly stateWords: Float32Array<ArrayBuffer>
	readonly strokeCount: number
	readonly strokes: GPUBuffer
	readonly vertCount: number
}

export type CastRenderer = {
	readonly bytes: number
	readonly compute: (pass: GPUComputePassEncoder) => void
	readonly destroy: () => void
	readonly draw: (pass: GPURenderPassEncoder, line: number) => void
	readonly lines: (pass: GPURenderPassEncoder) => void
	readonly mirror: (pass: GPURenderPassEncoder) => void
	readonly shadow: (pass: GPURenderPassEncoder) => void
	readonly slots: number
	// Both of the hero's as they stand, each with a 1 behind it, or zeroes.
	readonly soles: () => readonly number[]
	readonly write: (slot: number, pose: Option.Option<ActorPose>) => void
}

export const createCast = Effect.fn('Render.createCast')(function* (options: {
	readonly assets: readonly FigureAsset[]
	readonly common: string
	readonly depthFormat: GPUTextureFormat
	readonly device: GPUDevice
	readonly format: GPUTextureFormat
	readonly frameLayout: GPUBindGroupLayout
	readonly samples: number
	readonly shadowCommon: string
	readonly shadowDepthFormat: GPUTextureFormat
	readonly shadowLayout: GPUBindGroupLayout
}) {
	const owned = Array.empty<GPUBuffer | GPUTexture>()
	const bytes = MutableRef.make(0)

	function makeBuffer(src: Uint8Array | number, usage: number) {
		const aligned = Math.ceil((Predicate.isNumber(src) ? src : src.byteLength) / 4) * 4
		const buf = options.device.createBuffer({size: aligned > 0 ? aligned : 4, usage: usage + GPUBufferUsage.COPY_DST})
		owned[owned.length] = buf
		bytes.current += aligned
		if (!Predicate.isNumber(src) && src.byteLength > 0) options.device.queue.writeBuffer(buf, 0, src)
		return buf
	}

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

	const mSkin = options.device.createShaderModule({
		code: `diagnostic(off, derivative_uniformity);\n${skinShader}`,
		label: 'cast skin'
	})
	const mPaint = options.device.createShaderModule({code: `${options.common}\n${paintShader}`, label: 'cast paint'})
	const mDepth = options.device.createShaderModule({
		code: `${options.shadowCommon}\n${shadowShader}`,
		label: 'cast depth'
	})

	const liveBuffers: GPUVertexBufferLayout[] = [
		{
			arrayStride: 20,
			attributes: [
				{format: 'float32x3', offset: 0, shaderLocation: 0},
				{format: 'snorm8x4', offset: 12, shaderLocation: 1},
				{format: 'snorm8x4', offset: 16, shaderLocation: 2}
			]
		}
	]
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
		readonly blend?: typeof over
		readonly buffers: GPUVertexBufferLayout[]
		readonly count?: number
		readonly cullMode?: GPUCullMode
		readonly fs?: string
		readonly layout: GPUPipelineLayout
		readonly module: GPUShaderModule
		readonly topology?: GPUPrimitiveTopology
		readonly vs: string
	}) {
		const target: GPUColorTargetState = Predicate.isNotUndefined(spec.blend)
			? {blend: spec.blend, format: options.format}
			: {format: options.format}
		return Effect.promise(() =>
			options.device.createRenderPipelineAsync({
				depthStencil: {
					depthCompare: 'less-equal',
					depthWriteEnabled: Predicate.isUndefined(spec.blend),
					format: Predicate.isNotUndefined(spec.fs) ? options.depthFormat : options.shadowDepthFormat
				},
				...(Predicate.isNotUndefined(spec.fs)
					? {fragment: {entryPoint: spec.fs, module: spec.module, targets: [target]}}
					: {}),
				label: `cast ${spec.vs}`,
				layout: spec.layout,
				multisample: {count: Predicate.isNotUndefined(spec.fs) ? (spec.count ?? options.samples) : 1},
				primitive: {cullMode: spec.cullMode ?? 'none', topology: spec.topology ?? 'triangle-list'},
				vertex: {buffers: spec.buffers, entryPoint: spec.vs, module: spec.module}
			})
		)
	}

	const [pSkin, pFill, pRim, pLine, pBand, pMirror, pMirrorBand, pDepth, pBandDepth] = yield* Effect.all(
		[
			Effect.promise(() =>
				options.device.createComputePipelineAsync({
					compute: {entryPoint: 'skin', module: mSkin},
					layout: options.device.createPipelineLayout({bindGroupLayouts: [skinLayout]})
				})
			),
			makePipe({
				buffers: [...liveBuffers, flatBuffer],
				cullMode: 'back',
				fs: 'figure',
				layout: mainLayout,
				module: mPaint,
				vs: 'body'
			}),
			makePipe({
				buffers: liveBuffers,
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
			makePipe({
				buffers: [...liveBuffers, flatBuffer],
				count: 1,
				fs: 'echo',
				layout: mainLayout,
				module: mPaint,
				vs: 'body'
			}),
			makePipe({
				buffers: [],
				count: 1,
				fs: 'ribbonInk',
				layout: mainLayout,
				module: mPaint,
				topology: 'triangle-strip',
				vs: 'ribbon'
			}),
			makePipe({buffers: liveBuffers, layout: darkLayout, module: mDepth, vs: 'castDepth'}),
			makePipe({buffers: [], layout: darkLayout, module: mDepth, topology: 'triangle-strip', vs: 'bandDepth'})
		],
		{concurrency: 'unbounded'}
	)

	const sampler = options.device.createSampler({
		magFilter: 'linear',
		maxAnisotropy: 4,
		minFilter: 'linear',
		mipmapFilter: 'linear'
	})

	const list: readonly CastSlot[] = Array.map(options.assets, asset => {
		const verts = makeBuffer(asset.verts, GPUBufferUsage.STORAGE)
		const flatB = makeBuffer(asset.flat, GPUBufferUsage.VERTEX)
		const index = makeBuffer(asset.index, GPUBufferUsage.INDEX)
		const strokes = makeBuffer(asset.strokes, GPUBufferUsage.VERTEX)
		const out = makeBuffer(asset.vertCount * 20, GPUBufferUsage.STORAGE + GPUBufferUsage.VERTEX)

		const tex = options.device.createTexture({
			format: asset.artFormat,
			mipLevelCount: asset.artLevels,
			size: [asset.artWidth, asset.artHeight],
			usage: GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.COPY_DST
		})
		owned[owned.length] = tex
		if (asset.artFormat === 'astc-6x6-unorm') {
			const offset = MutableRef.make(0)
			forRange(0, asset.artLevels, level => {
				const bw = Math.ceil(Math.floor(asset.artWidth / 2 ** level) / 6)
				const bh = Math.ceil(Math.floor(asset.artHeight / 2 ** level) / 6)
				options.device.queue.writeTexture(
					{mipLevel: level, texture: tex},
					asset.artBytes,
					{bytesPerRow: bw * 16, offset: offset.current, rowsPerImage: bh},
					[bw * 6, bh * 6]
				)
				offset.current += bw * bh * 16
			})
		} else {
			options.device.queue.writeTexture(
				{mipLevel: 0, texture: tex},
				asset.artBytes,
				{bytesPerRow: asset.artWidth * 4, rowsPerImage: asset.artHeight},
				[asset.artWidth, asset.artHeight]
			)
		}
		bytes.current += asset.artBytes.byteLength

		const stateWords = new Float32Array((TONES + 48) * 4)
		stateWords.set(CAST_TONES, TONES * 4)
		const grids: readonly (readonly [string, number, number, number])[] =
			asset.kind === 'foe'
				? [['coat', 16, 7, 0]]
				: [
						['mantle', 14, 5, 1],
						['skirt', 16, 6, 1]
					]
		const at = MutableRef.make(67)
		forRange(0, grids.length, gIdx => {
			const grid = grids[gIdx]
			if (Predicate.isUndefined(grid)) return
			stateWords.set([at.current, grid[1], grid[2], grid[3]], (64 + gIdx) * 4)
			at.current += grid[1] * grid[2]
		})
		if (grids.length < 2) stateWords.set([67, 16, 7, 0], 65 * 4)

		const state = makeBuffer(stateWords.byteLength, GPUBufferUsage.STORAGE)
		const bandData = new Float32Array(RIBBONS * 64)
		const bands = makeBuffer(bandData.byteLength, GPUBufferUsage.STORAGE)

		return {
			bandData,
			bands,
			depth: options.device.createBindGroup({
				entries: [
					{binding: 0, resource: {buffer: state}},
					{binding: 1, resource: {buffer: bands}}
				],
				layout: depthLayout
			}),
			flatB,
			grids,
			hoodRest: asset.hoodRest,
			index,
			indexCount: asset.indexCount,
			name: asset.name,
			on: false,
			out,
			paint: options.device.createBindGroup({
				entries: [
					{binding: 0, resource: {buffer: state}},
					{binding: 1, resource: {buffer: bands}},
					{binding: 2, resource: tex.createView()},
					{binding: 3, resource: sampler}
				],
				layout: paintLayout
			}),
			ribbons: 0,
			skin: options.device.createBindGroup({
				entries: [
					{binding: 0, resource: {buffer: verts}},
					{binding: 1, resource: {buffer: state}},
					{binding: 2, resource: {buffer: out}}
				],
				layout: skinLayout
			}),
			state,
			stateWords,
			strokeCount: asset.strokeCount,
			strokes,
			vertCount: asset.vertCount
		}
	})

	function bindSlotMesh(pass: GPURenderPassEncoder, slot: CastSlot, bodyPipe: GPURenderPipeline) {
		pass.setBindGroup(1, slot.paint)
		pass.setVertexBuffer(0, slot.out)
		pass.setVertexBuffer(1, slot.flatB)
		pass.setIndexBuffer(slot.index, 'uint16')
		pass.setPipeline(bodyPipe)
		pass.drawIndexed(slot.indexCount, 1, 0)
	}

	function drawSlotRibbons(pass: GPURenderPassEncoder, slot: CastSlot, bandPipe: GPURenderPipeline) {
		if (slot.ribbons > 0) {
			pass.setPipeline(bandPipe)
			pass.draw(152, slot.ribbons)
		}
	}

	return {
		bytes: bytes.current,
		compute(pass) {
			pass.setPipeline(pSkin)
			for (const slot of list) {
				if (slot.on) {
					pass.setBindGroup(0, slot.skin)
					pass.dispatchWorkgroups(Math.ceil(slot.vertCount / 64))
				}
			}
		},
		destroy() {
			for (const item of owned) item.destroy()
		},
		draw(pass, line) {
			for (const slot of list) {
				if (slot.on) {
					bindSlotMesh(pass, slot, pFill)
					if (line > 0) {
						pass.setPipeline(pRim)
						pass.drawIndexed(slot.indexCount, 1, 0)
					}
					drawSlotRibbons(pass, slot, pBand)
				}
			}
		},
		lines(pass) {
			for (const slot of list) {
				if (slot.on && slot.strokeCount > 0) {
					pass.setBindGroup(1, slot.paint)
					pass.setPipeline(pLine)
					pass.setVertexBuffer(0, slot.strokes)
					pass.draw(14, slot.strokeCount, 0, 0)
				}
			}
		},
		mirror(pass) {
			for (const slot of list) {
				if (slot.on) {
					bindSlotMesh(pass, slot, pMirror)
					drawSlotRibbons(pass, slot, pMirrorBand)
				}
			}
		},
		shadow(pass) {
			for (const slot of list) {
				if (slot.on) {
					pass.setBindGroup(1, slot.depth)
					pass.setPipeline(pDepth)
					pass.setVertexBuffer(0, slot.out)
					pass.setIndexBuffer(slot.index, 'uint16')
					pass.drawIndexed(slot.indexCount)
					drawSlotRibbons(pass, slot, pBandDepth)
				}
			}
		},
		slots: list.length,
		soles: () =>
			pipe(
				list,
				Array.findFirst(slot => slot.name === 'hero' && slot.on),
				Option.match({
					onNone: () => Array.replicate(0, 8),
					onSome: slot =>
						Array.flatMap(SOLES, sole => [
							...Array.map([0, 4, 8], row => {
								const m = 12 * sole.bone + row
								return (
									sole.across * atNum(slot.stateWords, m) +
									0.056 * atNum(slot.stateWords, m + 2) +
									atNum(slot.stateWords, m + 3)
								)
							}),
							1
						])
				})
			),
		write(slotIndex, poseOption) {
			const slot = list[slotIndex]
			if (Predicate.isUndefined(slot)) return
			Option.match(poseOption, {
				onNone: () => {
					slot.on = false
				},
				onSome: pose => {
					slot.on = true
					const o = slot.stateWords
					o.set(pose.pieces, 0)
					forRange(0, slot.grids.length, gIdx => {
						const grid = slot.grids[gIdx]
						if (Predicate.isUndefined(grid)) return
						const points = pose.cloth[grid[0]]
						if (Predicate.isUndefined(points)) return
						const at = MutableRef.make((o[(64 + gIdx) * 4] ?? 0) * 4)
						forRange(0, Math.floor(points.length / 3), pIdx => {
							o.set(
								[points[pIdx * 3] ?? 0, points[Number.increment(pIdx * 3)] ?? 0, points[pIdx * 3 + 2] ?? 0],
								at.current
							)
							at.current += 4
						})
					})
					const hood = pose.cloth['hood']
					if (Predicate.isNotUndefined(hood)) {
						Option.map(slot.hoodRest, rest => {
							forRange(0, 12, index => {
								const j = Math.floor(index / 3)
								const axis = index % 3
								const m = (12 + axis) * 4
								const rx = rest[j * 3] ?? 0
								const ry = rest[Number.increment(j * 3)] ?? 0
								const rz = rest[j * 3 + 2] ?? 0
								const headPos =
									(o[m] ?? 0) * rx + (o[Number.increment(m)] ?? 0) * ry + (o[m + 2] ?? 0) * rz + (o[m + 3] ?? 0)
								o[(60 + j) * 4 + axis] = (hood[index] ?? 0) - headPos
							})
						})
					}
					slot.ribbons = Number.min(RIBBONS, pose.ribbons.length)
					forRange(0, slot.ribbons, rIdx => {
						const rib = pose.ribbons[rIdx]
						if (Predicate.isUndefined(rib)) return
						forRange(0, 16, k => {
							const base = (rIdx * 16 + k) * 4
							slot.bandData.set(
								[
									rib.points[k * 3] ?? 0,
									rib.points[Number.increment(k * 3)] ?? 0,
									rib.points[k * 3 + 2] ?? 0,
									rib.width[k] ?? 0
								],
								base
							)
						})
					})
					options.device.queue.writeBuffer(slot.state, 0, o)
					options.device.queue.writeBuffer(slot.bands, 0, slot.bandData)
				}
			})
		}
	} satisfies CastRenderer
})
