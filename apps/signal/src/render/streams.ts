// Five fixed 12 MiB resident stretch slots + 8-layer 2048² ASTC-4x4 terrain sheet ring (lab/style/walk/streams.js).
import {
	Array,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Result,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Side} from './lying.ts'
import {FIRST_WORD, planBlockLayer} from './pack.ts'
import type {BlockLayer, BlockRegions, BlockShapeInfo, BlockSides, BlockSlot} from './pack.ts'
import type {StretchLight} from './palette.ts'

import {forRange, isFiniteNumber} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const STRIDE: Readonly<Record<string, number>> = {grass: 32, land: 32, leaf: 32, pen: 56, spray: 16, water: 32}

export const SLOT_BYTES = 12 * 1024 * 1024
export const SLOT_COUNT = 5
export const SHEET_SLOTS = 8

export type DrawCall = {
	readonly c: Option.Option<Vec3>
	readonly count: number
	readonly far: boolean
	readonly first: number
	readonly r: number
	readonly ring: number
}

export type TerrainLayer = {
	readonly draws: readonly DrawCall[]
	readonly index: Option.Option<ArrayBuffer | ArrayBufferView>
	readonly kind: string
	readonly vertex: ArrayBuffer | ArrayBufferView
}

export type StretchRenderBody = {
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
	readonly ins: BufferSlice
	readonly marks: Option.Option<BufferSlice>
	readonly order: BufferSlice
	origin: Vec3
	readonly poses: Option.Option<BufferSlice>
	readonly raw: GPUBuffer
	readonly regions: BlockRegions
	readonly runs: Uint32Array<ArrayBuffer>
	readonly v: Float32Array<ArrayBuffer>
}

