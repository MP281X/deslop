// What grows on the tiles of one picture: the roots whose blades can be seen, and the crowns of the far trees.
import {Array, Number} from 'effect'

import {Held} from './meter.ts'
import type {Tile} from './pieces.ts'
import {CELLS, MEADOW} from './terrain.ts'

import {f32, forRange} from '#rules/math.ts'

// Of one crown.
const STRIDE = 12

// Each surviving root indexes its original immutable plot. No re-seeding,
// no repacking 64-byte vertices and no per-blade draw calls.
export class Grass {
	readonly buffer: GPUBuffer
	private readonly ids = new Uint32Array(20 * 20 * CELLS * CELLS)
	private readonly queue: GPUQueue
	n = 0
	constructor(device: GPUDevice) {
		this.queue = device.queue
		this.buffer = device.createBuffer({
			label: Held.Terrain,
			size: this.ids.byteLength,
			usage: GPUBufferUsage.VERTEX + GPUBufferUsage.COPY_DST
		})
	}
	grow(tiles: readonly Tile[], view: Float32Array, eye: {readonly x: number; readonly z: number}) {
		this.n = 0
		for (const tile of tiles) {
			tile.first = this.n
			if (tile.distance < MEADOW) this.clip(tile.mesh.roots, view, eye)
			tile.count = this.n - tile.first
		}
		if (this.n > 0) this.queue.writeBuffer(this.buffer, 0, this.ids, 0, this.n)
	}
	private clip(roots: Float32Array, view: Float32Array, eye: {readonly x: number; readonly z: number}) {
		const xx = f32(view, 0)
		const xy = f32(view, 4)
		const xz = f32(view, 8)
		const xt = f32(view, 12)
		const yx = f32(view, 1)
		const yy = f32(view, 5)
		const yz = f32(view, 9)
		const yt = f32(view, 13)
		const wx = f32(view, 3)
		const wy = f32(view, 7)
		const wz = f32(view, 11)
		const wt = f32(view, 15)
		// Retain a float32 cancellation margin; the shader still makes the
		// final decision, including at the band boundary kilometres from home.
		const pad = 0.01 + (Math.abs(eye.x) + Math.abs(eye.z)) * 0.000003 * (1 + Math.abs(xx) + Math.abs(xz) + Math.abs(yy))
		const side = 4 * (1 + Math.abs(xx) + Math.abs(xz)) + pad
		forRange(0, roots.length / 5, index => {
			const j = index * 5
			const x = f32(roots, j)
			const y = f32(roots, Number.increment(j))
			const z = f32(roots, j + 2)
			const reach = f32(roots, j + 4) + pad
			if ((x - eye.x) ** 2 + (z - eye.z) ** 2 > reach * reach) return
			const w = wx * x + wy * y + wz * z + wt
			if (
				w < -4 - pad ||
				Math.abs(xx * x + xy * y + xz * z + xt) > w + side ||
				Math.abs(yx * x + yy * y + yz * z + yt) > w + 12 + pad
			) {
				return
			}

			this.ids[this.n] = f32(roots, j + 3)
			this.n += 1
		})
	}
}

export class Crowns {
	private readonly device: GPUDevice
	private tiles: readonly Tile[] = []
	private data = new Float32Array(64 * STRIDE)
	buffer: GPUBuffer
	total = 0
	constructor(device: GPUDevice) {
		this.device = device
		this.buffer = this.room()
	}
	private room() {
		return this.device.createBuffer({
			label: Held.Prop,
			size: this.data.byteLength,
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
		})
	}
	stand(tiles: readonly Tile[]) {
		if (tiles.length === this.tiles.length && Array.every(tiles, (tile, i) => this.tiles[i] === tile)) return
		this.tiles = Array.copy(tiles)
		const words = Number.sumAll(Array.map(tiles, tile => tile.mesh.crowns.length))
		if (words > this.data.length) {
			this.data = new Float32Array(2 ** Math.ceil(Math.log2(words)))
			this.buffer.destroy()
			this.buffer = this.room()
		}
		this.total = 0
		for (const tile of tiles) {
			this.data.set(tile.mesh.crowns, this.total * STRIDE)
			this.total += tile.mesh.crowns.length / STRIDE
		}
		if (words > 0) this.device.queue.writeBuffer(this.buffer, 0, this.data, 0, words)
	}
}
