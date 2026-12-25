// Dynamic 6x6 breakable floor slabs, earth underneath, cracks, and grass heightmap synced from Ground.
import {Array, Function, MutableRef, Number, Option, Predicate, Tuple} from 'effect'

import {Lines, Solid} from './court.ts'

import type {Ground, Tile} from '#places/place.ts'
import {clamp, rng, smooth} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const R = 2.5
// Bottom elevation for outer tower wall risers.
const LOW = -6.4
const EDGE_DIRS: readonly (readonly [number, number])[] = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1]
]
const SIDE_NORMALS: readonly Vec3[] = [
	[0, 0, -1],
	[1, 0, 0],
	[0, 0, 1],
	[-1, 0, 0]
]
const SIDES_4 = [0, 1, 2, 3] as const
const RISER_STEPS = [0, 0.25, 0.5, 0.75, 1] as const
const SLAB_STEPS = [0, 0.3, 0.6, 1] as const
const CORNERS: readonly (readonly [number, number])[] = [
	[-R, -R],
	[R, -R],
	[R, R],
	[-R, R]
]
const NEXT_CORNERS: readonly (readonly [number, number])[] = [
	[R, -R],
	[R, R],
	[-R, R],
	[-R, -R]
]

type PlateShape = {
	readonly cracks: readonly (readonly (readonly [number, number])[])[]
	readonly pieces: readonly (readonly [number, number, number, number])[]
	readonly seed: number
	readonly wob: readonly number[]
}

function splitPlate(a: readonly [number, number, number, number], cut: number, rand: () => number) {
	if (rand() < 0.5) {
		return [
			Tuple.make(a[0], a[1], cut - 0.08, a[3]),
			Tuple.make(cut + 0.1 + rand() * 0.3, a[1], a[2], a[3])
		] satisfies readonly (readonly [number, number, number, number])[]
	}
	return [
		Tuple.make(a[0], a[1], a[2], cut - 0.08),
		Tuple.make(a[0], cut + 0.1 + rand() * 0.3, a[2], a[3])
	] satisfies readonly (readonly [number, number, number, number])[]
}

const PLATE_RAND = rng(23)

const PLATES: readonly PlateShape[] = Array.makeBy(36, () => {
	const two = PLATE_RAND() < 0.45
	const cut = -0.7 + PLATE_RAND() * 1.4
	const q0 = 0.05 + PLATE_RAND() ** 2 * 0.55
	const q1 = 0.05 + PLATE_RAND() ** 2 * 0.55
	const q2 = 0.05 + PLATE_RAND() ** 2 * 0.55
	const a: readonly [number, number, number, number] = [-R + q0, -R + q1, R - q2, R - (0.05 + PLATE_RAND() ** 2 * 0.55)]
	const pieces: readonly (readonly [number, number, number, number])[] = two ? splitPlate(a, cut, PLATE_RAND) : [a]
	return {
		cracks: Array.makeBy(7, i => {
			const g = MutableRef.make((i / 7) * 6.28 + PLATE_RAND() * 0.7)
			const x0 = (PLATE_RAND() - 0.5) * 0.6
			const z0 = (PLATE_RAND() - 0.5) * 0.6
			const x = MutableRef.make(x0)
			const z = MutableRef.make(z0)
			const stopped = MutableRef.make(false)
			const tail = Array.flatMap(Array.range(0, 4), () => {
				if (MutableRef.get(stopped)) return []
				const nextG = MutableRef.get(g) + (PLATE_RAND() - 0.5) * 1.1
				const nextX = MutableRef.get(x) + Math.cos(nextG) * 0.55
				const nextZ = MutableRef.get(z) + Math.sin(nextG) * 0.55
				MutableRef.set(g, nextG)
				MutableRef.set(x, nextX)
				MutableRef.set(z, nextZ)
				if (Math.abs(nextX) > R - 0.1 || Math.abs(nextZ) > R - 0.1) {
					MutableRef.set(stopped, true)
					return []
				}
				return [Tuple.make(nextX, nextZ)]
			})
			return [Tuple.make(x0, z0), ...tail]
		}),
		pieces,
		seed: PLATE_RAND() * 40,
		wob: Array.makeBy(40, () => (PLATE_RAND() - 0.5) * 0.05)
	}
})

