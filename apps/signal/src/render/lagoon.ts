import {Array, Effect, MutableRef, Option, pipe} from 'effect'

import {brushwork} from './brushwork.ts'
import {worldShader} from './engine.ts'
import type {Engine, Landmark} from './engine.ts'
import {Environment} from './environment.ts'
import {readGrove, uploadGrove} from './grove.ts'
import {highlands} from './highlands.ts'
import hills from './highlands.wgsl?raw'
import lagoon from './lagoon.wgsl?raw'
import {ridges} from './ridges.ts'
import sketchbook from './sketchbook.wgsl?raw'

import groveParcel from '#bin/grove.bin?url'
import parcel from '#bin/lagoon.bin?url'
import book from '#bin/sketchbook.bin?url'
import {shape} from '#paint/outdoors.ts'
import {readLagoon} from '#rules/lagoon.ts'
import {loadParcel} from '#stretch/loader.ts'

const VERTEX: GPUVertexBufferLayout = {
	arrayStride: 20,
	attributes: [
		{format: 'sint16x4', offset: 0, shaderLocation: 0},
		{format: 'snorm8x4', offset: 8, shaderLocation: 1},
		{format: 'unorm16x2', offset: 12, shaderLocation: 2},
		{format: 'unorm8x4', offset: 16, shaderLocation: 3}
	]
}

const PROP_INSTANCE: GPUVertexBufferLayout = {
	arrayStride: 48,
	attributes: Array.makeBy(3, i => ({format: 'float32x4' as const, offset: 16 * i, shaderLocation: 4 + i})),
	stepMode: 'instance'
}

function layoutsOf(vertex: string) {
	if (vertex === 'streamer') return [PROP_INSTANCE]
	if (vertex === 'guidingWind' || vertex === 'mist' || vertex === 'domeVertex') return []
	if (vertex === 'fallsMist') {
		return [
			{
				arrayStride: 16,
				attributes: [{format: 'float32x4' as const, offset: 0, shaderLocation: 0}],
				stepMode: 'instance' as const
			} satisfies GPUVertexBufferLayout
		]
	}
	if (vertex === 'propSolid' || vertex === 'propLeaf' || vertex === 'propSolidShade' || vertex === 'propLeafShade') {
		return [VERTEX, PROP_INSTANCE]
	}
	const patch = vertex === 'earth' || vertex === 'river' || vertex === 'hillShade'
	const instance = vertex === 'blade'
	if (patch || instance) {
		return [
			{
				arrayStride: 64,
				attributes: Array.makeBy(4, shaderLocation => ({
					format: 'float32x4' as const,
					offset: 16 * shaderLocation,
					shaderLocation
				})),
				stepMode: instance ? ('instance' as const) : ('vertex' as const)
			} satisfies GPUVertexBufferLayout
		]
	}
	return [VERTEX]
}
function bitmap(blob: Blob | OffscreenCanvas, options: ImageBitmapOptions = {}) {
	return Effect.acquireRelease(
		Effect.promise(() => createImageBitmap(blob, options)),
		image => Effect.sync(() => image.close())
	)
}

const mipChain = Effect.fnUntraced(function* (blob: Blob | OffscreenCanvas) {
	const first = yield* bitmap(blob)
	return [
		first,
		...(yield* Effect.all(
			Array.map([2, 4, 8, 16, 32, 64], scale =>
				bitmap(blob, {resizeQuality: 'high', resizeWidth: first.width / scale})
			),
			{concurrency: 'unbounded'}
		))
	] as const
})

