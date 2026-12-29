// Deterministic WebGPU stretch generator for Signal's multi-biome world (runs in worker, < 1 MB per stretch).
// Generates matching terrain meshes, overhanging turf/moss lips, geological strata cliffs, waterfalls, water basins,
// animated grass, foliage sprigs, hand-drawn pen outlines, architectural blocks and distant landmark silhouettes.
import {Array, Number, Option, Struct, pipe} from 'effect'

import {bounds, planes} from './bounds.ts'
import {ironsOf} from './irons.ts'
import type {StretchBuildResult} from './spec.ts'

import {indexFaces, noFaces} from '#render/faces.ts'
import type {BlockLayer} from '#render/pack.ts'
import type {DrawCall, TerrainLayer} from '#render/streams.ts'
import {exactCos, exactHypot, exactSin} from '#rules/exact.ts'
import {clamp, forRange, larger, lerp, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Biome, hash2i, noise2, sampleClimate, sampleHexColumn} from '#rules/world-climate.ts'
import {
	ANCHOR_PADS,
	EMBER_WATER_Y,
	HUB_Y,
	LAGOON_WATER_Y,
	SEA_WATER_Y,
	STRETCH_ZONES,
	WATER_BASINS,
	WATERFALLS,
	isWalkableRoute,
	sampleTerrainHeight,
	waterHeightAt
} from '#rules/world-layout.ts'
import type {StretchZone} from '#rules/world-layout.ts'
import {lampsForZone, partsForZone, ringsForZone} from '#rules/world-structures.ts'
import {GRID_STEP} from '#rules/world.ts'

// Eight local earth materials mapped into Stretch.planes[0..7] in streams.ts.
const WORLD_SHEETS = ['turf', 'moss', 'granite', 'sandstone', 'track', 'basalt', 'plate', 'mud'] as const
const MAT = {Basalt: 5, Granite: 2, Moss: 1, Mud: 7, Plate: 6, Sandstone: 3, Track: 4, Turf: 0} as const
// Cardinal grid steps for overhanging turf/moss cliff lip extrusion.
const CARDINAL_DIRS = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1]
] as const
// Per-stretch instance caps keep every streamed stretch well under 1 MB on mobile GPUs.
const MAX_GRASS = 1500
// Foliage sprig budget per stretch.
const MAX_LEAVES = 420
// Cliff ink contour line budget per stretch.
const MAX_PENS = 520
// Waterfall mist puff budget per stretch.
const MAX_SPRAYS = 220

function packMat(primary: number, secondary: number, flags = 0) {
	return primary + secondary * 16 + flags
}

// Growable Float32Array writer for per-stretch instance buffers (grass, leaves, pen lines, sprays).
class FloatWriter {
	private cap: number
	private data: Float32Array<ArrayBuffer>
	count = 0

	constructor(initialCap: number) {
		this.cap = initialCap
		this.data = new Float32Array(initialCap)
	}

	private grow(need: number) {
		if (need <= this.cap) return
		const next = larger(this.cap * 2, need)
		const buf = new Float32Array(next)
		buf.set(this.data.subarray(0, this.count))
		this.cap = next
		this.data = buf
	}

	write(values: readonly number[]) {
		this.grow(this.count + values.length)
		this.data.set(values, this.count)
		this.count += values.length
	}

	finish() {
		return new Float32Array(this.data.subarray(0, this.count))
	}
}

// Dynamic 32-byte Corner vertex writer matching engine.ts `corner` layout.
class CornerMesh {
	private cap: number
	data: Uint8Array<ArrayBuffer>
	private floats: Float32Array
	private words: Uint32Array
	private ints: Int8Array
	count = 0
	private idxCap: number
	indices: Uint32Array<ArrayBuffer>
	indexCount = 0

	constructor(vertCap: number, indexCap: number) {
		this.cap = vertCap
		this.data = new Uint8Array(vertCap * 32)
		this.floats = new Float32Array(this.data.buffer)
		this.words = new Uint32Array(this.data.buffer)
		this.ints = new Int8Array(this.data.buffer)
		this.idxCap = indexCap
		this.indices = new Uint32Array(indexCap)
	}

	private growVerts(need: number) {
		if (need <= this.cap) return
		const next = larger(this.cap * 2, need)
		const buf = new Uint8Array(next * 32)
		buf.set(this.data.subarray(0, this.count * 32))
		this.cap = next
		this.data = buf
		this.floats = new Float32Array(buf.buffer)
		this.words = new Uint32Array(buf.buffer)
		this.ints = new Int8Array(buf.buffer)
	}

	private growIndices(need: number) {
		if (need <= this.idxCap) return
		const next = larger(this.idxCap * 2, need)
		const buf = new Uint32Array(next)
		buf.set(this.indices.subarray(0, this.indexCount))
		this.idxCap = next
		this.indices = buf
	}

	pushVertex(options: {
		readonly ao: number
		readonly blend: number
		readonly id: number
		readonly n: Vec3
		readonly p: Vec3
		readonly tint: Vec3
		readonly uv: readonly [number, number]
	}) {
		const idx = this.count
		this.growVerts(Number.increment(idx))
		const f = idx * 8
		const b = idx * 32
		this.floats[f] = options.p[0]
		this.floats[Number.increment(f)] = options.p[1]
		this.floats[f + 2] = options.p[2]
		this.ints[b + 12] = Number.round(clamp(options.n[0], -1, 1) * 127, 0)
		this.ints[b + 13] = Number.round(clamp(options.n[1], -1, 1) * 127, 0)
		this.ints[b + 14] = Number.round(clamp(options.n[2], -1, 1) * 127, 0)
		this.ints[b + 15] = Number.round(clamp(options.blend, 0, 1) * 127, 0)
		this.floats[f + 4] = options.uv[0]
		this.floats[f + 5] = options.uv[1]
		this.data[b + 24] = Number.round(clamp(options.tint[0] / 1.275) * 255, 0)
		this.data[b + 25] = Number.round(clamp(options.tint[1] / 1.275) * 255, 0)
		this.data[b + 26] = Number.round(clamp(options.tint[2] / 1.275) * 255, 0)
		this.data[b + 27] = Number.round(clamp(options.ao) * 255, 0)
		this.words[f + 7] = Math.trunc(options.id)
		this.count = Number.increment(idx)
		return idx
	}

