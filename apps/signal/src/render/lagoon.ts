import {Array, Effect, MutableRef, Option, pipe} from 'effect'

import {worldShader} from './engine.ts'
import type {Engine, Landmark} from './engine.ts'
import lagoon from './lagoon.wgsl?raw'
import {ridges} from './ridges.ts'

import parcel from '#bin/lagoon.bin?url'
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

function bitmap(blob: Blob, options: ImageBitmapOptions = {}) {
	return Effect.acquireRelease(
		Effect.promise(() => createImageBitmap(blob, options)),
		image => Effect.sync(() => image.close())
	)
}

const mipChain = Effect.fnUntraced(function* (image: Uint8Array<ArrayBuffer>) {
	const blob = new Blob([image])
	const first = yield* bitmap(blob)
	return [
		first,
		...(yield* Effect.all(
			Array.map([2, 4, 8], scale => bitmap(blob, {resizeQuality: 'high', resizeWidth: first.width / scale})),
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
			{binding: 3, sampler: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const proof = device.createBindGroupLayout({
		entries: [
			...Array.makeBy(2, binding => ({binding, texture: {}, visibility: GPUShaderStage.FRAGMENT})),
			{binding: 2, texture: {sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 3, texture: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const bright = device.createBindGroupLayout({
		entries: [{binding: 0, texture: {}, visibility: GPUShaderStage.FRAGMENT}]
	})
	const shader = worldShader(device, 'Sunlit Lagoon', lagoon)
	const pipeline = Effect.fnUntraced(function* (vertex: string, fragment: string) {
		const finish = fragment === 'impression'
		const shade = vertex === 'occluder'
		const mirror = vertex === 'reflection' || fragment === 'skyImage'
		const edge = vertex === 'ridge'
		const mist = vertex === 'mist'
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
		// Leave transmittance in alpha so the final ink fades behind spray.
		const dstFactor = edge ? ('one' as const) : ('one-minus-src-alpha' as const)
		const buffers = mist || vertex === 'domeVertex' ? [] : [VERTEX]
		const blend = overlay ? {blend: {alpha: {dstFactor, srcFactor: 'zero' as const}, color}} : {}
		const writeMask = overlay ? 0 : GPUColorWrite.ALL
		const targets: GPUColorTargetState[] =
			mirror || finish
				? [{format: engine.glass.format}]
				: [
						{format: 'rgba8unorm', ...blend},
						{format: 'rgba8unorm', writeMask}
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
	const [asset, shade, mirror, stone, foliage, falls, water, sky, skyImage, mist, contours, print, bloom] =
		yield* Effect.all(
			[
				Effect.flatMap(loadParcel(parcel), readLagoon),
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
	const chain = yield* mipChain(asset.image)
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
	// Eight planted heels and eight recent positions. All three materials
	// read this same short history; spray still comes from the fight.
	const history = new Float32Array(68)
	const tracks = device.createBuffer({
		size: history.byteLength,
		usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST
	})
	memory.buffers += history.byteLength
	const trail = {last: -Infinity, wet: -Infinity, x: 0, z: 0}
	const bind = device.createBindGroup({
		entries: [
			{binding: 0, resource: atlas.createView()},
			{binding: 1, resource: {buffer: tracks}},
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
	const edges = shape(device, ridges(asset.terrain, asset.shore), GPUBufferUsage.VERTEX)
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
		const depth = target(engine.glass.depthFormat)
		const glow = target('rgba8unorm', 4)
		const source = device.createBindGroup({entries: [{binding: 0, resource: paper.createView()}], layout: bright})
		const pages = [paper, contour, depth, glow]
		const group = device.createBindGroup({
			entries: Array.map(pages, (texture, binding) => ({binding, resource: texture.createView()})),
			layout: proof
		})
		const bytes = width * height * 12 + glow.width * glow.height * 4
		engine.stats.addTexture(bytes)
		return {
			begin(encoder: GPUCommandEncoder, stamp: Pick<GPURenderPassDescriptor, 'timestampWrites'>) {
				return encoder.beginRenderPass({
					...stamp,
					colorAttachments: Array.map([paper, contour], texture => ({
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
			for (const item of [terrain, cards, curtain, atlas, tracks, edges]) item.destroy()
			engine.stats.addBuffer(-memory.buffers)
			engine.stats.addTexture(-memory.textures)
		},
		mirror(pass) {
			pass.setBindGroup(1, bind)
			terrain.draw(pass, mirror)
			cards.draw(pass, mirror)
			curtain.draw(pass, mirror)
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
			terrain.draw(pass, stone)
			terrain.draw(pass, water, asset.shore)
			curtain.draw(pass, falls)
			cards.draw(pass, foliage)
			pass.setPipeline(sky)
			pass.draw(3)
			pass.setPipeline(contours)
			pass.setVertexBuffer(0, edges)
			pass.draw(4, edges.size / 32)
			engine.cast.draw(pass)
			engine.cast.reveal(pass)
			engine.cast.lines(pass)
			pass.setBindGroup(1, bind)
			pass.setPipeline(mist)
			pass.draw(4, 27)
			pass.end()
			page.bleed(encoder, frame, stamps.bloom)
		},
		shadow(pass, frame) {
			pass.setBindGroup(0, frame)
			pass.setBindGroup(1, bind)
			terrain.draw(pass, shade)
			cards.draw(pass, shade)
		},
		step(events, focus, time, options) {
			if (Math.hypot(focus.x - trail.x, focus.z - trail.z) > 2 || time - trail.last > 0.5) {
				history.set(new Float32Array(68))
				trail.wet = -Infinity
				trail.last = -Infinity
			}
			if (focus.y < 0) trail.wet = time
			for (const event of events) {
				const submerged = event.y < 0
				if (submerged) trail.wet = time
				if (time - trail.wet <= 2) {
					history.copyWithin(4, 0, 28)
					history.set([event.x, event.z, event.y, submerged ? time : -time])
				}
			}
			if (time - trail.last > 0.059) {
				history.copyWithin(36, 32, 60)
				history.set([focus.x, focus.z, focus.y, time], 32)
				trail.last = time
				trail.x = focus.x
				trail.z = focus.z
			}
			history.set([options.calm ? 0 : 1], 64)
			device.queue.writeBuffer(tracks, 0, history)
		}
	}
	return {land: asset.land, landmark, terrain: asset.terrain}
})