type QuadSpec = {
	readonly kind: number
	readonly n: Vec3
	readonly occ: number | readonly [number, number, number, number]
	readonly pts: readonly [Vec3, Vec3, Vec3, Vec3]
	readonly seed: number
	readonly top: number
	readonly uvs: readonly [
		readonly [number, number],
		readonly [number, number],
		readonly [number, number],
		readonly [number, number]
	]
}

function addQuad(solid: Solid, quad: QuadSpec) {
	const base: number = solid.n
	Array.forEach(quad.pts, (p, j) => {
		const u = quad.uvs[j]
		if (Predicate.isNotUndefined(u)) {
			const occ = Predicate.isNumber(quad.occ) ? quad.occ : (quad.occ[j] ?? 0)
			solid.v(p, quad.n, u[0], u[1], {haze: 0, kind: quad.kind, occ, seed: quad.seed, top: quad.top})
		}
	})
	solid.t(base, Number.increment(base), base + 2)
	solid.t(base, base + 2, base + 3)
}

function nearTile(ground: Ground, tile: Tile, di: number, dj: number) {
	const i = tile.i + di
	const j = tile.j + dj
	if (i < 0 || j < 0 || i > 5 || j > 5) return Option.none<Tile>()
	return Option.fromUndefinedOr(ground.list[j * 6 + i])
}

function tileHeight(tile: Tile, a: number, b: number) {
	return tile.y + tile.gx * a + tile.gz * b
}

function tilePoint(tile: Tile, a: number, b: number, up = 0) {
	return Tuple.make(tile.x + a, tileHeight(tile, a, b) + up, tile.z + b) satisfies Vec3
}

function riserFloor(nb: Option.Option<Tile>, tile: Tile, corner: readonly [number, number]) {
	const other = Option.getOrUndefined(nb)
	return Predicate.isUndefined(other)
		? LOW
		: other.y + other.gx * (tile.x + corner[0] - other.x) + other.gz * (tile.z + corner[1] - other.z)
}

function buildTileRiser(solid: Solid, lines: Lines, ground: Ground, tile: Tile, plate: PlateShape, i: number) {
	const p = CORNERS[i]
	const o = NEXT_CORNERS[i]
	const m = SIDE_NORMALS[i]
	if (Predicate.isUndefined(p) || Predicate.isUndefined(o) || Predicate.isUndefined(m)) return
	const nb = nearTile(ground, tile, m[0], m[2])
	const lowA = riserFloor(nb, tile, p)
	const lowB = riserFloor(nb, tile, o)
	const A = tilePoint(tile, p[0], p[1], -0.07)
	const B = tilePoint(tile, o[0], o[1], -0.07)
	if (A[1] <= lowA + 0.02 && B[1] <= lowB + 0.02) return
	const A2: Vec3 = [A[0], Number.min(A[1], lowA) - 0.5, A[2]]
	const B2: Vec3 = [B[0], Number.min(B[1], lowB) - 0.5, B[2]]
	const M1: Vec3 = [A[0], (A[1] + A2[1]) / 2, A[2]]
	const M2: Vec3 = [B[0], (B[1] + B2[1]) / 2, B[2]]
	const sd = tile.id * 1.7 + i * 5.1
	const u0 = i % 2 === 1 ? A[2] : A[0]
	const u1 = i % 2 === 1 ? B[2] : B[0]
	addQuad(solid, {
		kind: 0,
		n: m,
		occ: 0.1,
		pts: [A, B, M2, M1],
		seed: sd,
		top: 0.5,
		uvs: [
			[u0, A[1]],
			[u1, B[1]],
			[u1, M2[1]],
			[u0, M1[1]]
		]
	})
	addQuad(solid, {
		kind: 0,
		n: m,
		occ: [0.1, 0.1, 0.75, 0.75],
		pts: [M1, M2, B2, A2],
		seed: sd,
		top: 2,
		uvs: [
			[u0, M1[1]],
			[u1, M2[1]],
			[u1, B2[1]],
			[u0, A2[1]]
		]
	})
	if (A[1] - lowA > 0.3) {
		lines.line([A, [A[0], (A[1] + lowA) / 2, A[2]], [A[0], lowA, A[2]]], [0.05, 0.03, 0.05])
	}
	const edgePts = Array.map(
		RISER_STEPS,
		k =>
			Tuple.make(
				A[0] + (B[0] - A[0]) * k,
				A[1] + (B[1] - A[1]) * k + (plate.wob[Math.trunc(i * 5 + k * 4)] ?? 0),
				A[2] + (B[2] - A[2]) * k
			) satisfies Vec3
	)
	lines.line(edgePts, [0.03, 0.11, 0.07, 0.12, 0.03])
}