	tri(a: number, b: number, c: number) {
		this.growIndices(this.indexCount + 3)
		this.indices[this.indexCount] = a
		this.indices[Number.increment(this.indexCount)] = b
		this.indices[this.indexCount + 2] = c
		this.indexCount += 3
	}

	finish() {
		return {
			index: new Uint32Array(this.indices.subarray(0, this.indexCount)),
			vertex: new Uint8Array(this.data.subarray(0, this.count * 32))
		}
	}
}

function addGridTriangles(mesh: CornerMesh, base: number, nx: number, nz: number) {
	const stride = Number.increment(nx)
	forRange(0, nz, j => {
		forRange(0, nx, i => {
			const a = base + j * stride + i
			mesh.tri(a, a + stride, Number.increment(a))
			mesh.tri(Number.increment(a), a + stride, Number.increment(a + stride))
		})
	})
}

function addRectGrid(
	mesh: CornerMesh,
	boundsRect: {
		readonly step: number
		readonly x0: number
		readonly x1: number
		readonly z0: number
		readonly z1: number
	},
	emit: (x: number, z: number) => void
) {
	const nx = larger(2, Math.ceil((boundsRect.x1 - boundsRect.x0) / boundsRect.step))
	const nz = larger(2, Math.ceil((boundsRect.z1 - boundsRect.z0) / boundsRect.step))
	const base: number = mesh.count
	forRange(0, Number.increment(nz), j => {
		const z = lerp(boundsRect.z0, boundsRect.z1, j / nz)
		forRange(0, Number.increment(nx), i => {
			emit(lerp(boundsRect.x0, boundsRect.x1, i / nx), z)
		})
	})
	addGridTriangles(mesh, base, nx, nz)
}

function unitNormal(gx: number, gz: number) {
	const len = exactHypot(gx, 1, gz)
	return [-gx / len, 1 / len, -gz / len] satisfies Vec3
}

type RockSample = {
	readonly ao: number
	readonly steep: number
	readonly strataWave: number
	readonly x: number
	readonly y: number
	readonly z: number
}

function ochreSurface(pos: RockSample) {
	const isCliff = pos.steep > 0.35
	const band = 0.78 + 0.36 * pos.strataWave
	return {
		ao: pos.ao,
		blend: isCliff ? 0.15 : 0.45,
		id: packMat(MAT.Sandstone, MAT.Track, isCliff ? 32_768 : 0),
		tint: [1.08 * band, 0.74 * band, 0.54 * band] satisfies Vec3
	}
}

function basaltSurface(pos: RockSample) {
	const seam = sampleHexColumn(pos.x, pos.z).dist > 0.82 ? 0.74 : 1
	const isTop = pos.steep < 0.35 && pos.y > 6.5
	return {
		ao: clamp(pos.ao * seam, 0.32, 1),
		blend: isTop ? 0.35 : 0.25,
		id: isTop ? packMat(MAT.Moss, MAT.Basalt) : packMat(MAT.Basalt, MAT.Granite),
		tint: isTop
			? ([0.62 * seam, 0.72 * seam, 0.56 * seam] satisfies Vec3)
			: ([0.42 * seam, 0.46 * seam, 0.54 * seam] satisfies Vec3)
	}
}

function emberSurface(pos: RockSample) {
	const isTop = pos.steep < 0.4
	const emberWarm = 0.85 + 0.22 * pos.strataWave
	return {
		ao: pos.ao,
		blend: isTop ? 0.42 : 0.25,
		id: isTop ? packMat(MAT.Moss, MAT.Mud) : packMat(MAT.Basalt, MAT.Granite),
		tint: isTop
			? ([0.72 * emberWarm, 0.56 * emberWarm, 0.48 * emberWarm] satisfies Vec3)
			: ([0.44 * emberWarm, 0.38 * emberWarm, 0.46 * emberWarm] satisfies Vec3)
	}
}

function classifyBiomeRock(climate: ReturnType<typeof sampleClimate>, pos: RockSample) {
	if (climate.wOchre >= 0.42) return ochreSurface(pos)
	if (climate.wBasalt >= 0.42) return basaltSurface(pos)
	if (climate.wEmber >= 0.42) return emberSurface(pos)
	const isCliff = pos.steep > 0.38
	const band = 0.86 + 0.22 * pos.strataWave
	return {
		ao: pos.ao,
		blend: isCliff ? 0.3 : 0.35 + 0.25 * noise2(pos.x * 0.08, pos.z * 0.08, 61),
		id: isCliff ? packMat(MAT.Granite, MAT.Sandstone) : packMat(MAT.Turf, MAT.Moss),
		tint: isCliff
			? ([0.96 * band, 0.9 * band, 0.78 * band] satisfies Vec3)
			: ([0.88 * band, 1.04 * band, 0.72 * band] satisfies Vec3)
	}
}

// Biome-driven surface material, geological strata tint and vertex AO.
function classifyVertex(x: number, y: number, z: number, ny: number, concavity: number) {
	const climate = sampleClimate(x, z)
	const steep = 1 - clamp((ny - 0.56) / 0.34)
	const strataWave = 0.5 + 0.5 * exactSin(y * 1.65 + noise2(x * 0.05, z * 0.05, 19) * 1.4)
	const ao = clamp(0.88 - steep * 0.16 - clamp(concavity * 0.25, 0, 0.32), 0.38, 1)

	if (ny > 0.88 && Array.some(ANCHOR_PADS, pad => exactHypot(x - pad.x, z - pad.z) <= pad.radius)) {
		const tone = 0.92 + 0.1 * noise2(x * 0.18, z * 0.18, 29)
		const wOther = 1 - climate.wOchre - climate.wBasalt - climate.wEmber
		return {
			ao: clamp(ao + 0.08),
			blend: 0.25,
			id: packMat(MAT.Plate, MAT.Granite),
			tint: [
				(climate.wOchre * 1.06 + climate.wBasalt * 0.72 + climate.wEmber * 0.68 + wOther * 0.96) * tone,
				(climate.wOchre * 0.86 + climate.wBasalt * 0.74 + climate.wEmber * 0.65 + wOther * 0.94) * tone,
				(climate.wOchre * 0.72 + climate.wBasalt * 0.82 + climate.wEmber * 0.74 + wOther * 0.9) * tone
			] satisfies Vec3
		}
	}
	if (isWalkableRoute(x, z) && ny > 0.78) {
		const tr = 0.9 + 0.12 * noise2(x * 0.22, z * 0.22, 43)
		return {
			ao,
			blend: 0.4,
			id: packMat(MAT.Track, MAT.Granite),
			tint: [
				lerp(0.95, 1.08, climate.wOchre) * lerp(1, 0.72, climate.wBasalt + climate.wEmber * 0.7) * tr,
				lerp(0.92, 0.86, climate.wOchre) * lerp(1, 0.73, climate.wBasalt + climate.wEmber * 0.7) * tr,
				lerp(0.84, 0.72, climate.wOchre) * lerp(1, 0.8, climate.wBasalt + climate.wEmber * 0.5) * tr
			] satisfies Vec3
		}
	}
	if (y < waterHeightAt(x, z) + 0.65) {
		return {
			ao: clamp(ao - 0.12, 0.35, 1),
			blend: 0.5,
			id: packMat(MAT.Mud, MAT.Basalt),
			tint: [0.58, 0.62, 0.64] satisfies Vec3
		}
	}
	return classifyBiomeRock(climate, {ao, steep, strataWave, x, y, z})
}

