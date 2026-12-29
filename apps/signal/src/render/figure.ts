// The bodies on the graphics chip: what all of a kind share, and one of them as he stands.
import {Array, MutableRef, Number, Option, Predicate, Record, Schema, Tuple, pipe} from 'effect'

import type {ActorPose} from './cast.ts'
import type {Mask} from './mask.ts'

import {dyesOf} from '#figure/dyes.ts'
import {HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Cut} from '#figure/sheet.ts'
import type {FigureMesh} from '#figure/unpack.ts'
import {f32} from '#rules/math.ts'

// Rows of four numbers before the colours in a body's state.
export const TONES = 241
export const RIBBONS = 8
// What bodies are made of, three colours each.
export const STUFFS = 33

// Exact sun, sky and shade tone table from lab/cast/paint.wgsl.js.
const CAST_TONES = new Float32Array([
	0.76, 0.67, 0.535, 0, 0.565, 0.48, 0.395, 0, 0.3, 0.24, 0.24, 0, 1, 0.965, 0.87, 0, 0.905, 0.85, 0.745, 0, 0.66, 0.59,
	0.545, 0, 0.85, 0.318, 0.165, 0, 0.665, 0.205, 0.122, 0, 0.37, 0.098, 0.095, 0, 0.42, 0.145, 0.115, 0, 0.3, 0.095,
	0.09, 0, 0.17, 0.056, 0.072, 0, 0.53, 0.375, 0.265, 0, 0.385, 0.26, 0.195, 0, 0.185, 0.12, 0.115, 0, 0.52, 0.16, 0.1,
	0, 0.355, 0.105, 0.08, 0, 0.16, 0.06, 0.065, 0, 0.86, 0.785, 0.66, 0, 0.65, 0.575, 0.495, 0, 0.355, 0.295, 0.295, 0,
	0.605, 0.525, 0.42, 0, 0.44, 0.37, 0.3, 0, 0.225, 0.18, 0.175, 0, 0.56, 0.45, 0.34, 0, 0.405, 0.315, 0.245, 0, 0.19,
	0.145, 0.14, 0, 0.66, 0.2, 0.125, 0, 0.48, 0.13, 0.095, 0, 0.23, 0.068, 0.075, 0, 0.075, 0.05, 0.07, 0, 0.06, 0.04,
	0.06, 0, 0.04, 0.028, 0.048, 0, 0.7, 0.535, 0.39, 0, 0.505, 0.375, 0.285, 0, 0.238, 0.172, 0.16, 0, 0.2, 0.15, 0.14,
	0, 0.14, 0.105, 0.108, 0, 0.07, 0.052, 0.066, 0, 0.44, 0.345, 0.28, 0, 0.32, 0.245, 0.21, 0, 0.165, 0.122, 0.128, 0,
	0.56, 0.33, 0.23, 0, 0.37, 0.225, 0.18, 0, 0.15, 0.1, 0.11, 0, 0.59, 0.44, 0.325, 0, 0.42, 0.308, 0.24, 0, 0.202,
	0.148, 0.142, 0, 0.47, 0.445, 0.44, 0, 0.33, 0.312, 0.335, 0, 0.15, 0.138, 0.185, 0, 0.56, 0.5, 0.42, 0, 0.4, 0.35,
	0.315, 0, 0.185, 0.155, 0.18, 0, 0.19, 0.165, 0.18, 0, 0.13, 0.112, 0.14, 0, 0.066, 0.056, 0.088, 0, 0.3, 0.76, 0.96,
	0, 0.3, 0.76, 0.96, 0, 0.3, 0.76, 0.96, 0, 0.64, 0.64, 0.64, 0, 0.45, 0.45, 0.49, 0, 0.2, 0.195, 0.26, 0, 0.84, 0.265,
	0.13, 0, 0.62, 0.165, 0.095, 0, 0.3, 0.075, 0.085, 0, 0.06, 0.048, 0.08, 0, 0.06, 0.048, 0.08, 0, 0.06, 0.048, 0.08,
	0, 0.985, 0.95, 0.865, 0, 0.86, 0.81, 0.74, 0, 0.56, 0.5, 0.505, 0, 0.87, 0.79, 0.65, 0, 0.68, 0.59, 0.49, 0, 0.35,
	0.285, 0.285, 0, 0.4, 0.32, 0.29, 0, 0.29, 0.225, 0.215, 0, 0.15, 0.11, 0.13, 0, 0.1, 0.11, 0.26, 0, 0.1, 0.11, 0.26,
	0, 0.1, 0.11, 0.26, 0, 0.965, 0.885, 0.735, 0, 0.8, 0.69, 0.56, 0, 0.46, 0.375, 0.385, 0, 1, 0.7, 0.28, 0, 1, 0.45,
	0.12, 0, 0.8, 0.2, 0.06, 0, 0.6, 0.335, 0.215, 0, 0.4, 0.2, 0.15, 0, 0.18, 0.09, 0.11, 0, 0.87, 0.285, 0.14, 0, 0.61,
	0.165, 0.1, 0, 0.29, 0.075, 0.09, 0, 0.225, 0.195, 0.26, 0, 0.14, 0.117, 0.172, 0, 0.07, 0.056, 0.092, 0, 0.655, 0.63,
	0.59, 0, 0.465, 0.44, 0.45, 0, 0.25, 0.225, 0.265, 0
])