function buildTilePiece(
	solid: Solid,
	lines: Lines,
	tile: Tile,
	plate: PlateShape,
	params: {
		readonly hi: readonly number[]
		readonly n: Vec3
		readonly pi: number
		readonly piece: readonly [number, number, number, number]
	}
) {
	const x0 = params.piece[0]
	const z0 = params.piece[1]
	const x1 = params.piece[2]
	const z1 = params.piece[3]
	const nx = Number.max(1, Number.round((x1 - x0) / 1.2, 0))
	const nz = Number.max(1, Number.round((z1 - z0) / 1.2, 0))
	const i0: number = solid.n
	const sd = tile.id * 1.7 + params.pi * 3.3
	for (const j of Array.range(0, nz)) {
		for (const i of Array.range(0, nx)) {
			const a = x0 + ((x1 - x0) * i) / nx
			const b = z0 + ((z1 - z0) * j) / nz
			const p = tilePoint(tile, a, b)
			const occ =
				clamp(
					(params.hi[0] ?? 0) * smooth(1.6, 0, R - a) +
						(params.hi[1] ?? 0) * smooth(1.6, 0, R + a) +
						(params.hi[2] ?? 0) * smooth(1.6, 0, R - b) +
						(params.hi[3] ?? 0) * smooth(1.6, 0, R + b)
				) * 0.7
			solid.v(p, params.n, p[2] + 0.15 * p[0], p[0], {haze: 0, kind: 9, occ, seed: sd, top: 99})
		}
	}
	solid.grid(i0, nx, nz)
	const C: readonly (readonly [number, number])[] = [
		[x0, z0],
		[x1, z0],
		[x1, z1],
		[x0, z1]
	]
	for (const i of SIDES_4) {
		const c = C[i]
		const d = C[Number.increment(i) % 4]
		const m = SIDE_NORMALS[i]
		if (Predicate.isNotUndefined(c) && Predicate.isNotUndefined(d) && Predicate.isNotUndefined(m)) {
			addQuad(solid, {
				kind: 0,
				n: m,
				occ: 0.2,
				pts: [
					tilePoint(tile, c[0], c[1]),
					tilePoint(tile, d[0], d[1]),
					tilePoint(tile, d[0], d[1], -0.12),
					tilePoint(tile, c[0], c[1], -0.12)
				],
				seed: sd,
				top: 99,
				uvs: [
					[0, 0],
					[1, 0],
					[1, 0.1],
					[0, 0.1]
				]
			})
			const hv = (plate.wob[(i + params.pi * 4) % 40] ?? 0) + 0.025
			const linePts = Array.map(SLAB_STEPS, k =>
				tilePoint(
					tile,
					c[0] + (d[0] - c[0]) * k + (plate.wob[Math.trunc(i * 4 + k * 9) + 8] ?? 0) * 0.6,
					c[1] + (d[1] - c[1]) * k + (plate.wob[Math.trunc(i * 4 + k * 9) + 9] ?? 0) * 0.6,
					0.006
				)
			)
			lines.line(linePts, [hv * 0.4 + 0.012, hv + 0.02, hv * 0.7 + 0.02, 0.01])
		}
	}
}

function buildTile(solid: Solid, lines: Lines, ground: Ground, tile: Tile) {
	const plate = PLATES[tile.id]
	if (Predicate.isUndefined(plate)) return
	const l = Math.hypot(tile.gx, 1, tile.gz)
	const n: Vec3 = [-tile.gx / l, 1 / l, -tile.gz / l]
	const hi = Array.map(EDGE_DIRS, dir => {
		const o = Option.getOrUndefined(nearTile(ground, tile, dir[0], dir[1]))
		return Predicate.isUndefined(o)
			? 0
			: clamp((o.y - o.gx * dir[0] * R - o.gz * dir[1] * R - tileHeight(tile, dir[0] * R, dir[1] * R)) / 2.6)
	})
	addQuad(solid, {
		kind: 11,
		n,
		occ: 0.2,
		pts: [
			tilePoint(tile, -R, -R, -0.07),
			tilePoint(tile, R, -R, -0.07),
			tilePoint(tile, R, R, -0.07),
			tilePoint(tile, -R, R, -0.07)
		],
		seed: 3,
		top: 99,
		uvs: [
			[tile.x - R, tile.z - R],
			[tile.x + R, tile.z - R],
			[tile.x + R, tile.z + R],
			[tile.x - R, tile.z + R]
		]
	})
	for (const i of SIDES_4) buildTileRiser(solid, lines, ground, tile, plate, i)
	Array.forEach(plate.pieces, (piece, pi) => {
		buildTilePiece(solid, lines, tile, plate, {hi, n, pi, piece})
	})
	if (tile.state !== 'whole' && tile.state !== 'ramp' && tile.state !== 'sunk') {
		for (const crackPts of plate.cracks) {
			if (crackPts.length > 1) {
				const pts = Array.map(crackPts, pt => tilePoint(tile, pt[0], pt[1], 0.012))
				const ws = Array.makeBy(crackPts.length, i => 0.085 * (1 - i / crackPts.length))
				lines.line(pts, ws, {haze: 0, mn: 0.6, mx: 7, tone: 0.02})
			}
		}
	}
}