function lipTintOf(climate: ReturnType<typeof sampleClimate>) {
	if (climate.wEmber > 0.45) return [0.68, 0.46, 0.34] satisfies Vec3
	if (climate.wBasalt > 0.45) return [0.48, 0.62, 0.42] satisfies Vec3
	return [0.66, 0.92, 0.52] satisfies Vec3
}

function leafSpeciesOf(climate: ReturnType<typeof sampleClimate>, i: number, j: number) {
	if (climate.wEmber > 0.4) return 3
	if (climate.wBasalt > 0.4) return 2
	if (climate.wOchre > 0.4) return 5
	return hash2i(i, j, 607) > 0.5 ? 0 : 1
}

function scatterVertexFlora(
	grass: FloatWriter,
	leaves: FloatWriter,
	sample: {
		readonly h: number
		readonly i: number
		readonly j: number
		readonly ny: number
		readonly origin: Vec3
		readonly x: number
		readonly z: number
	}
) {
	if (sample.h <= waterHeightAt(sample.x, sample.z) + 0.9 || isWalkableRoute(sample.x, sample.z)) return
	if (
		grass.count < MAX_GRASS * 8 &&
		sample.ny > 0.84 &&
		hash2i(sample.i, sample.j, 503) > 0.42 &&
		sampleClimate(sample.x, sample.z).wOchre < 0.55
	) {
		const gx = sample.x + (hash2i(sample.i, sample.j, 509) - 0.5) * GRID_STEP
		const gz = sample.z + (hash2i(sample.i, sample.j, 521) - 0.5) * GRID_STEP
		grass.write([
			gx - sample.origin[0],
			sampleTerrainHeight(gx, gz) - sample.origin[1],
			gz - sample.origin[2],
			0.28 + 0.34 * hash2i(sample.i, sample.j, 523),
			hash2i(sample.i, sample.j, 541) * 6.283,
			0.12 + 0.35 * hash2i(sample.i, sample.j, 547),
			0.024 + 0.012 * hash2i(sample.i, sample.j, 557),
			hash2i(sample.i, sample.j, 563) * 0.92
		])
	}
	if (
		leaves.count < MAX_LEAVES * 8 &&
		sample.ny > 0.65 &&
		sample.h > waterHeightAt(sample.x, sample.z) + 1.2 &&
		hash2i(sample.i, sample.j, 601) > 0.94
	) {
		const species = leafSpeciesOf(sampleClimate(sample.x, sample.z), sample.i, sample.j)
		leaves.write([
			sample.x - sample.origin[0],
			sample.h - sample.origin[1] + 0.35,
			sample.z - sample.origin[2],
			1.3 + 1.4 * hash2i(sample.i, sample.j, 617),
			hash2i(sample.i, sample.j, 619) * 6.283,
			0.25 + 0.6 * hash2i(sample.i, sample.j, 631),
			species + 0.25 + 0.65 * hash2i(sample.i, sample.j, 613),
			hash2i(sample.i, sample.j, 641)
		])
	}
}

function writePenEdge(
	pens: FloatWriter,
	edge: {readonly a: Vec3; readonly b: Vec3; readonly nx: number; readonly nz: number; readonly seed: number}
) {
	pens.write([
		edge.a[0],
		edge.a[1],
		edge.a[2],
		edge.b[0],
		edge.b[1],
		edge.b[2],
		0,
		1,
		0,
		edge.nx,
		0.1,
		edge.nz,
		edge.seed * 10,
		0.95
	])
}

