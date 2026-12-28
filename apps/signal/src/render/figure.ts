// The bodies on the graphics chip: what all of a kind share, and one of them as he stands.
import {Array, MutableRef, Number, Option, Predicate, Record, Tuple, pipe} from 'effect'

import type {ActorPose} from './cast.ts'

import type {Look} from '#figure/looks.ts'
import {ART} from '#figure/packs.ts'
import type {Cut} from '#figure/sheet.ts'
import type {FigureMesh} from '#figure/unpack.ts'
import {atNum, forRange} from '#rules/math.ts'

// Rows of four numbers before the colours in a body's state.
export const TONES = 241
export const RIBBONS = 8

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
	0.148, 0.142, 0
])

export type FigureAsset = {readonly look: Look; readonly mesh: FigureMesh}

type Grid = {readonly at: number; readonly cut: Cut; readonly name: string}

export type FigureLayouts = {
	readonly depth: GPUBindGroupLayout
	readonly paint: GPUBindGroupLayout
	readonly sampler: GPUSampler
	readonly skin: GPUBindGroupLayout
}

// Everything made for bodies, so that it can be given back.
export class FigureStore {
	readonly bytes = MutableRef.make(0)
	readonly device: GPUDevice
	private readonly owned = Array.empty<GPUBuffer | GPUTexture>()

	constructor(device: GPUDevice) {
		this.device = device
	}

	buffer(src: Uint8Array | number, usage: number) {
		const size = Math.ceil((Predicate.isNumber(src) ? src : src.byteLength) / 4) * 4
		const buffer = this.device.createBuffer({size, usage: usage + GPUBufferUsage.COPY_DST})
		if (!Predicate.isNumber(src)) this.device.queue.writeBuffer(buffer, 0, src)
		this.own(buffer, size)
		return buffer
	}

	own(made: GPUBuffer | GPUTexture, bytes: number) {
		this.owned[this.owned.length] = made
		this.bytes.current += bytes
	}

	destroy() {
		for (const made of this.owned) made.destroy()
	}
}

export class FigureModel {
	readonly asset: FigureAsset
	readonly flat: GPUBuffer
	readonly index: GPUBuffer
	readonly strokes: GPUBuffer
	readonly tex: GPUTexture
	readonly verts: GPUBuffer

