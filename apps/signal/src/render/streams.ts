// Five fixed places of 12 MiB for the stretches that are on the device.
import {
	Array,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Result,
	Struct,
	Tuple,
	pipe
} from 'effect'

import type {Faces} from './faces.ts'
import {Side} from './lying.ts'
import {Movers} from './moving.ts'
import {FIRST_WORD} from './pack.ts'
import type {BlockDrawing, BlockLayer, BlockSides, BlockSlot} from './pack.ts'
import type {StretchLight} from './palette.ts'
import type {Brush} from './tape.ts'

import {f32, isFiniteNumber, u32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// What the land can be made of, by the number the shader knows it by.
const EARTH: Readonly<Record<string, number>> = {
	basalt: 7,
	granite: 3,
	moss: 8,
	mud: 2,
	plate: 9,
	rockfloor: 10,
	sand: 6,
	sandstone: 4,
	shards: 11,
	snow: 12,
	track: 5,
	trod: 13,
	turf: 1
}

export const SLOT_BYTES = 12 * 1024 * 1024
export const SLOT_COUNT = 5
const ZERO_VALUES = new Float32Array(32)

export type DrawCall = {
	readonly balls: Float32Array
	readonly c: Option.Option<Vec3>
	readonly count: number
	readonly far: boolean
	readonly first: number
	readonly from: number
	readonly horizon: number
	readonly owner: number
	readonly pigment: number
	readonly planes: Float32Array
	readonly r: number
	readonly ring: number
	readonly to: number
	visible: boolean
}

export type TerrainLayer = {
	readonly draws: readonly DrawCall[]
	readonly faces: Faces
	readonly index: Option.Option<ArrayBuffer | ArrayBufferView>
	readonly kind: string
	readonly vertex: ArrayBuffer | ArrayBufferView
}

export type StretchRenderBody = {
	readonly lamps: Option.Option<Float32Array<ArrayBuffer>>
	readonly layers: readonly (BlockLayer | TerrainLayer)[]
	readonly light: Option.Option<StretchLight>
	readonly mid: Vec3
	readonly origin: Vec3
	readonly seaLevel: number
	readonly sheets: readonly string[]
	readonly wind: readonly [number, number]
}

export type BufferSlice = {readonly buffer: GPUBuffer; readonly offset: number; readonly size: number}

export type ResidentBlock = {
	bind: Option.Option<GPUBindGroup>
	readonly body: BlockLayer
	readonly centres: Float32Array<ArrayBuffer>
	readonly drawOrder: DrawOrder
	readonly ink: BlockDrawing['ink']
	readonly ins: BufferSlice
	readonly movers: Movers
	readonly order: BufferSlice
	origin: Vec3
	readonly poses: Option.Option<BufferSlice>
	readonly raw: GPUBuffer
	readonly regions: BlockDrawing['regions']
	readonly runs: Uint32Array<ArrayBuffer>
	readonly v: Float32Array<ArrayBuffer>
}

export type ResidentTerrain = {
	readonly draws: readonly DrawCall[]
	readonly index: Option.Option<BufferSlice>
	readonly kind: string
	readonly source: Uint32Array
	readonly vertex: BufferSlice
}

export type UploadChunk = {readonly start: number; readonly view: Uint8Array}

export type ResidentSlot = {
	block: Option.Option<ResidentBlock>
	body: Option.Option<StretchRenderBody>
	bytes: number
	cursor: number
	readonly i: number
	key: Option.Option<string>
	readonly land: GPUBindGroup
	layers: readonly ResidentTerrain[]
	origin: Vec3
	part: number
	readonly raw: GPUBuffer
	readonly u: GPUBuffer
	uploads: readonly UploadChunk[]
	readonly values: Float32Array<ArrayBuffer>
}

// What the renderer holds on the device: resident stretch slots, static/dynamic buffers and GPU textures.
export class StreamStats {
	stretchBytes = 0
	bufferBytes = 0
	textureBytes = 0
	stretches = 0

	get bytes() {
		return this.bufferBytes + this.textureBytes
	}

	hold(bytes: number) {
		this.stretchBytes += bytes
		this.stretches += bytes > 0 ? 1 : -1
	}

	addBuffer(bytes: number) {
		this.bufferBytes += bytes
	}

	addTexture(bytes: number) {
		this.textureBytes += bytes
	}
}

// The order in which one block's pieces are drawn, written anew for each picture: a run of piece numbers per slot.
export class DrawOrder {
	readonly ends: Uint32Array
	readonly words: Uint32Array<ArrayBuffer>

	constructor(words: Uint32Array<ArrayBuffer>, ends: Uint32Array) {
		this.words = words
		this.ends = ends
	}

	append(slot: number, value: number) {
		const at = u32(this.ends, slot)
		this.words[at] = value
		this.ends[slot] = Number.increment(at)
	}

	// The pen edges of a piece already form a run in one slot.
	appendPens(strokes: Uint32Array, from: number) {
		if (from <= 0) return
		const slot = u32(strokes, from)
		const end = u32(strokes, Number.increment(from))
		const at = {read: from + 2, write: u32(this.ends, slot)}
		while (at.read < end) {
			this.words[at.write] = u32(strokes, at.read)
			at.read += 1
			at.write += 1
		}
		this.ends[slot] = at.write
	}

	private swap(a: number, b: number) {
		const word = u32(this.words, a)
		this.words[a] = u32(this.words, b)
		this.words[b] = word
	}

	// Sorts a slot into what is paint, what lies across the rim of the ink, and what is ink.
	part(slot: BlockSlot, rays: Float32Array, side: (x: number, y: number, z: number, radius: number) => number) {
		const first = slot.begin - FIRST_WORD
		const at = {across: first, end: first + slot.count, next: first}
		while (at.next < at.end) {
			const ray = u32(this.words, at.next) * 4
			const lies = side(f32(rays, ray), f32(rays, Number.increment(ray)), f32(rays, ray + 2), f32(rays, ray + 3))
			if (lies === Side.Ink) {
				at.end = Number.decrement(at.end)
				this.swap(at.next, at.end)
			} else {
				if (lies === Side.Paint) {
					this.swap(at.next, at.across)
					at.across = Number.increment(at.across)
				}
				at.next = Number.increment(at.next)
			}
		}
		return {across: at.end - at.across, ink: first + slot.count - at.end, paint: at.across - first} satisfies BlockSides
	}
}

export function asBytes(source: ArrayBuffer | ArrayBufferView) {
	if (source instanceof ArrayBuffer) return new Uint8Array(source)
	return new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
}

export function isBlockLayer(layer: BlockLayer | TerrainLayer): layer is BlockLayer {
	return Predicate.hasProperty(layer, 'chunks')
}

export function bindCorners(pass: Brush, layer: ResidentSlot['layers'][number]) {
	pass.setVertexBuffer(0, layer.vertex.buffer, layer.vertex.offset, layer.vertex.size)
	Option.map(layer.index, index => {
		pass.setIndexBuffer(index.buffer, 'uint32', index.offset, index.size)
	})
}

export function createStreams(options: {
	readonly actorLayout: GPUBindGroupLayout
	readonly book: GPUBuffer
	readonly device: GPUDevice
	readonly landLayout: GPUBindGroupLayout
	readonly own: (resource: GPUBuffer | GPUTexture) => void
	readonly stats: StreamStats
}) {
	function makeBuffer(size: number, usage: number) {
		const buf = options.device.createBuffer({size, usage: usage + GPUBufferUsage.COPY_DST})
		options.own(buf)
		options.stats.addBuffer(size)
		return buf
	}

	const areas = MutableHashMap.empty<string, ResidentSlot>()
	const pending = MutableHashMap.empty<string, ResidentSlot>()
	const slots: readonly ResidentSlot[] = Array.makeBy(SLOT_COUNT, index => {
		const raw = makeBuffer(SLOT_BYTES, GPUBufferUsage.VERTEX + GPUBufferUsage.INDEX + GPUBufferUsage.STORAGE)
		const u = makeBuffer(128, GPUBufferUsage.UNIFORM)
		const land = options.device.createBindGroup({
			entries: [{binding: 5, resource: {buffer: u}}],
			layout: options.landLayout
		})
		return {
			block: Option.none(),
			body: Option.none(),
			bytes: 0,
			cursor: 0,
			i: index,
			key: Option.none(),
			land,
			layers: [],
			origin: [0, 0, 0],
			part: 0,
			raw,
			u,
			uploads: [],
			values: new Float32Array(32)
		}
	})

	const revisionCounter = MutableRef.make(0)

	function init(key: string, body: StretchRenderBody) {
		if (MutableHashMap.has(areas, key) || MutableHashMap.has(pending, key)) return -1
		return Option.match(
			key === 'far'
				? Option.fromNullishOr(slots[4])
				: Array.findFirst(slots, slot => slot.i < 4 && Option.isNone(slot.key)),
			{
				onNone: Function.constant(-1),
				onSome: slot => {
					if (Option.isSome(slot.key)) return -1
					const uploads = Array.empty<UploadChunk>()
					const bytes = MutableRef.make(0)
					const block = MutableRef.make(Option.none<ResidentBlock>())

					function alloc(source: Option.Option<ArrayBuffer | ArrayBufferView>, align = 4) {
						return Option.flatMap(source, raw => {
							if (raw.byteLength === 0) return Option.none<BufferSlice>()
							const view = asBytes(raw)
							const start = Math.ceil(bytes.current / align) * align
							if (view.byteLength % 4 !== 0) return Option.none<BufferSlice>()
							uploads[uploads.length] = {start, view}
							bytes.current = start + view.byteLength
							return Option.some<BufferSlice>({buffer: slot.raw, offset: start, size: view.byteLength})
						})
					}

					const layers: readonly ResidentTerrain[] = Array.filterMap(body.layers, item => {
						if (isBlockLayer(item)) {
							if (item.instances.byteLength > 0 && Option.isNone(block.current)) {
								Option.zipWith(alloc(Option.some(item.instances), 256), item.drawing, (ins, drawing) => {
									const poses = alloc(item.poses, 256)
									const indices = new Uint32Array(drawing.regions.capacity)
									const orderOffset = Math.ceil(bytes.current / 256) * 256
									const order: BufferSlice = {buffer: slot.raw, offset: orderOffset, size: indices.byteLength}
									bytes.current = orderOffset + order.size
									block.current = Option.some({
										bind: Option.none(),
										body: item,
										centres: new Float32Array(item.chunks),
										drawOrder: new DrawOrder(indices, drawing.regions.ends),
										ink: drawing.ink,
										ins,
										movers: new Movers(item, drawing.regions),
										order,
										origin: body.origin,
										poses,
										raw: slot.raw,
										regions: drawing.regions,
										runs: new Uint32Array(item.chunks),
										v: item.instances
									})
								})
							}
							return Result.failVoid
						}
						return Option.match(alloc(Option.some(item.vertex)), {
							onNone: () => Result.failVoid,
							onSome: vertex => {
								const index = alloc(item.index)
								return Result.succeed<ResidentTerrain>({
									draws: item.draws,
									index,
									kind: item.kind,
									source: Option.match(item.index, {
										onNone: () => new Uint32Array(),
										onSome: raw => {
											const view = asBytes(raw)
											return new Uint32Array(view.buffer, view.byteOffset, view.byteLength / 4)
										}
									}),
									vertex
								})
							}
						})
					})

					if (bytes.current > SLOT_BYTES) return -1
					const target = slots[slot.i]
					if (Predicate.isUndefined(target)) return -1
					target.key = Option.some(key)
					target.body = Option.some(body)
					target.origin = body.origin
					target.block = block.current
					target.layers = layers
					target.bytes = bytes.current
					target.uploads = uploads
					target.part = 0
					target.cursor = 0
					MutableHashMap.set(pending, key, target)
					return bytes.current
				}
			}
		)
	}

	function next(key: string, limit = 163_840) {
		return pipe(
			pending,
			MutableHashMap.get(key),
			Option.match({
				onNone: () => MutableHashMap.has(areas, key),
				onSome: slot => {
					const target = slots[slot.i]
					if (Predicate.isUndefined(target)) return false
					const left = MutableRef.make(isFiniteNumber(limit) ? Math.floor(limit / 4) * 4 : Infinity)
					while (target.part < target.uploads.length && left.current > 0) {
						const chunk = target.uploads[target.part]
						if (Predicate.isUndefined(chunk)) break
						const step = Number.min(chunk.view.byteLength - target.cursor, left.current)
						options.device.queue.writeBuffer(
							target.raw,
							chunk.start + target.cursor,
							chunk.view.buffer,
							chunk.view.byteOffset + target.cursor,
							step
						)
						left.current -= step
						target.cursor += step
						if (target.cursor >= chunk.view.byteLength) {
							target.part = Number.increment(target.part)
							target.cursor = 0
						}
					}
					if (target.part < target.uploads.length) return false
					Option.map(target.body, body => {
						const blow = Option.flatMap(body.light, Struct.get('blow'))
						const cover = Option.flatMap(body.light, Struct.get('cover'))
						const wet = Option.flatMap(body.light, Struct.get('wet'))
						const dry = pipe(
							body.light,
							Option.flatMap(Struct.get('dry')),
							Option.getOrElse(() => Tuple.make(1, 1, 1))
						)
						target.values.set(ZERO_VALUES)
						target.values.set(target.origin, 0)
						target.values[3] = body.sheets.length
						target.values.set([body.wind[0], body.wind[1], Option.getOrElse(blow, Function.constant(0.42)), 26], 4)
						target.values.set([body.seaLevel, dry[0], dry[1], dry[2]], 8)
						target.values.set(
							[
								Option.getOrElse(cover, Function.constant(0.5)),
								Option.getOrElse(wet, Function.constant(0)),
								0,
								pipe(
									body.sheets,
									Array.findFirstIndex(name => name === 'sand'),
									Option.getOrElse(Function.constant(-1))
								)
							],
							12
						)
						target.values.set(
							// Eight grounds to a stretch.
							Array.makeBy(8, nth => EARTH[body.sheets[nth] ?? ''] ?? 0),
							16
						)
						options.device.queue.writeBuffer(target.u, 0, target.values)
					})
					Option.map(target.block, block => {
						const poses = Option.getOrElse(block.poses, () => block.ins)
						target.block = Option.some({
							...block,
							bind: Option.some(
								options.device.createBindGroup({
									entries: [
										{binding: 0, resource: block.ins},
										{binding: 1, resource: poses},
										{binding: 3, resource: block.order},
										{binding: 5, resource: {buffer: target.u}},
										{binding: 6, resource: {buffer: options.book}}
									],
									layout: options.actorLayout
								})
							),
							origin: target.origin
						})
					})
					target.uploads = []
					MutableHashMap.remove(pending, key)
					MutableHashMap.set(areas, key, target)
					MutableRef.increment(revisionCounter)
					options.stats.hold(target.bytes)
					return true
				}
			})
		)
	}

	return {
		add: (key: string, body: StretchRenderBody) => {
			if (init(key, body) < 0) return false
			return next(key, Infinity)
		},
		areas,
		drop: (key: string) => {
			const inAreas = MutableHashMap.get(areas, key)
			pipe(
				inAreas,
				Option.orElse(() => MutableHashMap.get(pending, key)),
				Option.map(slot => {
					const target = slots[slot.i]
					if (Predicate.isUndefined(target)) return
					if (Option.isSome(inAreas)) {
						MutableHashMap.remove(areas, key)
						MutableRef.increment(revisionCounter)
						options.stats.hold(-target.bytes)
					}
					MutableHashMap.remove(pending, key)
					target.key = Option.none()
					target.body = Option.none()
					target.layers = []
					target.block = Option.none()
					target.uploads = []
				})
			)
		},
		init,
		next,
		revision: () => revisionCounter.current
	}
}