function buildZoneTerrain(zone: StretchZone, origin: Vec3) {
	const x0 = Math.floor(zone.x0 / GRID_STEP) * GRID_STEP
	const z0 = Math.floor(zone.z0 / GRID_STEP) * GRID_STEP
	const cols = Number.increment(Math.ceil((zone.x1 - x0) / GRID_STEP))
	const rows = Number.increment(Math.ceil((zone.z1 - z0) / GRID_STEP))
	const heights = new Float32Array(cols * rows)
	forRange(0, rows, j => {
		const z = z0 + j * GRID_STEP
		forRange(0, cols, i => {
			heights[j * cols + i] = sampleTerrainHeight(x0 + i * GRID_STEP, z)
		})
	})

	const mesh = new CornerMesh(cols * rows + 1200, Number.decrement(cols) * Number.decrement(rows) * 6 + 2400)
	const pens = new FloatWriter(2048)
	const grass = new FloatWriter(4096)
	const leaves = new FloatWriter(2048)

	forRange(0, rows, j => {
		const z = z0 + j * GRID_STEP
		forRange(0, cols, i => {
			const x = x0 + i * GRID_STEP
			const h = heights[j * cols + i] ?? 0
			const hl = i > 0 ? (heights[j * cols + Number.decrement(i)] ?? h) : sampleTerrainHeight(x - GRID_STEP, z)
			const hr =
				i < Number.decrement(cols)
					? (heights[j * cols + Number.increment(i)] ?? h)
					: sampleTerrainHeight(x + GRID_STEP, z)
			const hd = j > 0 ? (heights[Number.decrement(j) * cols + i] ?? h) : sampleTerrainHeight(x, z - GRID_STEP)
			const hu =
				j < Number.decrement(rows)
					? (heights[Number.increment(j) * cols + i] ?? h)
					: sampleTerrainHeight(x, z + GRID_STEP)
			const n = unitNormal((hr - hl) / (2 * GRID_STEP), (hu - hd) / (2 * GRID_STEP))
			const surface = classifyVertex(x, h, z, n[1], (hl + hr + hd + hu) * 0.25 - h)
			mesh.pushVertex({
				ao: surface.ao,
				blend: surface.blend,
				id: surface.id,
				n,
				p: [x - origin[0], h - origin[1], z - origin[2]],
				tint: surface.tint,
				uv: [x * 0.35, z * 0.35]
			})
			scatterVertexFlora(grass, leaves, {h, i, j, ny: n[1], origin, x, z})
		})
	})

	// Exact same diagonal split (a + b < 1) as World.quantizedTerrainHeight!
	forRange(0, Number.decrement(rows), j => {
		forRange(0, Number.decrement(cols), i => {
			const v00 = j * cols + i
			const v10 = Number.increment(v00)
			const v01 = v00 + cols
			mesh.tri(v00, v01, v10)
			mesh.tri(v10, v01, Number.increment(v01))

			if (pens.count < MAX_PENS * 14 && (i + j) % 2 === 0) {
				const h00 = heights[v00] ?? 0
				const h10 = heights[v10] ?? 0
				const h01 = heights[v01] ?? 0
				const x = x0 + i * GRID_STEP - origin[0]
				const z = z0 + j * GRID_STEP - origin[2]
				if (Math.abs(h00 - h10) > 1.15) {
					const topY = larger(h00, h10) - origin[1] + 0.05
					writePenEdge(pens, {
						a: [x + GRID_STEP * 0.5, topY, z],
						b: [x + GRID_STEP * 0.5, topY, z + GRID_STEP],
						nx: h00 > h10 ? 1 : -1,
						nz: 0,
						seed: hash2i(i, j, 701)
					})
				} else if (Math.abs(h00 - h01) > 1.15) {
					const topY = larger(h00, h01) - origin[1] + 0.05
					writePenEdge(pens, {
						a: [x, topY, z + GRID_STEP * 0.5],
						b: [x + GRID_STEP, topY, z + GRID_STEP * 0.5],
						nx: 0,
						nz: h00 > h01 ? 1 : -1,
						seed: hash2i(i, j, 709)
					})
				}
			}
		})
	})

	// Extrude chunky 3D overhanging turf/moss lips along steep cliff rims.
	const lipCap = {added: 0}
	forRange(1, Number.decrement(rows), j => {
		forRange(1, Number.decrement(cols), i => {
			if (lipCap.added > 220) return
			const h = heights[j * cols + i] ?? 0
			const x = x0 + i * GRID_STEP
			const z = z0 + j * GRID_STEP
			const climate = sampleClimate(x, z)
			if (climate.wOchre > 0.65 || h < waterHeightAt(x, z) + 2) return
			pipe(
				CARDINAL_DIRS,
				Array.findFirst(dir => h - (heights[(j + dir[1]) * cols + (i + dir[0])] ?? h) >= 1.5),
				Option.map(dir => {
					lipCap.added += 1
					const tx = -dir[1]
					const tz = dir[0]
					const half = GRID_STEP * 0.56
					const out = 0.55 + 0.25 * hash2i(i, j, 311)
					const drop = 0.42 + 0.22 * hash2i(i, j, 317)
					const lx = x - origin[0]
					const ly = h - origin[1]
					const lz = z - origin[2]
					const tint = lipTintOf(climate)
					const matId = packMat(MAT.Moss, MAT.Turf)
					const a = mesh.pushVertex({
						ao: 0.98,
						blend: 0.3,
						id: matId,
						n: [0, 1, 0],
						p: [lx - tx * half, ly + 0.08, lz - tz * half],
						tint,
						uv: [x * 0.5, z * 0.5]
					})
					const b = mesh.pushVertex({
						ao: 0.98,
						blend: 0.3,
						id: matId,
						n: [0, 1, 0],
						p: [lx + tx * half, ly + 0.08, lz + tz * half],
						tint,
						uv: [(x + tx) * 0.5, (z + tz) * 0.5]
					})
					const c = mesh.pushVertex({
						ao: 0.72,
						blend: 0.2,
						id: matId,
						n: [dir[0] * 0.85, 0.52, dir[1] * 0.85],
						p: [lx + tx * half + dir[0] * out, ly - drop, lz + tz * half + dir[1] * out],
						tint: [tint[0] * 0.76, tint[1] * 0.78, tint[2] * 0.82],
						uv: [x * 0.5, z * 0.5 + 0.4]
					})
					const d = mesh.pushVertex({
						ao: 0.72,
						blend: 0.2,
						id: matId,
						n: [dir[0] * 0.85, 0.52, dir[1] * 0.85],
						p: [lx - tx * half + dir[0] * out, ly - drop, lz - tz * half + dir[1] * out],
						tint: [tint[0] * 0.76, tint[1] * 0.78, tint[2] * 0.82],
						uv: [x * 0.5 + 0.4, z * 0.5 + 0.4]
					})
					mesh.tri(a, b, c)
					mesh.tri(a, c, d)
				})
			)
		})
	})

	if (zone.id === 'west-2') {
		forRange(0, 180, k => {
			const a = hash2i(k, 1, 809) * 6.283
			const r = 2 + Math.sqrt(hash2i(k, 2, 811)) * 13.5
			const lift = 33 + (1 - r / 16) * 8 + (hash2i(k, 3, 821) - 0.5) * 4
			leaves.write([
				-252 + exactCos(a) * r - origin[0],
				lift - origin[1],
				exactSin(a) * r - origin[2],
				2.6 + 1.8 * hash2i(k, 4, 823),
				a + 0.4 * (hash2i(k, 5, 827) - 0.5),
				0.2 + 0.45 * hash2i(k, 6, 829),
				3.15 + 0.75 * hash2i(k, 7, 839),
				hash2i(k, 8, 853)
			])
		})
	}

	const finished = mesh.finish()
	const radius = exactHypot(zone.x1 - zone.x0, zone.z1 - zone.z0) * 0.55
	const landLayer: TerrainLayer = {
		draws: [
			{
				balls: bounds(finished.vertex, finished.index, 0, finished.index.length),
				c: Option.some([0, 14, 0]),
				count: finished.index.length,
				far: false,
				first: 0,
				from: 0,
				horizon: 0,
				owner: -1,
				pigment: 0,
				planes: planes(finished.vertex, finished.index, 0, finished.index.length),
				r: radius,
				ring: 0,
				to: 1e9,
				visible: true
			}
		],
		faces: indexFaces(finished.vertex, finished.index, origin),
		index: Option.some(finished.index),
		kind: 'land',
		vertex: finished.vertex
	}

	const extraLayers = Array.empty<TerrainLayer>()
	if (grass.count > 0) {
		extraLayers[extraLayers.length] = {
			draws: [
				{
					balls: new Float32Array(),
					c: Option.some([0, 14, 0]),
					count: grass.count / 8,
					far: false,
					first: 0,
					from: 0,
					horizon: 0,
					owner: -1,
					pigment: 0,
					planes: new Float32Array(),
					r: radius,
					ring: 0.75,
					to: 1e9,
					visible: true
				}
			],
			faces: noFaces(),
			index: Option.none(),
			kind: 'grass',
			vertex: grass.finish()
		}
	}
	if (leaves.count > 0) {
		extraLayers[extraLayers.length] = {
			draws: [
				{
					balls: new Float32Array(),
					c: Option.some([0, 18, 0]),
					count: leaves.count / 8,
					far: false,
					first: 0,
					from: 0,
					horizon: 0,
					owner: -1,
					pigment: 0,
					planes: new Float32Array(),
					r: radius,
					ring: 0,
					to: 1e9,
					visible: true
				}
			],
			faces: noFaces(),
			index: Option.none(),
			kind: 'leaf',
			vertex: leaves.finish()
		}
	}
	if (pens.count > 0) {
		extraLayers[extraLayers.length] = {
			draws: [
				{
					balls: new Float32Array(),
					c: Option.some([0, 14, 0]),
					count: pens.count / 14,
					far: false,
					first: 0,
					from: 0,
					horizon: 0,
					owner: -1,
					pigment: 0,
					planes: new Float32Array(),
					r: radius,
					ring: 0,
					to: 1e9,
					visible: true
				}
			],
			faces: noFaces(),
			index: Option.none(),
			kind: 'pen',
			vertex: pens.finish()
		}
	}

	return {extraLayers, landLayer}
}