	constructor(store: FigureStore, asset: FigureAsset) {
		this.asset = asset
		this.flat = store.buffer(asset.mesh.flat, GPUBufferUsage.VERTEX)
		this.index = store.buffer(asset.mesh.index, GPUBufferUsage.INDEX)
		this.strokes = store.buffer(asset.mesh.strokes, GPUBufferUsage.VERTEX)
		this.verts = store.buffer(asset.mesh.verts, GPUBufferUsage.STORAGE)
		this.tex = store.device.createTexture({
			format: 'astc-4x4-unorm',
			mipLevelCount: ART.levels,
			size: [ART.w, ART.h],
			usage: GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.COPY_DST
		})
		store.own(this.tex, Number.sumAll(Array.map(asset.mesh.art, blocks => blocks.byteLength)))
		Array.forEach(asset.mesh.art, (blocks, mipLevel) => {
			const across = Math.ceil(Math.floor(ART.w / 2 ** mipLevel) / 4)
			const down = Math.ceil(Math.floor(ART.h / 2 ** mipLevel) / 4)
			store.device.queue.writeTexture(
				{mipLevel, texture: this.tex},
				blocks,
				{bytesPerRow: across * 16, rowsPerImage: down},
				[across * 4, down * 4]
			)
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
	readonly skin: GPUBindGroup
	readonly words = new Float32Array((TONES + 48) * 4)
	private readonly bandWords = new Float32Array(RIBBONS * 64)
	private readonly bands: GPUBuffer
	private readonly grids: readonly Grid[]
	private readonly queue: GPUQueue
	private readonly state: GPUBuffer

	constructor(store: FigureStore, layouts: FigureLayouts, model: FigureModel) {
		this.model = model
		this.queue = store.device.queue
		this.words.set(CAST_TONES, TONES * 4)
		// A kind with one cloth has the shaders' second one empty.
		this.words.set([67, 16, 7, 0], 65 * 4)
		// The hood is no grid and has places of its own.
		this.grids = pipe(
			Record.toEntries(model.asset.look.cuts),
			Array.filter(entry => entry[1].cols > 1),
			Array.mapAccum(67, (at, entry) =>
				Tuple.make(at + entry[1].cols * entry[1].rows, {at, cut: entry[1], name: entry[0]})
			),
			Tuple.get(1)
		)
		Array.forEach(this.grids, (grid, nth) => {
			this.words.set([grid.at, grid.cut.cols, grid.cut.rows, grid.cut.closed ? 1 : 0], (64 + nth) * 4)
		})
		this.state = store.buffer(this.words.byteLength, GPUBufferUsage.STORAGE)
		this.bands = store.buffer(this.bandWords.byteLength, GPUBufferUsage.STORAGE)
		this.out = store.buffer(model.asset.look.pack.points * 20, GPUBufferUsage.STORAGE + GPUBufferUsage.VERTEX)
		const pose = [
			{binding: 0, resource: {buffer: this.state}},
			{binding: 1, resource: {buffer: this.bands}}
		]
		this.depth = store.device.createBindGroup({entries: pose, layout: layouts.depth})
		this.paint = store.device.createBindGroup({
			entries: [...pose, {binding: 2, resource: model.tex.createView()}, {binding: 3, resource: layouts.sampler}],
			layout: layouts.paint
		})
		this.skin = store.device.createBindGroup({
			entries: [
				{binding: 0, resource: {buffer: model.verts}},
				{binding: 1, resource: {buffer: this.state}},
				{binding: 2, resource: {buffer: this.out}}
			],
			layout: layouts.skin
		})
	}

	get visible() {
		return this.on && !this.sinks
	}
	hide() {
		this.on = false
	}

	show(pose: ActorPose) {
		this.on = pose.ink < 0.985
		this.sinks = pose.ink >= 0.42
		this.words.set(pose.pieces, 0)
		this.drape(pose)
		this.hood(pose)
		this.band(pose)
		this.queue.writeBuffer(this.state, 0, this.words)
		this.queue.writeBuffer(this.bands, 0, this.bandWords)
	}

	private drape(pose: ActorPose) {
		for (const grid of this.grids) {
			const points = pose.cloth[grid.name]
			if (Predicate.isNotUndefined(points)) {
				forRange(0, points.length, j => {
					this.words[(grid.at + Math.floor(j / 3)) * 4 + (j % 3)] = atNum(points, j)
				})
			}
		}
	}

	// How far the hood is from where the head would have it.
	private hood(pose: ActorPose) {
		const rest = this.model.asset.look.cuts['hood']?.rest ?? []
		pipe(
			pose.cloth,
			Record.get('hood'),
			Option.map(hood => {
				forRange(0, hood.length, index => {
					const j = Math.floor(index / 3)
					const m = (12 + (index % 3)) * 4
					this.words[(60 + j) * 4 + (index % 3)] =
						atNum(hood, index) -
						atNum(this.words, m) * atNum(rest, j * 3) -
						atNum(this.words, Number.increment(m)) * atNum(rest, Number.increment(j * 3)) -
						atNum(this.words, m + 2) * atNum(rest, j * 3 + 2) -
						atNum(this.words, m + 3)
				})
			})
		)
	}

	private band(pose: ActorPose) {
		this.ribbons = pose.ribbons.length
		Array.forEach(pose.ribbons, (ribbon, nth) => {
			forRange(0, ribbon.points.length, j => {
				this.bandWords[(nth * 16 + Math.floor(j / 3)) * 4 + (j % 3)] = atNum(ribbon.points, j)
			})
			forRange(0, ribbon.width.length, knot => {
				this.bandWords[(nth * 16 + knot) * 4 + 3] = atNum(ribbon.width, knot)
			})
		})
	}
}
