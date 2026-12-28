// Deterministic stretch geometry builder over Land (32-byte land vertices + 56-byte pen strokes, style/walk/contract.md).
import {Array, MutableRef, Number, Option, Predicate, Struct, Tuple, pipe} from 'effect'

import type {StretchBuildResult} from './spec.ts'

import type {TerrainLayer} from '#render/streams.ts'
import {createTestLand, testGroundHeight} from '#rules/land.ts'
import {clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const TOP_EDGES: readonly (readonly [number, number])[] = [
	[4, 5],
	[5, 6],
	[6, 7],
	[7, 4]
]

function packSnorm8(value: number) {
	return clamp(Number.round(value * 127, 0), -127, 127)
}

// Builds a stretch of the continuous test land between [fromZ, toZ] in style/walk vertex format.
export function buildTestStretch(recipe: Readonly<Record<string, number | string>>): StretchBuildResult {
	const land = createTestLand()
	const fromZ = Predicate.isNumber(recipe['fromZ']) ? recipe['fromZ'] : -20
	const toZ = Predicate.isNumber(recipe['toZ']) ? recipe['toZ'] : 80
	const cols = 24
	const rows = Number.max(8, Math.ceil((toZ - fromZ) * 2))
	const halfWidth = 6

	const gridVerts = Number.increment(cols) * Number.increment(rows)
	const gridIndices = cols * rows * 6

	const boxParts = pipe(
		land.solids,
		Array.filter(
			solid => solid.radius === 0 && solid.centre.z + solid.half.z >= fromZ && solid.centre.z - solid.half.z <= toZ
		),
		Array.map((box, index) => {
			const baseVertex = index * 20
			const cos: number = box.axes[0].x
			const sin: number = box.axes[0].z
			const world: readonly Vec3[] = Array.map(
				[
					[-box.half.x, box.y0, -box.half.z],
					[box.half.x, box.y0, -box.half.z],
					[box.half.x, box.y0, box.half.z],
					[-box.half.x, box.y0, box.half.z],
					[-box.half.x, box.y1, -box.half.z],
					[box.half.x, box.y1, -box.half.z],
					[box.half.x, box.y1, box.half.z],
					[-box.half.x, box.y1, box.half.z]
				] as const,
				local =>
					Tuple.make(
						box.centre.x + local[0] * cos - local[2] * sin,
						local[1],
						box.centre.z + local[0] * sin + local[2] * cos
					)
			)
			const faces: readonly (readonly [number, number, number, number, Vec3])[] = [
				[4, 7, 6, 5, [0, 1, 0]],
				[0, 1, 5, 4, [-sin, 0, -cos]],
				[2, 3, 7, 6, [sin, 0, cos]],
				[1, 2, 6, 5, [cos, 0, -sin]],
				[3, 0, 4, 7, [-cos, 0, sin]]
			]
			return {
				indices: Array.flatMap(faces, (_face, faceIndex) => {
					const v0 = baseVertex + faceIndex * 4
					return [v0, Number.increment(v0), v0 + 2, v0, v0 + 2, v0 + 3]
				}),
				pens: Array.flatMap(TOP_EDGES, edge => {
					const pa = world[edge[0]]
					const pb = world[edge[1]]
					if (Predicate.isUndefined(pa) || Predicate.isUndefined(pb)) return []
					return [pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], 0, 1, 0, 0, 0, 1, 0.85, 1]
				}),
				verts: Array.flatMap(faces, face =>
					Array.flatMap([world[face[0]], world[face[1]], world[face[2]], world[face[3]]], point =>
						Predicate.isUndefined(point)
							? []
							: [point[0], point[1], point[2], face[4][0], face[4][1], face[4][2], point[0] * 0.25, point[2] * 0.25]
					)
				)
			}
		})
	)
	const extraVerts = Array.flatMap(boxParts, Struct.get('verts'))
	const extraIndices = Array.flatMap(boxParts, Struct.get('indices'))
	const pens = Array.flatMap(boxParts, Struct.get('pens'))

	const boxVertCount = extraVerts.length / 8
	const vertexBuffer = new ArrayBuffer((gridVerts + boxVertCount) * 32)
	const f32 = new Float32Array(vertexBuffer)
	const i8 = new Int8Array(vertexBuffer)
	const u8 = new Uint8Array(vertexBuffer)
	const u32 = new Uint32Array(vertexBuffer)
	const indexArray = new Uint32Array(gridIndices + extraIndices.length)

	function writeLandVertex(vertex: {
		readonly ao: number
		readonly index: number
		readonly nx: number
		readonly ny: number
		readonly nz: number
		readonly rgba: readonly [number, number, number]
		readonly sheetBits: number
		readonly u: number
		readonly v: number
		readonly x: number
		readonly y: number
		readonly z: number
	}) {
		const f = vertex.index * 8
		f32[f] = vertex.x
		f32[Number.increment(f)] = vertex.y
		f32[f + 2] = vertex.z
		const n = vertex.index * 32 + 12
		i8[n] = packSnorm8(vertex.nx)
		i8[Number.increment(n)] = packSnorm8(vertex.ny)
		i8[n + 2] = packSnorm8(vertex.nz)
		i8[n + 3] = 0
		f32[f + 4] = vertex.u
		f32[f + 5] = vertex.v
		const c = vertex.index * 32 + 24
		u8[c] = clamp(Number.round((vertex.rgba[0] / 1.275) * 255, 0), 0, 255)
		u8[Number.increment(c)] = clamp(Number.round((vertex.rgba[1] / 1.275) * 255, 0), 0, 255)
		u8[c + 2] = clamp(Number.round((vertex.rgba[2] / 1.275) * 255, 0), 0, 255)
		u8[c + 3] = clamp(Number.round(vertex.ao * 255, 0), 0, 255)
		u32[f + 7] = vertex.sheetBits
	}

	forRange(0, Number.increment(rows), row => {
		const z = fromZ + ((toZ - fromZ) * row) / rows
		forRange(0, Number.increment(cols), col => {
			const x = -halfWidth + (2 * halfWidth * col) / cols
			const y = testGroundHeight(x, z)
			const gx = (testGroundHeight(x + 0.2, z) - y) / 0.2
			const gz = (testGroundHeight(x, z + 0.2) - y) / 0.2
			const len = Math.hypot(gx, 1, gz)
			const shade = Number.between(z, {maximum: 36, minimum: 20}) ? 0.86 : 0.78
			writeLandVertex({
				ao: 0.92,
				index: row * Number.increment(cols) + col,
				nx: -gx / len,
				ny: 1 / len,
				nz: -gz / len,
				rgba: [shade * 0.95, shade * 0.84, shade * 0.72],
				sheetBits: 0,
				u: x * 0.25,
				v: z * 0.25,
				x,
				y,
				z
			})
		})
	})

	const outIdx = MutableRef.make(0)
	forRange(0, rows, row => {
		forRange(0, cols, col => {
			const a = row * Number.increment(cols) + col
			const b = Number.increment(a)
			const c = a + Number.increment(cols)
			indexArray.set([a, c, b, b, c, Number.increment(c)], outIdx.current)
			outIdx.current += 6
		})
	})

	forRange(0, boxVertCount, i => {
		const o = i * 8
		writeLandVertex({
			ao: 0.88,
			index: gridVerts + i,
			nx: extraVerts[o + 3] ?? 0,
			ny: extraVerts[o + 4] ?? 1,
			nz: extraVerts[o + 5] ?? 0,
			rgba: [0.84, 0.74, 0.64],
			sheetBits: 0,
			u: extraVerts[o + 6] ?? 0,
			v: extraVerts[o + 7] ?? 0,
			x: extraVerts[o] ?? 0,
			y: extraVerts[Number.increment(o)] ?? 0,
			z: extraVerts[o + 2] ?? 0
		})
	})

	forRange(0, extraIndices.length, i => {
		indexArray[gridIndices + i] = gridVerts + (extraIndices[i] ?? 0)
	})

	const centerZ = (fromZ + toZ) * 0.5
	const center = Tuple.make(0, testGroundHeight(0, centerZ), centerZ)
	const radius = Math.hypot(halfWidth + 2, (toZ - fromZ) * 0.5 + 4, 12)
	return {
		body: {
			layers: [
				{
					draws: [{c: Option.some(center), count: indexArray.length, far: false, first: 0, r: radius, ring: 0}],
					index: Option.some(indexArray),
					kind: 'land',
					vertex: new Uint8Array(vertexBuffer)
				} satisfies TerrainLayer,
				...(Array.isArrayNonEmpty(pens)
					? [
							{
								draws: [{c: Option.some(center), count: pens.length / 14, far: false, first: 0, r: radius, ring: 0}],
								index: Option.none(),
								kind: 'pen' as const,
								vertex: Float32Array.from(pens)
							}
						]
					: [])
			],
			light: Option.none(),
			mid: center,
			origin: [0, 0, 0],
			seaLevel: 0,
			sheets: [],
			wind: [0.84, 0.54]
		},
		extra: {
			line: Array.makeBy(24, step => {
				const z = fromZ + ((toZ - fromZ) * step) / 23
				return Tuple.make(0, testGroundHeight(0, z), z)
			})
		},
		models: []
	}
}