// Builds animated water basins, ocean sea plane, cascading waterfalls and rising mist spray puffs for a zone.
function buildZoneWater(zone: StretchZone, origin: Vec3) {
	const mesh = new CornerMesh(600, 1200)
	const sprays = new FloatWriter(512)

	for (const basin of WATER_BASINS) {
		const x0 = larger(zone.x0, basin.x - basin.rx)
		const x1 = smaller(zone.x1, basin.x + basin.rx)
		const z0 = larger(zone.z0, basin.z - basin.rz)
		const z1 = smaller(zone.z1, basin.z + basin.rz)
		if (x1 > x0 && z1 > z0) {
			addRectGrid(mesh, {step: 6, x0, x1, z0, z1}, (x, z) => {
				const depth = basin.y - sampleTerrainHeight(x, z)
				mesh.pushVertex({
					ao: depth < 0.8 ? clamp(1 - depth / 0.8) * 0.72 : 0.04,
					blend: 0,
					id: 0,
					n: [0, 1, 0],
					p: [x - origin[0], basin.y - origin[1], z - origin[2]],
					tint: basin.biome === Biome.Lagoon ? [0.42, 0.88, 0.9] : [0.36, 0.45, 0.56],
					uv: [x * 0.1, z * 0.1]
				})
			})
		}
	}

	if (zone.biome === Biome.Basalt || zone.id === 'east-2') {
		addRectGrid(mesh, {step: 12, x0: zone.x0, x1: zone.x1, z0: zone.z0, z1: zone.z1}, (x, z) => {
			const depth = SEA_WATER_Y - sampleTerrainHeight(x, z)
			mesh.pushVertex({
				ao: Number.between(depth, {maximum: 1.2, minimum: -0.4}) ? clamp(1 - Math.abs(depth - 0.2) / 1.1) * 0.8 : 0,
				blend: 0,
				id: 0x54_49_44_45,
				n: [0, 1, 0],
				p: [x - origin[0], SEA_WATER_Y - origin[1], z - origin[2]],
				tint: [0.38, 0.64, 0.72],
				uv: [x * 0.08, z * 0.08]
			})
		})
	}

	for (const wf of WATERFALLS) {
		if (
			Number.between(wf.x, {maximum: zone.x1 + 14, minimum: zone.x0 - 14}) &&
			Number.between(wf.z, {maximum: zone.z1 + 14, minimum: zone.z0 - 14})
		) {
			const tx = -wf.nz
			const tz = wf.nx
			const cols = 6
			const rows = 8
			const base: number = mesh.count
			forRange(0, Number.increment(rows), j => {
				const v = j / rows
				const out = 0.6 + 2.4 * Math.sqrt(v)
				const y = lerp(wf.topY, wf.bottomY, v)
				const foam = 0.62 + 0.36 * (Number.between(v, {maximum: 0.78, minimum: 0.18}) ? 0.45 : 1)
				forRange(0, Number.increment(cols), i => {
					const u = i / cols - 0.5
					const wx = wf.x + tx * u * wf.width + wf.nx * out
					const wz = wf.z + tz * u * wf.width + wf.nz * out
					mesh.pushVertex({
						ao: foam,
						blend: 0,
						id: 0,
						n: [wf.nx, 0.25, wf.nz],
						p: [wx - origin[0], y - origin[1], wz - origin[2]],
						tint: [0.76, 0.94, 0.98],
						uv: [u * 2, v * 4]
					})
				})
			})
			addGridTriangles(mesh, base, cols, rows)
			const puffs = smaller(28, Math.ceil(wf.width * 2.2))
			forRange(0, puffs, p => {
				if (sprays.count >= MAX_SPRAYS * 4) return
				const u = p / puffs - 0.5
				const wx = wf.x + tx * u * wf.width + wf.nx * (2.6 + hash2i(p, 1, 907) * 2.2)
				const wz = wf.z + tz * u * wf.width + wf.nz * (2.6 + hash2i(p, 2, 911) * 2.2)
				const wy = wf.bottomY + 0.6 + hash2i(p, 3, 919) * 2.6
				sprays.write([wx - origin[0], wy - origin[1], wz - origin[2], 2.2 + hash2i(p, 4, 929) * 2.6])
			})
		}
	}

	const layers = Array.empty<TerrainLayer>()
	const radius = exactHypot(zone.x1 - zone.x0, zone.z1 - zone.z0) * 0.6
	if (mesh.indexCount > 0) {
		const finished = mesh.finish()
		layers[layers.length] = {
			draws: [
				{
					balls: new Float32Array(),
					c: Option.some([0, 6, 0]),
					count: finished.index.length,
					far: false,
					first: 0,
					from: 0,
					horizon: 0,
					owner: -1,
					pigment: 0,
					planes: new Float32Array(),
					r: radius,
					ring: 0,
					to: 1e9,
					visible: true
				}
			],
			faces: noFaces(),
			index: Option.some(finished.index),
			kind: 'water',
			vertex: finished.vertex
		}
	}
	if (sprays.count > 0) {
		layers[layers.length] = {
			draws: [
				{
					balls: new Float32Array(),
					c: Option.some([0, 8, 0]),
					count: sprays.count / 4,
					far: false,
					first: 0,
					from: 0,
					horizon: 0,
					owner: -1,
					pigment: 0,
					planes: new Float32Array(),
					r: radius,
					ring: 0,
					to: 1e9,
					visible: true
				}
			],
			faces: noFaces(),
			index: Option.none(),
			kind: 'spray',
			vertex: sprays.finish()
		}
	}
	return layers
}