export type FigureAsset = {readonly look: Look; readonly mesh: FigureMesh}

type Grid = {readonly at: number; readonly cut: Cut; readonly name: string}

export type FigureLayouts = {
	readonly depth: GPUBindGroupLayout
	readonly paint: GPUBindGroupLayout
	readonly sampler: GPUSampler
	readonly skin: GPUBindGroupLayout
}

const ResourceKind = Schema.Literals(['buffer', 'texture'])

// Everything made for bodies, so that it can be given back.
export class FigureStore {
	readonly bufferBytes = MutableRef.make(0)
	readonly bytes = MutableRef.make(0)
	readonly textureBytes = MutableRef.make(0)
	readonly device: GPUDevice
	private readonly owned = Array.empty<GPUBuffer | GPUTexture>()

	constructor(device: GPUDevice) {
		this.device = device
	}

	buffer(src: Uint8Array | number, usage: number) {
		const size = Math.ceil((Predicate.isNumber(src) ? src : src.byteLength) / 4) * 4
		const buffer = this.device.createBuffer({size, usage: usage + GPUBufferUsage.COPY_DST})
		if (!Predicate.isNumber(src)) {
			// A list of triangles may end on a half word. WebGPU uploads whole words.
			const words = src.byteLength === size ? src : new Uint8Array(size)
			if (words !== src) words.set(src)
			this.device.queue.writeBuffer(buffer, 0, words)
		}
		this.own(buffer, size, 'buffer')
		return buffer
	}

	own(made: GPUBuffer | GPUTexture, bytes: number, kind: typeof ResourceKind.Type = 'texture') {
		this.owned[this.owned.length] = made
		this.bytes.current += bytes
		if (kind === 'buffer') this.bufferBytes.current += bytes
		else this.textureBytes.current += bytes
	}

	destroy() {
		for (const made of this.owned) made.destroy()
	}
}

export type SkinMesh = Omit<FigureMesh, 'art'>
export type CutIndex = {readonly corners: number; readonly index: GPUBuffer}
export type CastView = {
	readonly eye: readonly [number, number, number]
	readonly mask: Mask
	readonly sees: (x: number, y: number, z: number, r: number) => boolean
	readonly zoom: number
}

export class Geometry {
	readonly flat: GPUBuffer
	readonly verts: GPUBuffer
	readonly strokes: GPUBuffer
	readonly points: number
	readonly cut: CutIndex
	dim: CutIndex
	private readonly lengths: Float32Array
	constructor(store: FigureStore, mesh: SkinMesh, corners: number) {
		this.points = mesh.verts.byteLength / 24
		this.flat = store.buffer(mesh.flat, GPUBufferUsage.VERTEX)
		this.verts = store.buffer(mesh.verts, GPUBufferUsage.STORAGE)
		this.cut = {corners, index: store.buffer(mesh.index, GPUBufferUsage.INDEX)}
		this.dim = this.cut
		// Sort the creases just once. Shorter than a pixel, they need neither a stroke nor a vertex.
		const bytes: Uint8Array<ArrayBuffer> = mesh.strokes
		const rows = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
		const sorted = pipe(
			Array.range(0, Number.decrement(rows.length / 15)),
			Array.map(i => {
				const start = i * 15
				return {
					length: Math.hypot(
						f32(rows, start + 3) - f32(rows, start),
						f32(rows, start + 4) - f32(rows, Number.increment(start)),
						f32(rows, start + 5) - f32(rows, start + 2)
					),
					start
				}
			}),
			Array.sortWith(row => -row.length, Number.Order)
		)
		const lines = new Float32Array(rows.length)
		Array.forEach(sorted, (row, i) => lines.set(rows.subarray(row.start, row.start + 15), i * 15))
		this.strokes = store.buffer(new Uint8Array(lines.buffer), GPUBufferUsage.VERTEX)
		this.lengths = Float32Array.from(sorted, row => row.length)
	}
	mirror(store: FigureStore, bytes: Uint8Array) {
		this.dim = {corners: bytes.byteLength / 2, index: store.buffer(bytes, GPUBufferUsage.INDEX)}
	}
	count(least: number) {
		const cursor = {high: this.lengths.length, low: 0}
		while (cursor.low < cursor.high) {
			const mid = Math.floor((cursor.low + cursor.high) / 2)
			if (f32(this.lengths, mid) > least) cursor.low = Number.increment(mid)
			else cursor.high = mid
		}
		return cursor.low
	}
}

