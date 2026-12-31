// The bodies on the graphics chip: what all of a kind share, and one of them as he stands.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {SkinRows} from './crowd.ts'
import {Held} from './meter.ts'

import {HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Pose} from '#figure/pose.ts'
import type {FigureMesh} from '#figure/unpack.ts'
import {f32} from '#rules/math.ts'

export type FigureAsset = {readonly look: Look; readonly mesh: FigureMesh}

// Everything made for bodies, so that it can be given back.
export class FigureStore {
	readonly device: GPUDevice
	private readonly owned = Array.empty<GPUBuffer | GPUTexture>()

	constructor(device: GPUDevice) {
		this.device = device
	}

	buffer(src: Uint8Array | number, usage: number) {
		const size = Math.ceil((Predicate.isNumber(src) ? src : src.byteLength) / 4) * 4
		const buffer = this.device.createBuffer({label: Held.Figure, size, usage: usage + GPUBufferUsage.COPY_DST})
		if (!Predicate.isNumber(src)) {
			// A list of triangles may end on a half word. WebGPU uploads whole words.
			const words = src.byteLength === size ? src : new Uint8Array(size)
			if (words !== src) words.set(src)
			this.device.queue.writeBuffer(buffer, 0, words)
		}
		this.own(buffer)
		return buffer
	}

	own(made: GPUBuffer | GPUTexture) {
		this.owned[this.owned.length] = made
	}

	destroy() {
		for (const made of this.owned) made.destroy()
	}
}

export type SkinMesh = Omit<FigureMesh, 'art'>
// The slimmer body of a kind, with its triangles from near, from farther off and in a group.
export type Slim = {
	readonly dim: Uint8Array
	readonly far: Uint8Array
	readonly full: Uint8Array
	readonly mesh: SkinMesh
}
export type CutIndex = {readonly corners: number; readonly index: GPUBuffer}
export type CastView = {
	readonly eye: readonly [number, number, number]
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
	far: CutIndex
	private readonly lengths: Float32Array
	constructor(store: FigureStore, mesh: SkinMesh, corners: number) {
		this.points = mesh.verts.byteLength / 24
		this.flat = store.buffer(mesh.flat, GPUBufferUsage.VERTEX)
		this.verts = store.buffer(mesh.verts, GPUBufferUsage.STORAGE)
		this.cut = {corners, index: store.buffer(mesh.index, GPUBufferUsage.INDEX)}
		this.dim = this.cut
		this.far = this.cut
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
			label: Held.Sheet,
			mipLevelCount: asset.look.pack.art.levels,
			size: [asset.look.pack.art.w, asset.look.pack.art.h],
			usage: GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.COPY_DST
		})
		store.own(this.tex)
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
	dress(store: FigureStore, slim: Slim) {
		const geometry = new Geometry(store, slim.mesh, slim.mesh.index.byteLength / 2)
		geometry.mirror(store, slim.dim)
		if (this.look === HERO_LOOK) {
			geometry.far = {corners: slim.far.byteLength / 2, index: store.buffer(slim.far, GPUBufferUsage.INDEX)}
		}
		this.full.mirror(store, slim.full)
		this.slim = Option.some(geometry)
	}
}

export class FigureSlot {
	readonly model: FigureModel
	on = false
	private sinks = false
	readonly local: boolean
	readonly nth: number
	grouped = false
	instances = 1
	distance = 0
	private low = false
	private seen = true
	private away = false
	count = 0
	pose: Pose

	constructor(model: FigureModel, identity: number, pose: Pose) {
		this.nth = identity
		this.local = identity === 0
		this.model = model
		this.pose = pose
	}
	row = 0
	private rows = Option.none<SkinRows>()
	get batch() {
		return Option.getOrUndefined(this.rows)
	}
	assign(batch: Option.Option<SkinRows>, row: number) {
		this.rows = batch
		this.row = row
	}
	get offset() {
		return this.row * this.geometry.points * 20
	}
	get geometry() {
		return this.low ? Option.getOrElse(this.model.slim, () => this.model.full) : this.model.full
	}
	get inRange() {
		return this.on && !this.away
	}
	get inView() {
		return this.on && this.seen
	}
	// Skin only one mesh. Its points also carry the shadow, reflection and any flashes this frame.
	focus(view: CastView) {
		const dx = f32(this.pose.words, 3) - view.eye[0]
		const dy = f32(this.pose.words, 7) - view.eye[1]
		const dz = f32(this.pose.words, 11) - view.eye[2]
		const d = Math.hypot(dx, dy, dz)
		this.distance = d
		this.low =
			!this.local && Option.isSome(this.model.slim) && (this.fading || d / (0.835 * view.zoom) > (this.low ? 5 : 5.6))
		this.seen = view.sees(dx, dy, dz, 3)
		this.away = !this.seen && !view.sees(dx, dy, dz, 12)
		const least = d > 6.2 ? ((0.0059 * 2) / view.zoom) * Number.decrement(d) : 0
		this.count = this.seen ? this.geometry.count(least) : 0
		this.rows = Option.none()
		this.grouped = false
		this.instances = 1
	}

	group(rank: number) {
		this.grouped = true
		this.low = true
		this.count = this.inView && rank < 8 ? this.geometry.count(0.1) : 0
	}
	get visible() {
		return this.inRange && !this.sinks
	}
	// Never drawn together with another: a fading body, a hidden row, one with a window, and who plays here.
	get alone() {
		return !this.visible || this.local || this.fading || this.model.look.pack.pane > 0
	}
	hide() {
		this.on = false
		this.rows = Option.none()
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
		this.pose.fade(amount)
	}

	show(pose: Pose) {
		this.pose = pose
		this.fading = false
		pose.fade(0)
		this.on = pose.ink < 0.985
		this.sinks = pose.ink >= 0.42
		pose.dye()
	}
}