// Packs all architectural structures + grapple rings + warm lanterns in a zone into a BlockLayer.
function buildZoneBlocks(zone: StretchZone, origin: Vec3) {
	const parts = partsForZone(zone)
	const rings = ringsForZone(zone)
	const lamps = lampsForZone(zone)
	if (Array.isReadonlyArrayEmpty(parts) && Array.isReadonlyArrayEmpty(rings)) return Option.none<BlockLayer>()

	const sorted = Array.sortWith(parts, Struct.get('mesh'), Number.Order)
	const rows = Array.map(sorted, part => {
		const cy = exactCos(part.yaw)
		const sy = exactSin(part.yaw)
		const cr = exactCos(part.roll)
		const sr = exactSin(part.roll)
		return [
			cy * cr * part.sx,
			sr * part.sx,
			sy * cr * part.sx,
			part.kind,
			-cy * sr * part.sy,
			cr * part.sy,
			-sy * sr * part.sy,
			0,
			-sy * part.sz,
			0,
			cy * part.sz,
			0,
			part.x - origin[0],
			part.y - origin[1],
			part.z - origin[2],
			part.rule,
			part.colour[0],
			part.colour[1],
			part.colour[2],
			-1
		]
	})
	const runs = Array.empty<Uint32Array>()

	const group = {count: 0, mesh: -1, start: 0}
	function flushRun() {
		if (group.count <= 0) return
		const run = new Uint32Array(8)
		new Float32Array(run.buffer).set([0, 14, 0, 110])
		run.set([group.mesh, group.start, group.count, group.mesh === 0 ? group.count : 0], 4)
		runs[runs.length] = run
	}
	Array.forEach(sorted, (part, idx) => {
		if (part.mesh === group.mesh) {
			group.count += 1
		} else {
			flushRun()
			group.mesh = part.mesh
			group.start = idx
			group.count = 1
		}
	})
	flushRun()

	const ringGeo = ironsOf(rings, rows.length, origin)
	const allRows = [...rows, ...ringGeo.rows]
	const allRuns = [...runs, ...ringGeo.runs]
	const instances = new Float32Array(allRows.length * 20)
	Array.forEach(allRows, (row, idx) => {
		instances.set(row, idx * 20)
	})
	const chunks = new Uint32Array(allRuns.length * 8)
	Array.forEach(allRuns, (run, idx) => {
		chunks.set(run, idx * 8)
	})
	const inland = new Uint8Array(allRows.length)
	if (zone.biome === Biome.Hub || zone.biome === Biome.Ochre) {
		forRange(0, inland.length, idx => {
			inland[idx] = 1
		})
	}

	const lampData = new Float32Array(lamps.length * 4)
	Array.forEach(lamps, (lamp, idx) => {
		lampData[idx * 4] = lamp.x - origin[0]
		lampData[Number.increment(idx * 4)] = lamp.y - origin[1]
		lampData[idx * 4 + 2] = lamp.z - origin[2]
		lampData[idx * 4 + 3] = lamp.power
	})

	return Option.some({
		actors: Option.none(),
		chunks: chunks.buffer,
		drawing: Option.none(),
		inland,
		instances,
		kind: 'block',
		lamps: Array.isReadonlyArrayNonEmpty(lamps) ? Option.some(lampData) : Option.none(),
		poses: Option.none()
	} satisfies BlockLayer)
}

function addFarBox(
	mesh: CornerMesh,
	options: {
		readonly id: number
		readonly sx: number
		readonly sy: number
		readonly sz: number
		readonly tint: Vec3
		readonly x: number
		readonly y: number
		readonly z: number
	}
) {
	const hx = options.sx * 0.5
	const hy = options.sy * 0.5
	const hz = options.sz * 0.5
	const faces: readonly {readonly corners: readonly Vec3[]; readonly n: Vec3}[] = [
		{
			corners: [
				[-hx, -hy, hz],
				[hx, -hy, hz],
				[hx, hy, hz],
				[-hx, hy, hz]
			],
			n: [0, 0, 1]
		},
		{
			corners: [
				[hx, -hy, -hz],
				[-hx, -hy, -hz],
				[-hx, hy, -hz],
				[hx, hy, -hz]
			],
			n: [0, 0, -1]
		},
		{
			corners: [
				[hx, -hy, hz],
				[hx, -hy, -hz],
				[hx, hy, -hz],
				[hx, hy, hz]
			],
			n: [1, 0, 0]
		},
		{
			corners: [
				[-hx, -hy, -hz],
				[-hx, -hy, hz],
				[-hx, hy, hz],
				[-hx, hy, -hz]
			],
			n: [-1, 0, 0]
		},
		{
			corners: [
				[-hx, hy, hz],
				[hx, hy, hz],
				[hx, hy, -hz],
				[-hx, hy, -hz]
			],
			n: [0, 1, 0]
		}
	]
	for (const face of faces) {
		const base: number = mesh.count
		for (const c of face.corners) {
			mesh.pushVertex({
				ao: 0.9,
				blend: 0.2,
				id: options.id,
				n: face.n,
				p: [options.x + c[0], options.y + c[1], options.z + c[2]],
				tint: options.tint,
				uv: [(options.x + c[0]) * 0.2, (options.z + c[2]) * 0.2]
			})
		}
		mesh.tri(base, Number.increment(base), base + 2)
		mesh.tri(base, base + 2, base + 3)
	}
}