export class FigureModel {
	readonly look: Look
	readonly full: Geometry
	slim: Option.Option<Geometry> = Option.none()
	readonly tex: GPUTexture

	constructor(store: FigureStore, asset: FigureAsset) {
		this.look = asset.look
		this.full = new Geometry(store, asset.mesh, asset.look.pack.corners)
		const compressed = store.device.features.has('texture-compression-astc')
		const tile = compressed ? 4 : 1
		this.tex = store.device.createTexture({
			format: compressed ? 'astc-4x4-unorm' : 'rgba8unorm',
			mipLevelCount: asset.look.pack.art.levels,
			size: [asset.look.pack.art.w, asset.look.pack.art.h],
			usage: GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.COPY_DST
		})
		store.own(this.tex, Number.sumAll(Array.map(asset.mesh.art, blocks => blocks.byteLength)))
		Array.forEach(asset.mesh.art, (blocks, mipLevel) => {
			const across = Math.ceil(Math.floor(asset.look.pack.art.w / 2 ** mipLevel) / tile)
			const down = Math.ceil(Math.floor(asset.look.pack.art.h / 2 ** mipLevel) / tile)
			store.device.queue.writeTexture(
				{mipLevel, texture: this.tex},
				blocks,
				{bytesPerRow: across * (compressed ? 16 : 4), rowsPerImage: down},
				[across * tile, down * tile]
			)
		})
	}
	dress(store: FigureStore, mesh: SkinMesh, full: Uint8Array, dim: Uint8Array) {
		const slim = new Geometry(store, mesh, mesh.index.byteLength / 2)
		slim.mirror(store, dim)
		this.full.mirror(store, full)
		this.slim = Option.some(slim)
		return slim
	}
}

export function bindPose(
	device: GPUDevice,
	layouts: FigureLayouts,
	state: GPUBuffer,
	bands: GPUBuffer,
	out: GPUBuffer,
	texture: GPUTexture
) {
	const pose = [
		{binding: 0, resource: {buffer: state}},
		{binding: 1, resource: {buffer: bands}}
	]
	return {
		depth: device.createBindGroup({entries: pose, layout: layouts.depth}),
		paint: device.createBindGroup({
			entries: [...pose, {binding: 2, resource: texture.createView()}, {binding: 3, resource: layouts.sampler}],
			layout: layouts.paint
		}),
		skin: (geometry: Geometry) =>
			device.createBindGroup({
				entries: [
					{binding: 0, resource: {buffer: geometry.verts}},
					{binding: 1, resource: {buffer: state}},
					{binding: 2, resource: {buffer: out}}
				],
				layout: layouts.skin
			})
	}
}

export class FigureSlot {
	readonly depth: GPUBindGroup
	readonly model: FigureModel
	on = false
	private sinks = false
	readonly out: GPUBuffer
	readonly paint: GPUBindGroup
	ribbons = 0
	private readonly fullSkin: GPUBindGroup
	private slimSkin: Option.Option<GPUBindGroup> = Option.none()
	private readonly bindSkin: (geometry: Geometry) => GPUBindGroup
	readonly local: boolean
	readonly nth: number
	grouped = false
	distance = 0
	private low = false
	private seen = true
	private away = false
	short = false
	count = 0
	readonly words = new Float32Array((TONES + STUFFS * 3) * 4)
	readonly bandWords = new Float32Array(RIBBONS * 64)
	private readonly bands: GPUBuffer
	private readonly grids: readonly Grid[]
	private readonly hoodRest: Option.Option<readonly number[]>
	private readonly queue: GPUQueue
	private readonly state: GPUBuffer

