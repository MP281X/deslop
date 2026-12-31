import {Array, Effect, MutableRef, Number, Option, pipe} from 'effect'

import {brushwork, synthesize} from './brushwork.ts'
import {worldShader} from './engine.ts'
import type {Engine, Landmark} from './engine.ts'
import {Environment} from './environment.ts'
import {readGrove, uploadGrove} from './grove.ts'
import {highlands} from './highlands.ts'
import hills from './highlands.wgsl?raw'
import lagoon from './lagoon.wgsl?raw'
import {Held} from './meter.ts'
import {withMips} from './mips.ts'
import {wardMesh} from './props.ts'
import {ridges} from './ridges.ts'
import sketchbook from './sketchbook.wgsl?raw'

import groveParcel from '#bin/grove.bin?url'
import parcel from '#bin/lagoon.bin?url'
import quarter from '#bin/quarter.bin?url'
import rooms from '#bin/rooms.bin?url'
import sanctuary from '#bin/sanctuary.bin?url'
import book from '#bin/sketchbook.bin?url'
import stratus from '#bin/stratus.bin?url'
import wilds from '#bin/wilds.bin?url'
import {shape} from '#paint/outdoors.ts'
import {readLagoon} from '#rules/lagoon.ts'
import {f32} from '#rules/math.ts'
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
	if (vertex === 'streamer' || vertex === 'treeCrown') return [PROP_INSTANCE]
	if (vertex === 'droplets' || vertex === 'guidingWind' || vertex === 'mist' || vertex === 'domeVertex') return []
	if (vertex === 'fallsMist') {
		return [
			{
				arrayStride: 16,
				attributes: [{format: 'float32x4' as const, offset: 0, shaderLocation: 0}],
				stepMode: 'instance' as const
			} satisfies GPUVertexBufferLayout
		]
	}
	if (
		vertex === 'propDepth' ||
		vertex === 'propSolid' ||
		vertex === 'propLeaf' ||
		vertex === 'propSolidShade' ||
		vertex === 'propLeafShade'
	) {
		return [VERTEX, PROP_INSTANCE]
	}
	const patch = vertex === 'earth' || vertex === 'river' || vertex === 'hillShade'
	if (vertex === 'blade') {
		return [
			{
				arrayStride: 4,
				attributes: [{format: 'uint32' as const, offset: 0, shaderLocation: 0}],
				stepMode: 'instance' as const
			}
		]
	}
	if (patch) {
		return [
			{
				arrayStride: 64,
				attributes: Array.makeBy(4, shaderLocation => ({
					format: 'float32x4' as const,
					offset: 16 * shaderLocation,
					shaderLocation
				})),
				stepMode: 'vertex' as const
			} satisfies GPUVertexBufferLayout
		]
	}
	return [VERTEX]
}
export const openLagoon = Effect.fn('Signal.openLagoon')(function* (engine: Engine, failed: () => void) {
	const device = engine.device
	const layout = device.createBindGroupLayout({
		entries: [
			{binding: 0, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 1, buffer: {}, visibility: GPUShaderStage.FRAGMENT + GPUShaderStage.VERTEX},
			{binding: 2, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 3, sampler: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 4, texture: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const plotLayout = device.createBindGroupLayout({
		entries: [{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}]
	})
	const proof = device.createBindGroupLayout({
		entries: [
			...Array.makeBy(2, binding => ({binding, texture: {}, visibility: GPUShaderStage.FRAGMENT})),
			...Array.makeBy(4, i => ({
				binding: i + 3,
				texture: i === 2 ? {sampleType: 'unfilterable-float' as const} : {},
				visibility: GPUShaderStage.FRAGMENT
			})),
			{binding: 7, texture: {sampleType: 'uint'}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const bright = device.createBindGroupLayout({
		entries: Array.makeBy(2, binding => ({binding, texture: {}, visibility: GPUShaderStage.FRAGMENT}))
	})
	const shader = worldShader(device, 'Signal landscape', `${lagoon}\n${hills}\n${sketchbook}`)
	const pipeline = Effect.fnUntraced(function* (
		vertex: string,
		fragment: string,
		options: {readonly plate?: number} = {}
	) {
		const finish = fragment === 'impression'
		const shade =
			vertex === 'occluder' || vertex === 'hillShade' || vertex === 'propSolidShade' || vertex === 'propLeafShade'
		const mirror = vertex === 'reflection' || fragment === 'skyImage'
		const seeded = fragment === 'stone' || fragment === 'poolPaint'
		const depthCompare = seeded ? 'equal' : 'less-equal'
		const edge = vertex === 'ridge'
		const mist = vertex === 'droplets' || vertex === 'mist' || vertex === 'fallsMist'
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
					depthCompare: finish ? 'always' : depthCompare,
					depthWriteEnabled: !finish && !overlay && !seeded,
					format: shade ? 'depth16unorm' : engine.glass.depthFormat
				},
				fragment: {
					...shader.stage(fragment),
					...(finish ? {constants: {plate: options.plate ?? -1}} : {}),
					targets: shade ? [] : targets
				},
				layout: device.createPipelineLayout({
					bindGroupLayouts: [
						shade ? engine.shadowLayout : engine.frameLayout,
						finish ? proof : layout,
						...(vertex === 'blade' ? [plotLayout] : [])
					]
				}),
				primitive: {topology: overlay ? 'triangle-strip' : 'triangle-list'},
				vertex: {...shader.stage(vertex), buffers: edge ? [ridgeBuffer] : buffers}
			})
		)
	})
	const [
		asset,
		groveParts,
		skyPlate,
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
			Effect.all(
				Array.map([groveParcel, sanctuary, quarter, rooms, wilds], url => Effect.flatMap(loadParcel(url), readGrove)),
				{concurrency: 'unbounded'}
			),
			loadParcel(stratus),
			Effect.all(
				{
					blade: pipeline('blade', 'tuft'),
					crown: pipeline('treeCrown', 'canopy'),
					earth: pipeline('earth', 'hillside'),
					guide: pipeline('guidingWind', 'windStroke'),
					propDepth: pipeline('propDepth', 'depthOnly'),
					propLeaf: pipeline('propLeaf', 'propFoliage'),
					propSolid: pipeline('propSolid', 'propPaint'),
					river: pipeline('river', 'rapids'),
					streamer: pipeline('streamer', 'vermilion')
				},
				{concurrency: 'unbounded'}
			),
			Effect.flatMap(loadParcel(book), bytes => {
				const atlas = new Blob([new Uint8Array(bytes, 1024 * 1024)])
				return Effect.map(synthesize(bytes), levels => ({atlas, levels}))
			}),
			Effect.all(
				{
					droplets: pipeline('droplets', 'droplet'),
					fallsSpray: pipeline('fallsMist', 'fallsSpray'),
					hill: pipeline('hillShade', 'depthOnly'),
					propLeafShade: pipeline('propLeafShade', 'depthOnly'),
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
			Effect.all(
				{
					ink: pipeline('domeVertex', 'impression', {plate: 0}),
					normal: pipeline('domeVertex', 'impression', {plate: 1}),
					transition: pipeline('domeVertex', 'impression')
				},
				{concurrency: 'unbounded'}
			),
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
	const grove = uploadGrove(
		device,
		Array.flatMap(groveParts, (group, i) =>
			i >= 2 ? Array.map(group, piece => ({...piece, name: wardMesh(piece.name)})) : group
		)
	)
	const close = {cove: true}
	function uploadSheet(image: Blob) {
		return withMips(image, chain => {
			const [first] = chain
			const texture = device.createTexture({
				format: 'rgba8unorm',
				label: Held.Atlas,
				mipLevelCount: chain.length,
				size: [first.width, first.height],
				usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.RENDER_ATTACHMENT
			})
			Array.forEach(chain, (source, mipLevel) => {
				device.queue.copyExternalImageToTexture({source}, {mipLevel, texture}, [source.width, source.height])
			})
			return texture
		})
	}
	const clouds = device.createTexture({
		format: 'r8unorm',
		label: Held.Atlas,
		size: [4096, 652],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	device.queue.writeTexture({texture: clouds}, skyPlate, {bytesPerRow: 4096}, [4096, 652])
	const nib = brushwork(device, plates.levels)
	const [atlas, strokes] = yield* Effect.all([uploadSheet(new Blob([asset.image])), uploadSheet(plates.atlas)], {
		concurrency: 'unbounded'
	})
	const stream = highlands(
		engine,
		asset.country,
		grove,
		Int16Array.from(new Int16Array(asset.terrain.vertices.buffer, asset.terrain.vertices.byteOffset, 51 * 51 * 10)),
		plotLayout,
		failed
	)
	const environment = new Environment()
	function uniformBuffer(size: number) {
		return device.createBuffer({size, usage: GPUBufferUsage.UNIFORM + GPUBufferUsage.COPY_DST})
	}
	const tracks = uniformBuffer(environment.words.byteLength)
	const gusts = uniformBuffer(environment.words.byteLength)
	const sun = uniformBuffer(engine.frameBuffer.size)
	const sunGroup = device.createBindGroup({
		entries: [{binding: 0, resource: {buffer: sun}}],
		layout: engine.shadowLayout
	})
	const sampler = device.createSampler({magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear'})
	function scenery(buffer: GPUBuffer) {
		return device.createBindGroup({
			entries: [
				{binding: 0, resource: atlas.createView()},
				{binding: 1, resource: {buffer}},
				{binding: 2, resource: strokes.createView()},
				{binding: 3, resource: sampler},
				{binding: 4, resource: clouds.createView()}
			],
			layout
		})
	}
	const bind = scenery(tracks)
	const staticBind = scenery(gusts)
	function upload(part: typeof asset.terrain) {
		const vertices = shape(device, part.vertices, GPUBufferUsage.VERTEX, Held.Terrain)
		const indices = shape(device, part.indices, GPUBufferUsage.INDEX, Held.Terrain)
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
	const edges = shape(device, ridges(asset.terrain, asset.ridges), GPUBufferUsage.VERTEX, Held.Terrain)
	const terrain = upload(asset.terrain)
	const cards = upload(asset.foliage)
	const curtain = upload(asset.falls)
	function sheet(width: number, height: number) {
		function target(format: GPUTextureFormat, scale = 1) {
			return device.createTexture({
				format,
				label: Held.Target,
				size: [Math.ceil(width / scale), Math.ceil(height / scale)],
				usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
			})
		}
		const paper = target('rgba8unorm')
		const contour = target('rgba8unorm')
		const details = target('rgba8unorm')
		const range = target('r32float')
		const dye = target('r32uint')
		const depth = device.createTexture({
			format: engine.glass.depthFormat,
			label: Held.Target,
			size: [width, height],
			usage: GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
		})
		const glow = target('rgba8unorm', 4)
		const source = device.createBindGroup({
			entries: [
				{binding: 0, resource: paper.createView()},
				{binding: 1, resource: contour.createView()}
			],
			layout: bright
		})
		const pages = [paper, contour, depth, glow, details, range, dye]
		const group = device.createBindGroup({
			entries: Array.map([paper, contour, glow, details, range, nib.texture, dye], (texture, index) => ({
				binding: index < 2 ? index : Number.increment(index),
				resource: texture.createView()
			})),
			layout: proof
		})
		return {
			begin(
				encoder: GPUCommandEncoder,
				stamp: Pick<GPURenderPassDescriptor, 'timestampWrites'>,
				loadOp: GPULoadOp = 'clear'
			) {
				return engine.meter.pass(encoder, {
					...stamp,
					colorAttachments: Array.map([paper, contour, details, range, dye], texture => ({
						loadOp,
						storeOp: 'store' as const,
						view: texture.createView()
					})),
					depthStencilAttachment: {
						depthClearValue: 1,
						depthLoadOp: loadOp,
						depthStoreOp: 'store',
						view: depth.createView()
					}
				})
			},
			bleed(encoder: GPUCommandEncoder, frame: GPUBindGroup, stamp: Pick<GPURenderPassDescriptor, 'timestampWrites'>) {
				const pass = engine.meter.pass(encoder, {
					...stamp,
					colorAttachments: [{loadOp: 'clear', storeOp: 'store', view: glow.createView()}]
				})
				pass.setBindGroup(0, frame)
				pass.setBindGroup(1, source)
				pass.setPipeline(bloom)
				pass.draw(3)
				pass.end()
			},
			depth: depth.createView(),
			destroy() {
				for (const texture of pages) texture.destroy()
			},
			group,
			height,
			opaque: depth,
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
			for (const item of [terrain, cards, curtain, atlas, strokes, clouds, nib.texture, tracks, gusts, sun, edges]) {
				item.destroy()
			}
		},
		heels: environment.contacts,
		light(encoder, stamp) {
			return stream.props.shadow(encoder, stamp, close)
		},
		mirror(pass) {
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
		paint(pass, frame) {
			Option.map(current.current, page => {
				pass.setBindGroup(1, page.group)
				// Read the final frame, not the pre-cull state: the fight can supply a tear in picture().
				const style = f32(frame, 56)
				const changing =
					(f32(frame, 87) > 0.5 && f32(frame, 86) < 19) ||
					f32(frame, 57) > 0 ||
					f32(frame, 75) > 0 ||
					f32(frame, 98) > 0 ||
					f32(frame, 103) > 0
				const uniform = style === 0 ? print.ink : print.normal
				pass.setPipeline(changing || (style > 0 && style < 1) ? print.transition : uniform)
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
			device.queue.writeBuffer(tracks, 0, environment.words)
			const split = stream.props.begin(encoder, page.opaque, stamps.cull)
			const first = page.begin(encoder, stamps.scene)
			first.setBindGroup(0, frame)
			first.setBindGroup(1, bind)
			// Seed only opaque surfaces. Moving cutouts still decide coverage in their paint draw.
			if (close.cove) {
				terrain.draw(first, prepass.stone)
				terrain.draw(first, prepass.pool, asset.shore)
				terrain.draw(first, stone)
				terrain.draw(first, water, asset.shore)
				curtain.draw(first, falls)
				if (!split) cards.draw(first, foliage)
			}
			stream.draw(first, land)
			const scene = {pass: first}
			if (split) {
				first.end()
				stream.props.retest(encoder, stamps.pyramid())
				scene.pass = page.begin(encoder, stamps.late(), 'load')
				scene.pass.setBindGroup(0, frame)
				scene.pass.setBindGroup(1, bind)
				scene.pass.setPipeline(land.propSolid)
				stream.props.finish(scene.pass)
				if (close.cove) cards.draw(scene.pass, foliage)
			}
			const pass: GPURenderPassEncoder = scene.pass
			stream.foliage(pass, land)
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
			pass.setPipeline(mist)
			pass.draw(4, close.cove ? 171 : 144, 0, close.cove ? 0 : 27)
			stream.spray(pass, wild.fallsSpray)
			if (Array.isReadonlyArrayNonEmpty(environment.contacts)) {
				pass.setPipeline(wild.droplets)
				pass.draw(4, 32 * environment.contacts.length)
			}
			pass.end()
			Option.map(stamps.bloom, stamp => page.bleed(encoder, frame, stamp))
			return page.depth
		},
		shadow(pass, snapshot) {
			// A guard miss finds more casters for the same light map. Keep the
			// original wind pose so turning cannot advance static leaf shadows.
			if (snapshot.refresh) {
				device.queue.writeBuffer(sun, 0, snapshot.frame)
				device.queue.writeBuffer(gusts, 0, environment.words)
			}
			pass.setBindGroup(0, sunGroup)
			pass.setBindGroup(1, staticBind)
			if (close.cove) {
				terrain.draw(pass, shade)
				cards.draw(pass, shade)
			}
			stream.shadow(pass, wild.hill, wild.propSolidShade, wild.propLeafShade)
		},
		step(x, z, view, journey) {
			close.cove = Number.max(Math.abs(x), Math.abs(z)) < 190

			return {mirror: close.cove, ready: stream.step(x, z, view, journey)}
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