function addCoarseTerrainGrid(
	mesh: CornerMesh,
	boundsRect: {
		readonly step: number
		readonly x0: number
		readonly x1: number
		readonly z0: number
		readonly z1: number
	}
) {
	const span = boundsRect.step * 2
	addRectGrid(mesh, boundsRect, (x, z) => {
		const h = sampleTerrainHeight(x, z)
		const n = unitNormal(
			(sampleTerrainHeight(x + boundsRect.step, z) - sampleTerrainHeight(x - boundsRect.step, z)) / span,
			(sampleTerrainHeight(x, z + boundsRect.step) - sampleTerrainHeight(x, z - boundsRect.step)) / span
		)
		const surface = classifyVertex(x, h, z, n[1], 0)
		mesh.pushVertex({
			ao: surface.ao,
			blend: surface.blend,
			id: surface.id,
			n,
			p: [x, h - 0.12, z],
			tint: surface.tint,
			uv: [x * 0.2, z * 0.2]
		})
	})
}

// Permanent `far` stretch (GPU slot 4): coarse terrain for all 9 zones (each hidden when its detail stretch is resident)
// plus distant iconic biome landmark silhouettes visible straight through Sanctuary Hub's four stone archways!
function buildFarStretch() {
	const mesh = new CornerMesh(8000, 32_000)

	const zoneDraws = Array.map(STRETCH_ZONES, zone => {
		const first: number = mesh.indexCount
		addCoarseTerrainGrid(mesh, {step: 12, x0: zone.x0, x1: zone.x1, z0: zone.z0, z1: zone.z1})

		if (zone.id === 'east-2') {
			addFarBox(mesh, {id: MAT.Plate, sx: 4, sy: 12, sz: 9, tint: [0.9, 0.88, 0.8], x: 250, y: 13, z: 0})
			addFarBox(mesh, {id: MAT.Plate, sx: 2.5, sy: 28, sz: 14, tint: [0.74, 0.96, 1], x: 210, y: 18, z: -36})
		} else if (zone.id === 'south-1') {
			addFarBox(mesh, {
				id: MAT.Sandstone + 32_768,
				sx: 6.4,
				sy: 14,
				sz: 82,
				tint: [0.95, 0.62, 0.38],
				x: 0,
				y: 7,
				z: 158
			})
		} else if (zone.id === 'south-2') {
			addFarBox(mesh, {
				id: MAT.Sandstone + 32_768,
				sx: 5.5,
				sy: 26,
				sz: 5.5,
				tint: [0.96, 0.56, 0.34],
				x: -12,
				y: 24,
				z: 268
			})
			addFarBox(mesh, {
				id: MAT.Sandstone + 32_768,
				sx: 5.5,
				sy: 26,
				sz: 5.5,
				tint: [0.96, 0.56, 0.34],
				x: 12,
				y: 24,
				z: 268
			})
			addFarBox(mesh, {
				id: MAT.Sandstone + 32_768,
				sx: 30,
				sy: 3,
				sz: 4.5,
				tint: [0.98, 0.65, 0.42],
				x: 0,
				y: 35,
				z: 268
			})
		} else if (zone.id === 'west-2') {
			addFarBox(mesh, {id: MAT.Basalt, sx: 4.5, sy: 18, sz: 4.5, tint: [0.28, 0.18, 0.18], x: -254, y: 28, z: 0})
			addFarBox(mesh, {id: MAT.Sandstone, sx: 24, sy: 11, sz: 26, tint: [1.18, 0.36, 0.16], x: -252, y: 39, z: 0})
			addFarBox(mesh, {id: MAT.Sandstone, sx: 16, sy: 8, sz: 18, tint: [1.24, 0.52, 0.2], x: -250, y: 45, z: 0})
		} else if (zone.id === 'north-2') {
			addFarBox(mesh, {id: MAT.Basalt, sx: 5, sy: 25, sz: 5, tint: [0.46, 0.49, 0.56], x: -13, y: 19, z: -287})
			addFarBox(mesh, {id: MAT.Basalt, sx: 5, sy: 25, sz: 5, tint: [0.46, 0.49, 0.56], x: 13, y: 19, z: -287})
			addFarBox(mesh, {id: MAT.Basalt, sx: 30, sy: 4.2, sz: 4.2, tint: [0.54, 0.57, 0.62], x: 0, y: 32, z: -287})
		}

		return {
			balls: new Float32Array(),
			c: Option.some([zone.center[0], 18, zone.center[1]]),
			count: mesh.indexCount - first,
			far: true,
			first,
			from: 0,
			horizon: 0,
			owner: zone.owner,
			pigment: 0,
			planes: new Float32Array(),
			r: exactHypot(zone.x1 - zone.x0, zone.z1 - zone.z0) * 0.6,
			ring: 0,
			to: 1e9,
			visible: true
		} satisfies DrawCall
	})

	// Four diagonal inter-wing cliff buttress quadrants so no point inside WORLD_RADIUS has unrendered collision.
	const diagFirst: number = mesh.indexCount
	for (const quad of [
		{x0: 56, x1: 332, z0: 56, z1: 332},
		{x0: -332, x1: -56, z0: 56, z1: 332},
		{x0: -332, x1: -56, z0: -332, z1: -56},
		{x0: 56, x1: 332, z0: -332, z1: -56}
	] as const) {
		addCoarseTerrainGrid(mesh, {step: 18, ...quad})
	}
	const diagDraw: DrawCall = {
		balls: new Float32Array(),
		c: Option.some([0, 14, 0]),
		count: mesh.indexCount - diagFirst,
		far: true,
		first: diagFirst,
		from: 0,
		horizon: 0,
		owner: -1,
		pigment: 0,
		planes: new Float32Array(),
		r: 470,
		ring: 0,
		to: 1e9,
		visible: true
	}

	// Distant archipelago mountain ring (r = 390..660 m) so the horizon is never empty flat void!
	const ringFirst: number = mesh.indexCount
	const segs = 48
	const ringBase: number = mesh.count
	forRange(0, Number.increment(segs), i => {
		const a = (i / segs) * Math.PI * 2
		const ca = exactCos(a)
		const sa = exactSin(a)
		const h =
			(28 + 38 * (0.5 + 0.5 * exactSin(a * 5 + 0.7)) * (0.6 + 0.4 * exactCos(a * 3 - 0.4))) *
				(1 - clamp((-sa - 0.55) / 0.4)) -
			4
		mesh.pushVertex({
			ao: 0.9,
			blend: 0.2,
			id: MAT.Basalt,
			n: [0, 1, 0],
			p: [ca * 390, -4, sa * 390],
			tint: [0.48, 0.52, 0.58],
			uv: [i, 0]
		})
		mesh.pushVertex({
			ao: 0.95,
			blend: 0.3,
			id: MAT.Granite,
			n: [-ca * 0.5, 0.85, -sa * 0.5],
			p: [ca * 520, h, sa * 520],
			tint: [0.64, 0.62, 0.68],
			uv: [i, 1]
		})
		mesh.pushVertex({
			ao: 0.9,
			blend: 0.2,
			id: MAT.Basalt,
			n: [0, 1, 0],
			p: [ca * 660, -6, sa * 660],
			tint: [0.46, 0.5, 0.58],
			uv: [i, 2]
		})
	})
	forRange(0, segs, i => {
		const a = ringBase + i * 3
		const b = ringBase + Number.increment(i) * 3
		mesh.tri(a, b, Number.increment(a))
		mesh.tri(Number.increment(a), b, Number.increment(b))
		mesh.tri(Number.increment(a), Number.increment(b), a + 2)
		mesh.tri(a + 2, Number.increment(b), b + 2)
	})
	const draws: readonly DrawCall[] = [
		...zoneDraws,
		diagDraw,
		{
			balls: new Float32Array(),
			c: Option.some([0, 20, 0]),
			count: mesh.indexCount - ringFirst,
			far: true,
			first: ringFirst,
			from: 0,
			horizon: 0,
			owner: -1,
			pigment: 0,
			planes: new Float32Array(),
			r: 700,
			ring: 0,
			to: 1e9,
			visible: true
		}
	]

	const seaMesh = new CornerMesh(64, 128)
	const seaR = 720
	const s0 = seaMesh.pushVertex({
		ao: 0,
		blend: 0,
		id: 0x54_49_44_45,
		n: [0, 1, 0],
		p: [-seaR, 0, -seaR],
		tint: [0.35, 0.6, 0.7],
		uv: [-40, -40]
	})
	const s1 = seaMesh.pushVertex({
		ao: 0,
		blend: 0,
		id: 0x54_49_44_45,
		n: [0, 1, 0],
		p: [seaR, 0, -seaR],
		tint: [0.35, 0.6, 0.7],
		uv: [40, -40]
	})
	const s2 = seaMesh.pushVertex({
		ao: 0,
		blend: 0,
		id: 0x54_49_44_45,
		n: [0, 1, 0],
		p: [-seaR, 0, seaR],
		tint: [0.35, 0.6, 0.7],
		uv: [-40, 40]
	})
	const s3 = seaMesh.pushVertex({
		ao: 0,
		blend: 0,
		id: 0x54_49_44_45,
		n: [0, 1, 0],
		p: [seaR, 0, seaR],
		tint: [0.35, 0.6, 0.7],
		uv: [40, 40]
	})
	seaMesh.tri(s0, s2, s1)
	seaMesh.tri(s1, s2, s3)
	const finishedSea = seaMesh.finish()
	const finishedLand = mesh.finish()

	return {
		body: {
			layers: [
				{draws, faces: noFaces(), index: Option.some(finishedLand.index), kind: 'land', vertex: finishedLand.vertex},
				{
					draws: [
						{
							balls: new Float32Array(),
							c: Option.some([0, 0, 0]),
							count: finishedSea.index.length,
							far: true,
							first: 0,
							from: 0,
							horizon: 0,
							owner: -1,
							pigment: 0,
							planes: new Float32Array(),
							r: 900,
							ring: 0,
							to: 1e9,
							visible: true
						}
					],
					faces: noFaces(),
					index: Option.some(finishedSea.index),
					kind: 'water',
					vertex: finishedSea.vertex
				}
			],
			light: Option.none(),
			mid: [0, HUB_Y, 0],
			origin: [0, 0, 0],
			seaLevel: SEA_WATER_Y,
			sheets: [...WORLD_SHEETS],
			wind: [0.84, 0.54]
		},
		extra: {line: [[0, HUB_Y, 0]]}
	} satisfies StretchBuildResult
}

function waterLevelForBiome(biome: StretchZone['biome']) {
	if (biome === Biome.Lagoon) return LAGOON_WATER_Y
	if (biome === Biome.Ember) return EMBER_WATER_Y
	return SEA_WATER_Y
}

export function buildWorldStretch(id: string): StretchBuildResult {
	if (id === 'far') return buildFarStretch()
	return pipe(
		STRETCH_ZONES,
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => buildFarStretch(),
			onSome: target => {
				const origin: Vec3 = [target.center[0], 0, target.center[1]]
				const terrain = buildZoneTerrain(target, origin)
				const blockList = Option.match(buildZoneBlocks(target, origin), {
					onNone: () => Array.empty<BlockLayer>(),
					onSome: layer => [layer]
				})
				return {
					body: {
						layers: [terrain.landLayer, ...buildZoneWater(target, origin), ...terrain.extraLayers, ...blockList],
						light: Option.none(),
						mid: [target.center[0], HUB_Y, target.center[1]],
						origin,
						seaLevel: waterLevelForBiome(target.biome),
						sheets: [...WORLD_SHEETS],
						wind: [0.84, 0.54]
					},
					extra: {line: [[0, HUB_Y, 0]]}
				}
			}
		})
	)
}