	constructor(store: FigureStore, layouts: FigureLayouts, model: FigureModel, identity: number) {
		this.nth = identity
		this.local = identity === 0
		this.model = model
		this.queue = store.device.queue
		this.words.set(CAST_TONES, TONES * 4)
		// A kind with one cloth has the shaders' second one empty.
		this.words.set([67, 16, 7, 0], 65 * 4)
		// The hood is no grid and has places of its own.
		this.grids = pipe(
			Record.toEntries(model.look.cuts),
			Array.filter(entry => entry[1].cols > 1),
			Array.mapAccum(67, (at, entry) =>
				Tuple.make(at + entry[1].cols * entry[1].rows, {at, cut: entry[1], name: entry[0]})
			),
			Tuple.get(1)
		)
		this.hoodRest = Option.fromUndefinedOr(model.look.cuts['hood']?.rest)
		Array.forEach(this.grids, (grid, nth) => {
			this.words.set([grid.at, grid.cut.cols, grid.cut.rows, grid.cut.closed ? 1 : 0], (64 + nth) * 4)
		})
		this.state = store.buffer(this.words.byteLength, GPUBufferUsage.STORAGE)
		this.bands = store.buffer(this.bandWords.byteLength, GPUBufferUsage.STORAGE)
		this.out = store.buffer(model.look.pack.points * 20, GPUBufferUsage.STORAGE + GPUBufferUsage.VERTEX)
		const groups = bindPose(store.device, layouts, this.state, this.bands, this.out, model.tex)
		this.depth = groups.depth
		this.paint = groups.paint
		this.bindSkin = groups.skin
		this.fullSkin = this.bindSkin(model.full)
	}
	get geometry() {
		return this.low ? Option.getOrElse(this.model.slim, () => this.model.full) : this.model.full
	}
	get skin() {
		if (!this.low) return this.fullSkin
		return Option.getOrElse(this.slimSkin, () => {
			const group = this.bindSkin(this.geometry)
			this.slimSkin = Option.some(group)
			return group
		})
	}
	get inRange() {
		return this.on && !this.away
	}
	get inView() {
		return this.on && this.seen
	}
	// Skin only one mesh. Its points also carry the shadow, reflection and any flashes this frame.
	focus(view: CastView) {
		const dx = f32(this.words, 3) - view.eye[0]
		const dy = f32(this.words, 7) - view.eye[1]
		const dz = f32(this.words, 11) - view.eye[2]
		const d = Math.hypot(dx, dy, dz)
		this.distance = d
		this.low =
			!this.local && Option.isSome(this.model.slim) && (this.fading || d / (0.835 * view.zoom) > (this.low ? 5 : 5.6))
		this.seen = view.sees(dx, dy, dz, 3) && (this.local || !view.mask.behind(dx, dy, dz, 3))
		this.away = !this.seen && !view.sees(dx, dy, dz, 12)
		this.short = d > 4.4
		const least = d > 6.2 ? ((0.0059 * 2) / view.zoom) * Number.decrement(d) : 0
		this.count = this.seen ? this.geometry.count(least) : 0
		this.grouped = false
	}

	group(rank: number) {
		this.grouped = true
		this.low = true
		this.short = true
		this.count = this.inView && rank < 8 ? this.geometry.count(0.1) : 0
	}
	get visible() {
		return this.inRange && !this.sinks
	}
	hide() {
		this.on = false
	}

	// A friend steps aside whole; an enemy keeps his pen lines and his shadow.
	get drawn() {
		return !this.fading || this.model.look !== HERO_LOOK
	}

	fading = false
	fade(amount: number) {
		// Do not leave an opaque outline or ribbon across the lens when
		// the figure itself has faded. The warning still draws in the HUD.
		this.fading = this.model.look === HERO_LOOK || amount > 0.5
		const slot = TONES * 4 + 7
		this.words[slot] = amount
		this.queue.writeBuffer(this.state, slot * 4, this.words, slot, 1)
	}