export class Tiles {
	readonly solid: Solid
	readonly lines: Lines
	readonly field: Float32Array<ArrayBuffer>
	readonly size: number
	readonly groundTex: WebGLTexture

	private readonly gl: WebGL2RenderingContext
	private readonly was: string[] = Array.makeBy(36, Function.constant(''))
	private version = -1
	private lastGround: Option.Option<Ground> = Option.none()

	constructor(gl: WebGL2RenderingContext, field: Float32Array<ArrayBuffer>, size: number, groundTex: WebGLTexture) {
		this.gl = gl
		this.field = field
		this.size = size
		this.groundTex = groundTex
		this.solid = new Solid(16_000)
		this.lines = new Lines(14_000)
		this.solid.attach(gl)
		this.lines.attach(gl)
	}

	follow(ground: Ground) {
		if (this.version === ground.v && Option.getOrUndefined(this.lastGround) === ground) return false
		this.version = ground.v
		this.lastGround = Option.some(ground)
		this.rebuild(ground)
		return true
	}

	private stampTileField(tile: Tile, plate: PlateShape, cell: number) {
		const i0 = Number.round((tile.x - R + 20) / cell, 0)
		const j0 = Number.round((tile.z - R + 20) / cell, 0)
		const count = Number.round(5 / cell, 0)
		const jMin = Number.max(0, -j0)
		const jMax = Number.min(Number.decrement(count), Number.decrement(this.size - j0))
		const iMin = Number.max(0, -i0)
		const iMax = Number.min(Number.decrement(count), Number.decrement(this.size - i0))
		if (jMin > jMax || iMin > iMax) return
		for (const j of Array.range(jMin, jMax)) {
			const gy = j0 + j
			for (const i of Array.range(iMin, iMax)) {
				const a = (i + 0.5) * cell - R
				const b = (j + 0.5) * cell - R
				const k = (gy * this.size + i0 + i) * 2
				this.field[k] = tile.y + tile.gx * a + tile.gz * b - 0.07
				this.field[Number.increment(k)] = Array.some(
					plate.pieces,
					piece => a > piece[0] && a < piece[2] && b > piece[1] && b < piece[3]
				)
					? 1
					: 0
			}
		}
	}

	private updateHeightField(ground: Ground) {
		const cell = 40 / this.size
		const dirty = MutableRef.make(false)
		for (const tile of ground.list) {
			const key = `${tile.y}|${tile.gx}|${tile.gz}`
			if (this.was[tile.id] !== key) {
				this.was[tile.id] = key
				MutableRef.set(dirty, true)
				const plate = PLATES[tile.id]
				if (Predicate.isNotUndefined(plate)) this.stampTileField(tile, plate, cell)
			}
		}
		if (MutableRef.get(dirty)) {
			this.gl.bindTexture(this.gl.TEXTURE_2D, this.groundTex)
			this.gl.texSubImage2D(this.gl.TEXTURE_2D, 0, 0, 0, this.size, this.size, this.gl.RG, this.gl.FLOAT, this.field)
		}
	}

	private rebuild(ground: Ground) {
		this.solid.clear()
		this.lines.clear()
		for (const tile of ground.list) buildTile(this.solid, this.lines, ground, tile)
		this.updateHeightField(ground)
		this.solid.upload()
		this.lines.upload()
	}

	dispose() {
		this.solid.dispose()
		this.lines.dispose()
	}
}
