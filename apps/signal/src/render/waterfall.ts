// Automatic cliff-face waterfall sheet detection from loaded terrain geometry (zero hardcoded coordinates).
import {
	Array,
	Function,
	HashMap,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Result,
	Tuple,
	pipe
} from 'effect'

import {asBytes, isBlockLayer} from './streams.ts'
import type {StretchRenderBody, TerrainLayer} from './streams.ts'

import {clamp} from '#rules/math.ts'

const MAX_TOTAL = 32
const FLOATS_PER_FALL = 8
const WATER_CELL = 16
const CLIFF_CELL = 44
const NEIGHBOURS = Array.flatMap([-2, -1, 0, 1, 2], dz => Array.map([-2, -1, 0, 1, 2], dx => Tuple.make(dx, dz)))

export type WaterfallSheet = {
	readonly drop: number
	readonly nx: number
	readonly nz: number
	readonly seed: number
	readonly width: number
	readonly x: number
	readonly y: number
	readonly z: number
}

function cellKey(cx: number, cz: number) {
	return `${cx},${cz}`
}

// Scans terrain cliff faces overlooking open water in a stretch and extracts subtle animated waterfall sheets.
export function detectWaterfalls(body: StretchRenderBody): readonly WaterfallSheet[] {
	const terrainLayers = Array.filter(body.layers, (layer): layer is TerrainLayer => !isBlockLayer(layer))
	const [ox, oy, oz] = body.origin
	const waterCells = pipe(
		terrainLayers,
		Array.filter(item => item.kind === 'water'),
		Array.flatMap(layer => {
			const bytes = asBytes(layer.vertex)
			const floats = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4))
			return Array.makeBy(Math.ceil(Math.floor(floats.length / 8) / 2), step => {
				const i = step * 2
				const wx = (floats[i * 8] ?? 0) + ox
				const wz = (floats[i * 8 + 2] ?? 0) + oz
				return Tuple.make(cellKey(Math.floor(wx / WATER_CELL), Math.floor(wz / WATER_CELL)), Tuple.make(wx, wz))
			})
		}),
		HashMap.fromIterable
	)
	if (HashMap.isEmpty(waterCells)) return []

	return pipe(
		terrainLayers,
		Array.filter(item => item.kind === 'land'),
		Array.flatMap(layer => {
			const bytes = asBytes(layer.vertex)
			const floats = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4))
			const ids = new Uint32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4))
			const signed = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
			return pipe(
				Math.ceil(Math.floor(floats.length / 8) / 2),
				Array.makeBy(step => step * 2),
				Array.filterMap(i => {
					// Skip tree-crown wash (4096) and dark crown backing (2048) geometry packed into land layers.
					if (Math.floor((ids[i * 8 + 7] ?? 0) / 2048) % 4 !== 0) return Result.failVoid
					const ny = (signed[i * 32 + 13] ?? 127) / 127
					if (Math.abs(ny) > 0.36) return Result.failVoid
					const nxRaw = (signed[i * 32 + 12] ?? 0) / 127
					const nzRaw = (signed[i * 32 + 14] ?? 0) / 127
					const hLen = Math.hypot(nxRaw, nzRaw)
					if (hLen < 0.7) return Result.failVoid
					const wy = (floats[Number.increment(i * 8)] ?? 0) + oy
					const drop = wy - body.seaLevel
					if (!Number.between(drop, {maximum: 24, minimum: 3.6})) return Result.failVoid
					const wx = (floats[i * 8] ?? 0) + ox
					const wz = (floats[i * 8 + 2] ?? 0) + oz
					const nx = nxRaw / hLen
					const nz = nzRaw / hLen
					const cx = Math.floor(wx / WATER_CELL)
					const cz = Math.floor(wz / WATER_CELL)
					if (
						!Array.some(NEIGHBOURS, offset => {
							const hit = Option.getOrUndefined(HashMap.get(waterCells, cellKey(cx + offset[0], cz + offset[1])))
							if (Predicate.isUndefined(hit)) return false
							const vx = hit[0] - wx
							const vz = hit[1] - wz
							const dist = Math.hypot(vx, vz)
							return Number.between(dist, {maximum: 30, minimum: 0.5}) && (vx * nx + vz * nz) / dist > 0.22
						})
					) {
						return Result.failVoid
					}
					const rawSeed = Math.sin(wx * 12.9898 + wz * 78.233) * 43_758.5453
					const seed = rawSeed - Math.floor(rawSeed)
					return Result.succeed(
						Tuple.make(cellKey(Math.floor(wx / CLIFF_CELL), Math.floor(wz / CLIFF_CELL)), {
							drop: clamp(drop + 0.55, 3.6, 24),
							nx,
							nz,
							seed,
							width: 1.5 + seed * 1.9,
							x: wx + nx * 0.22,
							y: wy,
							z: wz + nz * 0.22
						} satisfies WaterfallSheet)
					)
				})
			)
		}),
		Array.reduce(HashMap.empty<string, WaterfallSheet>(), (acc, entry) =>
			pipe(
				acc,
				HashMap.get(entry[0]),
				Option.match({onNone: Function.constTrue, onSome: prev => entry[1].drop > prev.drop})
			)
				? HashMap.set(acc, entry[0], entry[1])
				: acc
		),
		HashMap.values,
		Array.fromIterable,
		Array.take(6)
	)
}

export class Waterfalls {
	private readonly byKey = MutableHashMap.empty<string, readonly WaterfallSheet[]>()
	private readonly data = new Float32Array(MAX_TOTAL * FLOATS_PER_FALL)
	private readonly gpu: GPUBuffer
	private readonly pipeline: GPURenderPipeline
	private readonly queue: GPUQueue
	private count = 0

	constructor(options: {readonly buffer: GPUBuffer; readonly pipeline: GPURenderPipeline; readonly queue: GPUQueue}) {
		this.gpu = options.buffer
		this.pipeline = options.pipeline
		this.queue = options.queue
	}

	static readonly bufferBytes = MAX_TOTAL * FLOATS_PER_FALL * 4

	private sync() {
		const written = MutableRef.make(0)
		for (const list of MutableHashMap.values(this.byKey)) {
			for (const item of list) {
				if (written.current >= MAX_TOTAL) break
				const o = written.current * FLOATS_PER_FALL
				this.data.set([item.x, item.y, item.z, item.drop, item.nx, item.width, item.nz, item.seed], o)
				MutableRef.increment(written)
			}
			if (written.current >= MAX_TOTAL) break
		}
		this.count = written.current
		if (written.current > 0) {
			this.queue.writeBuffer(this.gpu, 0, this.data, 0, written.current * FLOATS_PER_FALL)
		}
	}

	set(key: string, body: StretchRenderBody) {
		const found = detectWaterfalls(body)
		if (Array.isReadonlyArrayEmpty(found)) {
			if (Option.isSome(MutableHashMap.get(this.byKey, key))) {
				MutableHashMap.remove(this.byKey, key)
				this.sync()
			}
			return
		}
		MutableHashMap.set(this.byKey, key, found)
		this.sync()
	}

	drop(key: string) {
		if (Option.isNone(MutableHashMap.get(this.byKey, key))) return
		MutableHashMap.remove(this.byKey, key)
		this.sync()
	}

	draw(pass: GPURenderPassEncoder, frameGroup: GPUBindGroup) {
		if (this.count <= 0) return
		pass.setBindGroup(0, frameGroup)
		pass.setPipeline(this.pipeline)
		pass.setVertexBuffer(0, this.gpu)
		pass.draw(12, this.count)
	}
}
