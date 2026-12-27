// What the knight is made with: grids of painted corners bent over plates and cloth, and the file they end up in. Millimetres, and pixels of the drawn sheet.
import {Array, HashSet, MutableHashMap, Number, Option, Predicate, Schema, Tuple, pipe} from 'effect'

import {OUT, TAU, scaled, direction} from './vectors.ts'

import {add, cross, dot} from '#hero/frames.ts'
import {between, clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const HEAD = 12
const LONG = 18
// How fine the file keeps a place, a direction, a pen's width and a place on the sheet; `#hero/castings.ts` reads it back.
const FINE = {normal: 126, pen: 12, place: 25, uv: 24}
const BLANK = [0, 0] as const

// The places of `#hero/bones.ts`.
export const BONE = {chest: 1, cuffs: [6, 7], hood: 0, left: 8, right: 9, shins: [4, 5], soles: [2, 3]} as const
export const KIND = {
	black: 5,
	bronze: 4,
	cloth: 1,
	glove: 8,
	shadow: 9,
	shine: 6,
	sole: 10,
	steel: 3,
	stone: 2,
	welt: 11
} as const
// Nothing is outlined that is dark or shines by itself.
const UNLINED = HashSet.make<readonly number[]>(KIND.black, KIND.shadow, KIND.shine)

export type Side = typeof Side.Type
// The left of the page and its right.
export const Side = Schema.Literals([-1, 1])

export type Corner = {
	readonly at: Vec3
	// Which way the pen leaves the plate.
	readonly out: Vec3
	readonly uv: readonly [number, number]
}

export type MaterialOptions = {
	readonly bone: number
	// How much a plate breaks at its folds instead of rounding over them.
	readonly hard?: number
	readonly kind: number
	readonly pen?: number
}

export type Spot<Column, Row> = {
	readonly column: Column
	readonly j: number
	readonly row: Row
	// From 0 to 1 across the columns and down the rows.
	readonly u: number
	readonly v: number
}

export type SheetOptions<Column, Row> = MaterialOptions & {
	readonly columns: readonly Column[]
	// Its last column closes on the first.
	readonly isLoop?: boolean
	readonly paint: (spot: Spot<Column, Row>) => Corner
	readonly rows: readonly Row[]
	// How much of the pen's width there is.
	readonly weigh?: (spot: Spot<Column, Row>) => number
}

// Its height, half its width and depth, then how far forward and aside its middle is.
export type Ring = readonly [number, number, number, ...(readonly number[])]

export type Round<Row> = {
	readonly at: Vec3
	readonly dx: number
	readonly dz: number
	readonly out: Vec3
	readonly row: Row
	readonly v: number
}

export type FormOptions<Row> = MaterialOptions & {
	readonly paint?: (round: Round<Row>) => Corner
	// Below 1 its outline goes from round to square.
	readonly power?: number
	readonly rows: readonly Row[]
	readonly sides: number
}

export type TubeOptions = MaterialOptions & {
	readonly axis: Vec3
	readonly paint: (round: {readonly dx: number; readonly dz: number; readonly v: number}) => Corner['uv']
	// Where it goes, and how thick it is there.
	readonly path: readonly (readonly [number, number, number, number])[]
	readonly stretch?: number
}

type Skin = {
	readonly at: Vec3
	readonly bone: number
	readonly kind: number
	readonly normal: Vec3
	readonly pen: Vec3
	readonly uv: Corner['uv']
}

type Face = {readonly corners: readonly [number, number, number]; readonly way: Vec3}

export function signPow(value: number, power: number) {
	return Math.sign(value) * Math.abs(value) ** power
}

// The triangles of a grid, and which way each of its corners looks out of the faces around it.
class Mesh {
	readonly faces: readonly Face[]
	private readonly sums: Float64Array

	constructor(grid: Array.NonEmptyReadonlyArray<Corner>, across: number, down: number) {
		this.faces = pipe(
			Array.makeBy(down * across, index => {
				const a = Math.floor(index / across) * Number.increment(across) + (index % across)
				const b = Number.increment(a)
				const d = b + across
				return [Tuple.make(a, d, b), Tuple.make(b, d, Number.increment(d))]
			}),
			Array.flatten,
			Array.flatMap(corners => {
				const at = (grid[corners[0]] ?? grid[0]).at
				const one = add((grid[corners[1]] ?? grid[0]).at, at, -1)
				const two = add((grid[corners[2]] ?? grid[0]).at, at, -1)
				const way = cross(one, two)
				// Where a grid closes to a point there is no face.
				return Math.sqrt(dot(way, way)) < 1e-5 ? [] : [{corners, way: direction(way)} satisfies Face]
			})
		)
		this.sums = new Float64Array(3 * grid.length)
		for (const face of this.faces) {
			for (const corner of face.corners) this.put(corner, add(this.of(corner), face.way))
		}
	}

	of(corner: number) {
		return [
			this.sums[3 * corner] ?? 0,
			this.sums[Number.increment(3 * corner)] ?? 0,
			this.sums[3 * corner + 2] ?? 0
		] satisfies Vec3
	}

	private put(corner: number, way: Vec3) {
		this.sums.set(way, 3 * corner)
	}

	close(across: number, down: number) {
		forRange(0, Number.increment(down), row => {
			const first = row * Number.increment(across)
			const way = add(this.of(first), this.of(first + across))
			this.put(first, way)
			this.put(first + across, way)
		})
	}
}

function skinOf(corner: Corner & {readonly weight: number}, face: Vec3, way: Vec3, sheet: MaterialOptions) {
	const out = direction(corner.out)
	const smooth = dot(way, out) < 0 ? scaled(way, -1) : way
	// Paper is never even: the pen is a little wider here than there.
	const [x, y, z] = corner.at
	const paper = 0.97 + 0.1 * Math.sin(0.052 * y + 0.025 * z) + 0.055 * Math.cos(0.07 * x - 0.067 * y)
	const flat = dot(smooth, face) < 0 ? scaled(face, -1) : face
	return {
		at: corner.at,
		bone: sheet.bone,
		kind: sheet.kind,
		normal: direction(between(smooth, flat, sheet.hard ?? 0)),
		pen: scaled(out, corner.weight * (sheet.pen ?? 0) * paper),
		uv: corner.uv
	} satisfies Skin
}

export class Clay {
	private edge: readonly number[] = []
	private skin: readonly Skin[] = []

	sheet<Column, Row>(sheet: SheetOptions<Column, Row>) {
		const across = Number.decrement(sheet.columns.length)
		const down = Number.decrement(sheet.rows.length)
		const grid = Array.flatMap(sheet.rows, (row, j) =>
			Array.map(sheet.columns, (column, i) => {
				const spot = {column, j, row, u: i / across, v: j / down}
				return {...sheet.paint(spot), weight: sheet.weigh?.(spot) ?? 1}
			})
		)
		if (!Array.isReadonlyArrayNonEmpty(grid)) return
		const mesh = new Mesh(grid, across, down)
		if (sheet.isLoop === true) mesh.close(across, down)
		const start = this.skin.length
		const corners = Array.flatMap(mesh.faces, face => face.corners)
		this.skin = [
			...this.skin,
			...Array.flatMap(mesh.faces, face =>
				Array.map(face.corners, corner => skinOf(grid[corner] ?? grid[0], face.way, direction(mesh.of(corner)), sheet))
			)
		]
		if ((sheet.pen ?? 0) <= 2.2 || HashSet.has(UNLINED, sheet.kind)) return
		const last = MutableHashMap.fromIterable(Array.map(corners, (corner, index) => Tuple.make(corner, start + index)))
		this.outline(across, down, corner => MutableHashMap.get(last, corner))
	}

	// The outline is drawn on every other column and row: a coarser hull behind the skin.
	private outline(across: number, down: number, placed: (corner: number) => Option.Option<number>) {
		const wide = across > 6 ? 2 : 1
		const high = down >= 3 ? 2 : 1
		const triangles = Array.flatMap(Array.range(0, Number.decrement(Math.ceil(down / high))), j => {
			const top = j * high * Number.increment(across)
			const bottom = Number.min(j * high + high, down) * Number.increment(across)
			return Array.flatMap(Array.range(0, Number.decrement(Math.ceil(across / wide))), i => {
				const left = i * wide
				const right = Number.min(left + wide, across)
				return [
					Tuple.make(top + left, bottom + left, top + right),
					Tuple.make(top + right, bottom + left, bottom + right)
				]
			})
		})
		this.edge = [
			...this.edge,
			...Array.flatMap(triangles, one =>
				Option.match(Option.all([placed(one[0]), placed(one[1]), placed(one[2])]), {
					onNone: () => [],
					onSome: corners => this.turned(corners)
				})
			)
		]
	}

	// Plates mirror and curl, so a triangle of the outline is turned to look where its pens point.
	private turned(corners: readonly [number, number, number]) {
		const [a, b, d] = [this.skin[corners[0]], this.skin[corners[1]], this.skin[corners[2]]]
		if (Predicate.isUndefined(a) || Predicate.isUndefined(b) || Predicate.isUndefined(d)) return []
		return dot(cross(add(b.at, a.at, -1), add(d.at, a.at, -1)), add(a.pen, add(b.pen, d.pen))) < 0
			? [corners[0], corners[2], corners[1]]
			: corners
	}

	// Rings around an upright, from the top down.
	form<const Row extends Ring>(form: FormOptions<Row>) {
		const last = Number.decrement(form.rows.length)
		const paint = form.paint ?? ((round: Round<Row>) => ({at: round.at, out: round.out, uv: BLANK}))
		this.sheet({
			...form,
			columns: Array.range(0, form.sides),
			isLoop: true,
			paint: spot => {
				const angle = TAU * (spot.u - 0.5)
				const dx = signPow(Math.sin(angle), form.power ?? 1)
				const dz = signPow(Math.cos(angle), form.power ?? 1)
				const lid = spot.j === 0 ? 0.72 : 0
				return paint({
					at: [(spot.row[4] ?? 0) + spot.row[1] * dx, spot.row[0], (spot.row[3] ?? 0) + spot.row[2] * dz],
					dx,
					dz,
					out: [dx, spot.j === last ? -0.72 : lid, dz],
					row: spot.row,
					v: spot.v
				})
			}
		})
	}

	// A finger along a path.
	tube(tube: TubeOptions) {
		const places = Array.map(tube.path, step => Tuple.make(step[0], step[1], step[2]))
		const last = Number.decrement(places.length)
		this.sheet({
			...tube,
			columns: Array.range(0, 8),
			hard: 0.23,
			isLoop: true,
			paint: spot => {
				const at = places[spot.j] ?? OUT
				const up = direction(
					add(
						places[Number.max(0, Number.decrement(spot.j))] ?? at,
						places[Number.min(last, Number.increment(spot.j))] ?? at,
						-1
					)
				)
				const right = direction(cross(up, tube.axis))
				const angle = (spot.u - 0.5) * TAU
				const dx = Math.sin(angle)
				const dz = Math.cos(angle)
				const out = add(scaled(right, dx), cross(right, up), dz * (tube.stretch ?? 1))
				const lid = spot.j === 0 ? 0.98 : 0
				return {
					at: add(at, out, spot.row[3]),
					out: add(out, up, spot.j === last ? -0.98 : lid),
					uv: tube.paint({dx, dz, v: spot.v})
				}
			},
			rows: tube.path
		})
	}

	// Takes in what another has made as a glass shows it, front to back, and a little shorter.
	reflect(other: Clay) {
		const start = this.skin.length
		this.skin = [
			...this.skin,
			...Array.map(other.skin, one => ({
				...one,
				at: Tuple.make(one.at[0], one.at[1] * 0.938 + 2.6, -one.at[2]),
				normal: Tuple.make(one.normal[0], one.normal[1], -one.normal[2]),
				pen: Tuple.make(one.pen[0], one.pen[1], -one.pen[2])
			}))
		]
		this.edge = [
			...this.edge,
			...pipe(
				other.edge,
				Array.chunksOf(3),
				Array.flatMap(one => [one[0], one[2] ?? 0, one[1] ?? 0]),
				Array.map(corner => corner + start)
			)
		]
	}

	// Three counts, each different corner once, then the triangles of the skin and of the outline.
	pack() {
		const known = MutableHashMap.empty<string, number>()
		const table = new Uint8Array(this.skin.length * LONG)
		const drawn = Array.map(this.skin, one => {
			const long = new Uint8Array(LONG)
			const view = new DataView(long.buffer)
			forRange(0, 3, axis => {
				view.setInt16(2 * axis, Number.round((one.at[axis] ?? 0) * FINE.place, 0), true)
				view.setInt8(6 + axis, Number.round((one.normal[axis] ?? 0) * FINE.normal, 0))
				view.setInt8(9 + axis, Number.round((one.pen[axis] ?? 0) * FINE.pen, 0))
			})
			view.setUint16(12, Number.round(one.uv[0] * FINE.uv, 0), true)
			view.setUint16(14, Number.round(one.uv[1] * FINE.uv, 0), true)
			view.setUint8(16, one.bone)
			view.setUint8(17, one.kind)
			const name = long.toHex()
			const index = pipe(
				known,
				MutableHashMap.get(name),
				Option.getOrElse(() => MutableHashMap.size(known))
			)
			MutableHashMap.set(known, name, index)
			table.set(long, index * LONG)
			return index
		})
		const count = MutableHashMap.size(known)
		const start = HEAD + count * LONG
		const file = new Uint8Array(start + 2 * (drawn.length + this.edge.length))
		file.set(new Uint8Array(new Uint32Array([count, drawn.length, this.edge.length]).buffer))
		file.set(table.subarray(0, count * LONG), HEAD)
		const lined = Array.map(this.edge, corner => drawn[corner] ?? 0)
		file.set(new Uint8Array(new Uint16Array([...drawn, ...lined]).buffer), start)
		return file
	}
}

// Straight from point to point.
export function along(points: Array.NonEmptyReadonlyArray<Vec3>, share: number) {
	const last = Number.decrement(points.length)
	const way = clamp(share) * last
	const from = Number.min(Number.decrement(last), Math.floor(way))
	return between(points[from] ?? points[0], points[Number.increment(from)] ?? points[0], way - from)
}

// A smooth line through all points.
export function silk(points: Array.NonEmptyReadonlyArray<Vec3>, share: number) {
	const last = Number.decrement(points.length)
	const way = clamp(share) * last
	const from = Number.min(Number.decrement(last), Math.floor(way))
	const by = way - from
	const before = points[Number.max(Number.decrement(from), 0)] ?? points[0]
	const here = points[from] ?? points[0]
	const next = points[Number.increment(from)] ?? points[0]
	const after = points[Number.min(last, from + 2)] ?? points[0]
	function blended(axis: number) {
		const value = here[axis] ?? 0
		const l = before[axis] ?? 0
		const q = next[axis] ?? 0
		const r = after[axis] ?? 0
		return value + 0.5 * by * (q - l + by * (2 * l - 5 * value + 4 * q - r + by * (3 * (value - q) + r - l)))
	}
	return [blended(0), blended(1), blended(2)] satisfies Vec3
}