export const openLagoon = Effect.fn('Signal.openLagoon')(function* (engine: Engine) {
	const device = engine.device
	const layout = device.createBindGroupLayout({
		entries: [
			{binding: 0, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 1, buffer: {}, visibility: GPUShaderStage.FRAGMENT + GPUShaderStage.VERTEX},
			{binding: 2, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 3, sampler: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const proof = device.createBindGroupLayout({
		entries: [
			...Array.makeBy(2, binding => ({binding, texture: {}, visibility: GPUShaderStage.FRAGMENT})),
			{binding: 2, texture: {sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT},
			...Array.makeBy(4, i => ({
				binding: i + 3,
				texture: i === 2 ? {sampleType: 'unfilterable-float' as const} : {},
				visibility: GPUShaderStage.FRAGMENT
			})),
			{binding: 7, texture: {sampleType: 'uint'}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const bright = device.createBindGroupLayout({
		entries: [{binding: 0, texture: {}, visibility: GPUShaderStage.FRAGMENT}]
	})
	const shader = worldShader(device, 'Signal landscape', `${lagoon}\n${hills}\n${sketchbook}`)
	const pipeline = Effect.fnUntraced(function* (vertex: string, fragment: string) {
		const finish = fragment === 'impression'
		const shade =
			vertex === 'occluder' || vertex === 'hillShade' || vertex === 'propSolidShade' || vertex === 'propLeafShade'
		const mirror = vertex === 'reflection' || fragment === 'skyImage'
		const edge = vertex === 'ridge'
		const mist = vertex === 'mist' || vertex === 'fallsMist'
		const overlay = edge || mist
		const ridgeBuffer: GPUVertexBufferLayout = {
			arrayStride: 32,
			attributes: [
				{format: 'float32x4', offset: 0, shaderLocation: 0},
				{format: 'float32x4', offset: 16, shaderLocation: 1}
			],
			stepMode: 'instance'
		}
		const color: GPUBlendComponent = {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
		const buffers = layoutsOf(vertex)
		const blend = overlay
			? {blend: {alpha: {dstFactor: 'one-minus-src-alpha' as const, srcFactor: 'one' as const}, color}}
			: {}
		const writeMask = fragment === 'depthOnly' || fragment === 'bankDepth' ? 0 : GPUColorWrite.ALL
		const contourMask = overlay ? 0 : writeMask
		const targets: GPUColorTargetState[] =
			mirror || finish
				? [{format: engine.glass.format, writeMask}]
				: [
						{format: 'rgba8unorm', writeMask, ...blend},
						{format: 'rgba8unorm', writeMask: contourMask},
						{format: 'rgba8unorm', writeMask: contourMask},
						{format: 'r32float', writeMask: contourMask},
						{format: 'r32uint', writeMask: contourMask}
					]
		return yield* Effect.promise(() =>
			device.createRenderPipelineAsync({
				depthStencil: {
					depthCompare: 'less-equal',
					depthWriteEnabled: !overlay,
					format: shade ? 'depth16unorm' : engine.glass.depthFormat
				},
				fragment: {...shader.stage(fragment), targets: shade ? [] : targets},
				layout: device.createPipelineLayout({
					bindGroupLayouts: [shade ? engine.shadowLayout : engine.frameLayout, finish ? proof : layout]
				}),
				multisample: {count: finish ? engine.glass.samples : 1},
				primitive: {topology: overlay ? 'triangle-strip' : 'triangle-list'},
				vertex: {...shader.stage(vertex), buffers: edge ? [ridgeBuffer] : buffers}
			})
		)
	})
	const [
		asset,
		groveParts,
		land,
		plates,
		wild,
		prepass,
		shade,
		mirror,
		stone,
		foliage,
		falls,
		water,
		sky,
		skyImage,
		mist,
		contours,
		print,
		bloom
	] = yield* Effect.all(
		[
			Effect.flatMap(loadParcel(parcel), readLagoon),
			Effect.flatMap(loadParcel(groveParcel), readGrove),
			Effect.all(
				{
					blade: pipeline('blade', 'tuft'),
					earth: pipeline('earth', 'hillside'),
					guide: pipeline('guidingWind', 'windStroke'),
					propLeaf: pipeline('propLeaf', 'propFoliage'),
					propSolid: pipeline('propSolid', 'propPaint'),
					river: pipeline('river', 'rapids'),
					streamer: pipeline('streamer', 'vermilion')
				},
				{concurrency: 'unbounded'}
			),
			loadParcel(book),
			Effect.all(
				{
					fallsSpray: pipeline('fallsMist', 'fallsSpray'),
					hill: pipeline('hillShade', 'depthOnly'),
					propLeafShade: pipeline('propLeafShade', 'crownGaps'),
					propSolidShade: pipeline('propSolidShade', 'depthOnly')
				},
				{concurrency: 'unbounded'}
			),
			Effect.all(
				{
					bank: pipeline('reflection', 'bankDepth'),
					pool: pipeline('poolVertex', 'depthOnly'),
					stone: pipeline('scene', 'depthOnly')
				},
				{concurrency: 'unbounded'}
			),
			pipeline('occluder', 'gaps'),
			pipeline('reflection', 'inverted'),
			pipeline('scene', 'stone'),
			pipeline('scene', 'leafCard'),
			pipeline('current', 'torrent'),
			pipeline('poolVertex', 'poolPaint'),
			pipeline('domeVertex', 'daylight'),
			pipeline('domeVertex', 'skyImage'),
			pipeline('mist', 'spray'),
			pipeline('ridge', 'graphite'),
			pipeline('domeVertex', 'impression'),
			Effect.promise(() =>
				device.createRenderPipelineAsync({
					fragment: {...shader.stage('bleed'), targets: [{format: 'rgba8unorm'}]},
					layout: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, bright]}),
					vertex: shader.stage('domeVertex')
				})
			)
		],
		{concurrency: 'unbounded'}
	)
	const memory = {buffers: 0, textures: 0}
	const grove = uploadGrove(device, groveParts)
	memory.buffers += grove.bytes
	const stream = highlands(engine, asset.country, grove)
	const close = {cove: true}
	const uploadSheet = Effect.fnUntraced(function* (image: Blob | OffscreenCanvas) {
		const chain = yield* mipChain(image)
		const [first] = chain
		const atlas = device.createTexture({
			format: 'rgba8unorm',
			mipLevelCount: chain.length,
			size: [first.width, first.height],
			usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.RENDER_ATTACHMENT
		})
		Array.forEach(chain, (source, mipLevel) => {
			device.queue.copyExternalImageToTexture({source}, {mipLevel, texture: atlas}, [source.width, source.height])
			memory.textures += source.width * source.height * 4
		})
		return atlas
	})
	const nib = brushwork(device, plates)
	memory.textures += nib.bytes
	const [atlas, strokes] = yield* Effect.all([uploadSheet(new Blob([asset.image])), uploadSheet(nib.atlas)], {
		concurrency: 'unbounded'
	})
	const environment = new Environment()
	const tracks = device.createBuffer({
		size: environment.words.byteLength,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	memory.buffers += environment.words.byteLength
	const bind = device.createBindGroup({
		entries: [
			{binding: 0, resource: atlas.createView()},
			{binding: 1, resource: {buffer: tracks}},
			{binding: 2, resource: strokes.createView()},
			{binding: 3, resource: device.createSampler({magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear'})}
		],
		layout
	})
	function upload(part: typeof asset.terrain) {
		const vertices = shape(device, part.vertices, GPUBufferUsage.VERTEX)
		const indices = shape(device, part.indices, GPUBufferUsage.INDEX)
		memory.buffers += vertices.size + indices.size
		return {
			destroy() {
				vertices.destroy()
				indices.destroy()
			},
			draw(pass: GPURenderPassEncoder, program: GPURenderPipeline, count = part.count) {
				pass.setPipeline(program)
				pass.setVertexBuffer(0, vertices)
				pass.setIndexBuffer(indices, 'uint16')
				pass.drawIndexed(count)
			}
		}
	}
	const edges = shape(device, ridges(asset.terrain, asset.ridges), GPUBufferUsage.VERTEX)
	memory.buffers += edges.size
	const terrain = upload(asset.terrain)
	const cards = upload(asset.foliage)
	const curtain = upload(asset.falls)
	engine.stats.addBuffer(memory.buffers)
	engine.stats.addTexture(memory.textures)
	function sheet(width: number, height: number) {
		function target(format: GPUTextureFormat, scale = 1) {
			return device.createTexture({
				format,
				size: [Math.ceil(width / scale), Math.ceil(height / scale)],
				usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
			})
		}
		const paper = target('rgba8unorm')
		const contour = target('rgba8unorm')
		const details = target('rgba8unorm')
		const range = target('r32float')
		const dye = target('r32uint')
		const depth = target(engine.glass.depthFormat)
		const glow = target('rgba8unorm', 4)
		const source = device.createBindGroup({entries: [{binding: 0, resource: paper.createView()}], layout: bright})
		const pages = [paper, contour, depth, glow, details, range, dye]
		const group = device.createBindGroup({
			entries: Array.map([paper, contour, depth, glow, details, range, nib.texture, dye], (texture, binding) => ({
				binding,
				resource: texture.createView()
			})),
			layout: proof
		})
		const bytes = width * height * 24 + glow.width * glow.height * 4
		engine.stats.addTexture(bytes)
		return {
			begin(encoder: GPUCommandEncoder, stamp: Pick<GPURenderPassDescriptor, 'timestampWrites'>) {
				return encoder.beginRenderPass({
					...stamp,
					colorAttachments: Array.map([paper, contour, details, range, dye], texture => ({
						loadOp: 'clear' as const,
						storeOp: 'store' as const,
						view: texture.createView()
					})),
					depthStencilAttachment: {
						depthClearValue: 1,
						depthLoadOp: 'clear',
						depthStoreOp: 'store',
						view: depth.createView()
					}
				})
			},
			bleed(encoder: GPUCommandEncoder, frame: GPUBindGroup, stamp: Pick<GPURenderPassDescriptor, 'timestampWrites'>) {
				const pass = encoder.beginRenderPass({
					...stamp,
					colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: glow.createView()}]
				})
				pass.setBindGroup(0, frame)
				pass.setBindGroup(1, source)
				pass.setPipeline(bloom)
				pass.draw(3)
				pass.end()
			},
			destroy() {
				for (const texture of pages) texture.destroy()
				engine.stats.addTexture(-bytes)
			},
			group,
			height,
			width
		}
	}
	const current = MutableRef.make(Option.none<ReturnType<typeof sheet>>())
	const landmark: Landmark = {
		destroy() {
			Option.map(current.current, page => {
				page.destroy()
			})
			stream.destroy()
			grove.destroy()
			for (const item of [terrain, cards, curtain, atlas, strokes, nib.texture, tracks, edges]) item.destroy()
			engine.stats.addBuffer(-memory.buffers)
			engine.stats.addTexture(-memory.textures)
		},
		mirror(pass) {
			device.queue.writeBuffer(tracks, 0, environment.words)
			pass.setBindGroup(1, bind)
			if (close.cove) {
				terrain.draw(pass, prepass.bank)
				terrain.draw(pass, mirror)
				cards.draw(pass, mirror)
				curtain.draw(pass, mirror)
			}
			pass.setPipeline(skyImage)
			pass.draw(3)
		},
		paint(pass) {
			Option.map(current.current, page => {
				pass.setBindGroup(1, page.group)
				pass.setPipeline(print)
				pass.draw(3)
			})
		},
		prepare(encoder, frame, width, height, stamps) {
			const page = pipe(
				current.current,
				Option.filter(p => p.width === width && p.height === height),
				Option.getOrElse(() => {
					Option.map(current.current, p => {
						p.destroy()
					})
					const next = sheet(width, height)
					current.current = Option.some(next)
					return next
				})
			)
			const pass = page.begin(encoder, stamps.scene)
			pass.setBindGroup(0, frame)
			pass.setBindGroup(1, bind)
			// Seed only opaque surfaces. Moving cutouts still decide coverage in their paint draw.
			if (close.cove) {
				terrain.draw(pass, prepass.stone)
				terrain.draw(pass, prepass.pool, asset.shore)
				terrain.draw(pass, stone)
				terrain.draw(pass, water, asset.shore)
				curtain.draw(pass, falls)
				cards.draw(pass, foliage)
			}
			stream.draw(pass, land)
			pass.setPipeline(sky)
			pass.draw(3)
			if (close.cove) {
				pass.setPipeline(contours)
				pass.setVertexBuffer(0, edges)
				pass.draw(4, edges.size / 32)
			}
			engine.cast.draw(pass)
			engine.cast.reveal(pass)
			engine.cast.lines(pass)
			pass.setBindGroup(1, bind)
			if (close.cove) {
				pass.setPipeline(mist)
				pass.draw(4, 27 + 144)
			}
			stream.spray(pass, wild.fallsSpray)
			pass.end()
			page.bleed(encoder, frame, stamps.bloom)
		},
		shadow(pass, frame) {
			pass.setBindGroup(0, frame)
			pass.setBindGroup(1, bind)
			if (close.cove) {
				terrain.draw(pass, shade)
				cards.draw(pass, shade)
			}
			stream.shadow(pass, wild.hill, wild.propSolidShade, wild.propLeafShade)
		},
		step(x, z, view, journey) {
			close.cove = stream.step(x, z, view, journey)
		}
	}
	return {
		environment,
		foliage: asset.foliage.vertices,
		land: asset.land,
		landmark,
		sand: asset.sand,
		terrain: asset.terrain
	}
})