export type ResidentTerrain = {
	readonly draws: readonly DrawCall[]
	readonly index: Option.Option<BufferSlice>
	readonly kind: string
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

// What the renderer holds and drew, counted as it goes.
export class StreamStats {
	bytes = 0
	calls = 0
	cast = 0
	depth = false
	readonly held = 0
	readonly scratch = 0
	sheetBytes = 0
	slotBytes = 0
	tiles = 0
	readonly transient = true
	triangles = 0
	upload = 0

	begin(options: {readonly depth: boolean}) {
		this.calls = 0
		this.triangles = 0
		this.tiles = 0
		this.depth = options.depth
	}

	drew(calls: number, triangles: number) {
		this.calls += calls
		this.triangles += triangles
	}

	hold(bytes: number) {
		this.bytes += bytes
	}

	reserve(slotBytes: number, sheetBytes: number) {
		this.slotBytes = slotBytes
		this.sheetBytes = sheetBytes
	}

	sent(bytes: number) {
		this.upload = bytes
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
		const at = this.ends[slot] ?? 0
		this.words[at] = value
		this.ends[slot] = Number.increment(at)
	}

	private swap(a: number, b: number) {
		const word = this.words[a] ?? 0
		this.words[a] = this.words[b] ?? 0
		this.words[b] = word
	}

	// Sorts a slot into what is paint, what lies across the rim of the ink, and what is ink.
	part(slot: BlockSlot, rays: Float32Array, side: (x: number, y: number, z: number, radius: number) => number) {
		const first = slot.begin - FIRST_WORD
		const at = {across: first, end: first + slot.count, next: first}
		while (at.next < at.end) {
			const ray = (this.words[at.next] ?? 0) * 4
			const lies = side(rays[ray] ?? 0, rays[Number.increment(ray)] ?? 0, rays[ray + 2] ?? 0, rays[ray + 3] ?? 0)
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

function asBytes(source: ArrayBuffer | ArrayBufferView) {
	if (source instanceof ArrayBuffer) return new Uint8Array(source)
	return new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
}

type SheetEntry = {age: number; readonly index: number; name: Option.Option<string>; ready: boolean}

export function isBlockLayer(layer: BlockLayer | TerrainLayer): layer is BlockLayer {
	return Predicate.hasProperty(layer, 'chunks')
}

export function bindCorners(pass: GPURenderPassEncoder, layer: ResidentSlot['layers'][number]) {
	pass.setVertexBuffer(0, layer.vertex.buffer, layer.vertex.offset, layer.vertex.size)
	Option.map(layer.index, index => {
		pass.setIndexBuffer(index.buffer, 'uint32', index.offset, index.size)
	})
}

export function createStreams(options: {
	readonly actorLayout: GPUBindGroupLayout
	readonly astc: boolean
	readonly device: GPUDevice
	readonly landLayout: GPUBindGroupLayout
	readonly own: (resource: GPUBuffer | GPUTexture) => void
	readonly shapes: readonly BlockShapeInfo[]
	readonly stats: StreamStats
}) {
	const sheetSize = options.astc ? 2048 : 256
	const sheetMips = options.astc ? 9 : 1
	const sheetFormat: GPUTextureFormat = options.astc ? 'astc-4x4-unorm' : 'rgba8unorm'

	function makeBuffer(size: number, usage: number) {
		const buf = options.device.createBuffer({size, usage: usage + GPUBufferUsage.COPY_DST})
		options.own(buf)
		return buf
	}

	const rock = options.device.createTexture({
		format: sheetFormat,
		label: 'land sheets',
		mipLevelCount: sheetMips,
		size: [sheetSize, sheetSize, SHEET_SLOTS],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	options.own(rock)

	const sheetEntries: readonly SheetEntry[] = Array.makeBy(SHEET_SLOTS, index => ({
		age: 0,
		index,
		name: Option.none(),
		ready: false
	}))

	const areas = MutableHashMap.empty<string, ResidentSlot>()
	const pending = MutableHashMap.empty<string, ResidentSlot>()
	const slots: readonly ResidentSlot[] = Array.makeBy(SLOT_COUNT, index => {
		const raw = makeBuffer(SLOT_BYTES, GPUBufferUsage.VERTEX + GPUBufferUsage.INDEX + GPUBufferUsage.STORAGE)
		const u = makeBuffer(128, GPUBufferUsage.UNIFORM)
		const land = options.device.createBindGroup({
			entries: [
				{binding: 5, resource: {buffer: u}},
				{binding: 6, resource: rock.createView()}
			],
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

	const ageCounter = MutableRef.make(0)
	const revisionCounter = MutableRef.make(0)

	function sheet(name: string) {
		return pipe(
			sheetEntries,
			Array.findFirst(entry => Option.contains(entry.name, name) && entry.ready),
			Option.match({onNone: Function.constant(-1), onSome: entry => entry.index})
		)
	}

	function writeUniforms(slotIndex: number) {
		const slot = slots[slotIndex]
		if (Predicate.isUndefined(slot)) return
		Option.map(slot.body, body => {
			const blow = Option.flatMap(body.light, Struct.get('blow'))
			const cover = Option.flatMap(body.light, Struct.get('cover'))
			const wet = Option.flatMap(body.light, Struct.get('wet'))
			const dry = pipe(
				body.light,
				Option.flatMap(Struct.get('dry')),
				Option.getOrElse(() => Tuple.make(1, 1, 1))
			)
			slot.values.set(new Float32Array(slot.values.length))
			slot.values.set(slot.origin, 0)
			slot.values[3] = body.sheets.length
			slot.values.set([body.wind[0], body.wind[1], Option.getOrElse(blow, Function.constant(0.42)), 26], 4)
			slot.values.set([body.seaLevel, dry[0], dry[1], dry[2]], 8)
			slot.values.set(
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
			forRange(0, SHEET_SLOTS, idx => {
				const name = body.sheets[idx]
				slot.values[16 + idx] = Predicate.isNotUndefined(name) ? sheet(name) : -1
			})
			options.device.queue.writeBuffer(slot.u, 0, slot.values)
		})
	}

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
								Option.map(alloc(Option.some(item.instances), 256), ins => {
									const poses = alloc(item.poses, 256)
									const marks = alloc(item.marks, 256)
									const regions = planBlockLayer(item, options.shapes)
									const indices = new Uint32Array(regions.capacity)
									const orderOffset = Math.ceil(bytes.current / 256) * 256
									const order: BufferSlice = {buffer: slot.raw, offset: orderOffset, size: indices.byteLength}
									bytes.current = orderOffset + order.size
									block.current = Option.some({
										bind: Option.none(),
										body: item,
										centres: new Float32Array(item.chunks),
										drawOrder: new DrawOrder(indices, regions.ends),
										ins,
										marks,
										order,
										origin: body.origin,
										poses,
										raw: slot.raw,
										regions,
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
								const defaultCount = Option.match(index, {
									onNone: () => vertex.size / (STRIDE[item.kind] ?? 32),
									onSome: idx => idx.size / 4
								})
								return Result.succeed<ResidentTerrain>({
									draws: Array.isReadonlyArrayNonEmpty(item.draws)
										? item.draws
										: [{c: Option.none(), count: defaultCount, far: false, first: 0, r: 0, ring: 0}],
									index,
									kind: item.kind,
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
					const budget = isFiniteNumber(limit) ? Math.floor(limit / 4) * 4 : Infinity
					const left = MutableRef.make(budget)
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
					options.stats.sent(isFiniteNumber(budget) ? budget - left.current : target.bytes)
					if (target.part < target.uploads.length) return false
					writeUniforms(target.i)
					Option.map(target.block, block => {
						const poses = Option.getOrElse(block.poses, () => block.ins)
						const marks = Option.getOrElse(block.marks, () => block.ins)
						target.block = Option.some({
							...block,
							bind: Option.some(
								options.device.createBindGroup({
									entries: [
										{binding: 0, resource: block.ins},
										{binding: 1, resource: poses},
										{binding: 2, resource: marks},
										{binding: 3, resource: block.order},
										{binding: 4, resource: block.ins},
										{binding: 5, resource: {buffer: target.u}}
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

	options.stats.reserve(SLOT_BYTES * slots.length, SHEET_SLOTS * (options.astc ? 5_592_384 : sheetSize * sheetSize * 4))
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
		revision: () => revisionCounter.current,
		sheet,
		sheetPiece: (name: string, mip: number, y: number, rows: number, bytes: Uint8Array) => {
			if (!options.astc) return true
			const existing = Array.findFirst(sheetEntries, entry => Option.contains(entry.name, name))
			return pipe(
				existing,
				Option.orElse(() => {
					const available = Array.filter(sheetEntries, item => {
						const usedName = Option.getOrUndefined(item.name)
						if (Predicate.isUndefined(usedName)) return true
						if (!item.ready) return false
						for (const slot of slots) {
							const body = Option.getOrUndefined(slot.body)
							if (Option.isSome(slot.key) && Predicate.isNotUndefined(body) && Array.contains(body.sheets, usedName)) {
								return false
							}
						}
						return true
					})
					return Array.isReadonlyArrayNonEmpty(available)
						? Option.some(Array.min(available, Order.mapInput(Order.Number, Struct.get('age'))))
						: Option.none<SheetEntry>()
				}),
				Option.exists(entry => {
					const target = sheetEntries[entry.index]
					if (Predicate.isUndefined(target)) return false
					if (Option.isNone(existing)) {
						target.name = Option.some(name)
						target.ready = false
					}
					const width = Math.floor(2048 / 2 ** mip)
					if (bytes.byteLength !== width * rows || y % 4 !== 0 || rows % 4 !== 0 || mip > 8 || y + rows > width) {
						return false
					}
					options.device.queue.writeTexture(
						{mipLevel: mip, origin: [0, y, target.index], texture: rock},
						bytes,
						{bytesPerRow: width * 4},
						[width, rows, 1]
					)
					MutableRef.increment(ageCounter)
					target.age = ageCounter.current
					target.ready = mip === 8 && y + rows === 8
					if (target.ready) {
						for (const area of MutableHashMap.values(areas)) {
							if (Option.exists(area.body, body => Array.contains(body.sheets, name))) writeUniforms(area.i)
						}
					}
					return target.ready
				})
			)
		}
	}
}