	show(pose: ActorPose) {
		this.fading = false
		this.words[TONES * 4 + 7] = 0
		this.on = pose.ink < 0.985
		this.sinks = pose.ink >= 0.42
		this.words.set(pose.pieces, 0)
		this.words[TONES * 4 + 19] = pose.light
		this.dye(pose.colour)
		this.drape(pose)
		this.hood(pose)
		this.band(pose)
		// He has no hood, whose places these are.
		const drawn = Option.getOrUndefined(pose.line)
		if (Predicate.isNotUndefined(drawn)) {
			this.words[240] = drawn[0]
			this.words[241] = drawn[1]
			this.words[242] = drawn[2]
			this.words[243] = drawn[3]
		}
		const tear = Option.getOrUndefined(pose.tear)
		if (Predicate.isNotUndefined(tear)) {
			this.words[264] = tear[0]
			this.words[265] = tear[1]
			this.words[266] = tear[2]
		}
		this.queue.writeBuffer(this.state, 0, this.words)
		this.queue.writeBuffer(this.bands, 0, this.bandWords)
	}

	// The fourth channels travel with this pose when the crowd changes order. Without a colour it is the painter's own cloth.
	private dye(colour: number) {
		const dyes = Option.getOrUndefined(dyesOf(colour))
		this.words[TONES * 4 + 3] = dyes?.main ?? 0
		this.words[TONES * 4 + 11] = dyes?.trim ?? 0
	}

	private drape(pose: ActorPose) {
		for (const grid of this.grids) {
			const points = pose.cloth[grid.name]
			if (Predicate.isNotUndefined(points)) {
				const loop = {j: 0, out: grid.at * 4}
				while (loop.j < points.length) {
					this.words[loop.out] = f32(points, loop.j)
					this.words[Number.increment(loop.out)] = f32(points, Number.increment(loop.j))
					this.words[loop.out + 2] = f32(points, loop.j + 2)
					loop.j += 3
					loop.out += 4
				}
			}
		}
	}

	// How far the hood is from where the head would have it.
	private hood(pose: ActorPose) {
		const rest = Option.getOrUndefined(this.hoodRest)
		const hood = pose.cloth['hood']
		if (Predicate.isUndefined(rest) || Predicate.isUndefined(hood)) return
		const m0 = f32(this.words, 48)
		const m1 = f32(this.words, 49)
		const m2 = f32(this.words, 50)
		const m3 = f32(this.words, 51)
		const m4 = f32(this.words, 52)
		const m5 = f32(this.words, 53)
		const m6 = f32(this.words, 54)
		const m7 = f32(this.words, 55)
		const m8 = f32(this.words, 56)
		const m9 = f32(this.words, 57)
		const m10 = f32(this.words, 58)
		const m11 = f32(this.words, 59)
		const loop = {j: 0, out: 240}
		while (loop.j < hood.length) {
			const j1 = Number.increment(loop.j)
			const j2 = loop.j + 2
			const rx = rest[loop.j] ?? 0
			const ry = rest[j1] ?? 0
			const rz = rest[j2] ?? 0
			this.words[loop.out] = f32(hood, loop.j) - m0 * rx - m1 * ry - m2 * rz - m3
			this.words[Number.increment(loop.out)] = f32(hood, j1) - m4 * rx - m5 * ry - m6 * rz - m7
			this.words[loop.out + 2] = f32(hood, j2) - m8 * rx - m9 * ry - m10 * rz - m11
			loop.j += 3
			loop.out += 4
		}
	}

	private band(pose: ActorPose) {
		this.ribbons = pose.ribbons.length
		const outer = {nth: 0}
		while (outer.nth < pose.ribbons.length) {
			const ribbon = pose.ribbons[outer.nth]
			if (Predicate.isNotUndefined(ribbon)) {
				const inner = {j: 0, knot: 0, out: outer.nth * 64}
				while (inner.knot < ribbon.width.length) {
					this.bandWords[inner.out] = f32(ribbon.points, inner.j)
					this.bandWords[Number.increment(inner.out)] = f32(ribbon.points, Number.increment(inner.j))
					this.bandWords[inner.out + 2] = f32(ribbon.points, inner.j + 2)
					this.bandWords[inner.out + 3] = f32(ribbon.width, inner.knot)
					inner.j += 3
					inner.knot += 1
					inner.out += 4
				}
			}
			outer.nth += 1
		}
	}
}
