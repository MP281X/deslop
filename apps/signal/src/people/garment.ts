// The skin of a figure while it is cut and sewn: corners that hang on one bone or between two, and the paint of each.
import {Array, Function, MutableHashMap, Number, Option, Predicate, Tuple, pipe} from 'effect'

import {Float32BufferAttribute, InstancedBufferGeometry} from 'three'

import {HERE, TAU, X, at, basis, cross, minus, mix, plus, unit, within} from './vectors.ts'
import type {Frame} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// More corners than any figure has.
const ROOM = 8192
const SQUARE: readonly Uv[] = [
	[0, 0],
	[1, 0],
	[1, 1],
	[0, 1]
]
const SIDES = [
	[-1, 1],
	[1, 1],
	[1, -1],
	[-1, -1]
] as const

export type Uv = readonly [u: number, v: number]

// A corner that also follows another bone: how much, and where it lies from that one's joint.
export type Seam =
	| readonly [bone: number, share: number, y: number]
	| readonly [bone: number, share: number, y: number, x: number]

// Which picture of the sheet, and how bright.
export type PaintOptions = {readonly light?: number; readonly tile: number}

export type PolyOptions = PaintOptions & {
	readonly seams?: readonly Option.Option<Seam>[]
	readonly soft?: readonly Vec3[]
	readonly uv?: readonly Uv[]
}

export type BoxOptions = PaintOptions & {readonly frame?: Frame; readonly top?: number}

// One cross section of a limb: its height, how wide and deep, and where its middle lies.
export type Ring =
	| readonly [y: number, wide: number]
	| readonly [y: number, wide: number, deep: number]
	| readonly [y: number, wide: number, deep: number, x: number]
	| readonly [y: number, wide: number, deep: number, x: number, z: number]
	| readonly [y: number, wide: number, deep: number, x: number, z: number, seam: Seam]

function ringPoint(ring: Ring, share: number) {
	const angle = TAU * (share - 0.5)
	return [
		Math.sin(angle) * ring[1] + (ring[3] ?? 0),
		ring[0],
		Math.cos(angle) * (ring[2] ?? ring[1]) + (ring[4] ?? 0)
	] satisfies Vec3
}

function outward(share: number) {
	return [Math.sin(TAU * (share - 0.5)), 0, Math.cos(TAU * (share - 0.5))] satisfies Vec3
}

// A corner of the cloth and where its paint is taken from.
export type Spot = {
	readonly bone: number
	readonly light: number
	readonly tile: number
	readonly u: number
	readonly v: number
	readonly y: number
}

export class Garment {
	corners = 0
	private readonly bones = new Float64Array(ROOM * 3)
	private readonly index = new Uint16Array(ROOM * 3)
	private indices = 0
	private readonly normals = new Float64Array(ROOM * 3)
	private readonly places = new Float64Array(ROOM * 3)
	// The same corner as its second bone sees it.
	private readonly others = new Float64Array(ROOM * 3)
	private readonly tiles = new Float64Array(ROOM * 4)

	poly(bone: number, points: readonly Vec3[], options: PolyOptions) {
		const first = points[0] ?? HERE
		const normal = unit(cross(minus(points[1] ?? HERE, first), minus(points[2] ?? HERE, first)))
		const start = this.corners
		Array.forEach(points, (point, i) => {
			const seam = Option.flatten(Array.get(options.seams ?? [], i))
			const soft = options.soft?.[i]
			const uv = (options.uv ?? SQUARE)[i] ?? [0, 0]
			const corner = this.corners
			this.places.set(point, corner * 3)
			this.normals.set(Predicate.isUndefined(soft) ? normal : unit(mix(normal, soft, 0.549)), corner * 3)
			this.tiles.set([uv[0], uv[1], options.tile, options.light ?? 1], corner * 4)
			this.bones.set(
				Option.match(seam, {onNone: () => [bone, bone, 0], onSome: one => [bone, one[0], one[1]]}),
				corner * 3
			)
			this.others.set(
				Option.match(seam, {
					onNone: () => point,
					onSome: one => [point[0] + (one[3] ?? 0), point[1] + one[2], point[2]] satisfies Vec3
				}),
				corner * 3
			)
			this.corners += 1
		})
		forRange(2, points.length, i => {
			this.index.set([start, Number.decrement(start + i), start + i], this.indices)
			this.indices += 3
		})
	}

	// A limb: rings of different width one over the other, closed at both ends.
	limb(bone: number, rings: Array.NonEmptyReadonlyArray<Ring>, options: PaintOptions & {readonly sides?: number}) {
		const sides = options.sides ?? 9
		const low = Array.headNonEmpty(rings)
		const high = Array.lastNonEmpty(rings)
		const tall = high[0] - low[0]
		pipe(
			rings,
			Array.zip(Array.drop(rings, 1)),
			Array.forEach(pair => {
				const seams = Array.map([pair[0], pair[0], pair[1], pair[1]], ring => Option.fromUndefinedOr(ring[5]))
				const v = (pair[0][0] - low[0]) / tall
				const w = (pair[1][0] - low[0]) / tall
				forRange(0, sides, i => {
					const u = i / sides
					const t = Number.increment(i) / sides
					this.poly(
						bone,
						[ringPoint(pair[0], u), ringPoint(pair[0], t), ringPoint(pair[1], t), ringPoint(pair[1], u)],
						{
							...options,
							seams,
							soft: [outward(u), outward(t), outward(t), outward(u)],
							uv: [
								[u, v],
								[t, v],
								[t, w],
								[u, w]
							]
						}
					)
				})
			})
		)
		const uv = Array.makeBy(
			sides,
			i => [0.5 + 0.421 * Math.sin((i * TAU) / sides), 0.5 + 0.421 * Math.cos((i * TAU) / sides)] satisfies Uv
		)
		function lid(ring: Ring) {
			return Array.makeBy(sides, i => ringPoint(ring, i / sides))
		}
		this.poly(bone, Array.reverse(lid(low)), {...options, uv})
		this.poly(bone, lid(high), {...options, uv})
	}

	box(bone: number, middle: Vec3, size: Vec3, options: BoxOptions) {
		const frame = options.frame ?? at(middle)
		const paint = {light: options.light ?? 1, tile: options.tile}
		function row(y: number, wide: number) {
			return Array.map(SIDES, side =>
				within(frame, size[0] * side[0] * wide * 0.5, size[1] * y * 0.5, size[2] * side[1] * wide * 0.5)
			)
		}
		const low = row(-1, 1)
		const high = row(1, options.top ?? 1)
		pipe(
			Array.zip(low, high),
			Array.zip(
				Array.zip([...Array.drop(low, 1), ...Array.take(low, 1)], [...Array.drop(high, 1), ...Array.take(high, 1)])
			),
			Array.forEach(edges => {
				this.poly(bone, [edges[0][0], edges[1][0], edges[1][1], edges[0][1]], paint)
			})
		)
		this.poly(bone, high, paint)
		this.poly(bone, Array.reverse(low), {...paint, light: paint.light * 0.718})
	}

	// A box from one point to another.
	bar(
		bone: number,
		ends: readonly [Vec3, Vec3],
		size: readonly [wide: number, deep: number],
		options: PaintOptions & {readonly axis?: Vec3; readonly top?: number}
	) {
		const middle = mix(ends[0], ends[1], 0.5)
		const way = minus(ends[1], ends[0])
		this.box(bone, middle, [size[0], Math.hypot(way[0], way[1], way[2]), size[1]], {
			frame: basis(middle, way, options.axis ?? X),
			light: options.light ?? 1,
			tile: options.tile,
			top: options.top ?? 1
		})
	}

	// The rim of a wheel that turns about x.
	wheel(
		bone: number,
		middle: Vec3,
		size: {readonly deep: number; readonly radius: number; readonly wide: number},
		paint: PaintOptions
	) {
		const parts = 14
		const side: Vec3 = [0.5 * size.deep, 0, 0]
		function part(i: number) {
			const angle = (TAU * i) / parts
			const rim: Vec3 = [0, size.radius * Math.cos(angle), size.radius * Math.sin(angle)]
			const inner = plus(middle, plus(rim, unit(rim), -0.5 * size.wide))
			const outer = plus(middle, plus(rim, unit(rim), 0.5 * size.wide))
			return [plus(inner, side), plus(outer, side), minus(outer, side), minus(inner, side)]
		}
		forRange(0, parts, i => {
			const from = part(i)
			const to = part(Number.increment(i))
			forRange(0, 4, k => {
				const next = Number.increment(k) % 4
				this.poly(bone, [from[k] ?? HERE, from[next] ?? HERE, to[next] ?? HERE, to[k] ?? HERE], {
					...paint,
					uv: [
						[0, i / parts],
						[1, i / parts],
						[1, Number.increment(i) / parts],
						[0, Number.increment(i) / parts]
					]
				})
			})
		})
	}

	// Paints corners anew, from the one with number `from` on.
	repaint(from: number, paint: (corner: Spot) => readonly [u: number, v: number, light: number]) {
		forRange(from, this.corners, corner => {
			const tile = corner * 4
			const next = paint({
				bone: this.bones[corner * 3] ?? 0,
				light: this.tiles[tile + 3] ?? 0,
				tile: this.tiles[tile + 2] ?? 0,
				u: this.tiles[tile] ?? 0,
				v: this.tiles[Number.increment(tile)] ?? 0,
				y: this.places[Number.increment(corner * 3)] ?? 0
			})
			this.tiles[tile] = next[0]
			this.tiles[Number.increment(tile)] = next[1]
			this.tiles[tile + 3] = next[2]
		})
	}

	// Corners of one bone at one place share a number.
	private weldOf(i: number) {
		const x = Number.round(1000 * (this.places[i] ?? 0), 0)
		const y = Number.round(1000 * (this.places[Number.increment(i)] ?? 0), 0)
		const z = Number.round(1000 * (this.places[i + 2] ?? 0), 0)
		return (this.bones[i] ?? 0) * 68_719_476_736 + x * 16_777_216 + y * 4096 + z
	}

	// The way the pen pushes a corner. Planes keep their own hard normals, but the ink turns smoothly round a cheek or a plate.
	private pens() {
		const sums = new Float64Array(this.corners * 3)
		const pens = new Float32Array(this.corners * 3)
		const keys = Array.makeBy(this.corners, corner => this.weldOf(corner * 3))
		const welds = MutableHashMap.fromIterable(Array.map(keys, (key, corner) => Tuple.make(key, corner * 3)))
		const owners = Array.map(keys, key => pipe(welds, MutableHashMap.get(key), Option.getOrElse(Function.constant(0))))
		Array.forEach(owners, (owner, corner) => {
			forRange(0, 3, axis => {
				sums[owner + axis] = (sums[owner + axis] ?? 0) + (this.normals[corner * 3 + axis] ?? 0)
			})
		})
		Array.forEach(owners, (owner, corner) => {
			pens.set(unit([sums[owner] ?? 0, sums[Number.increment(owner)] ?? 0, sums[owner + 2] ?? 0]), corner * 3)
		})
		return pens
	}

	finish() {
		const geometry = new InstancedBufferGeometry()
		const give = (name: string, values: Float32Array | Float64Array, size: number) => {
			geometry.setAttribute(name, new Float32BufferAttribute(values.subarray(0, this.corners * size), size))
		}
		give('position', this.places, 3)
		give('other', this.others, 3)
		give('normal', this.normals, 3)
		give('tile', this.tiles, 4)
		give('joints', this.bones, 3)
		give('pen', this.pens(), 3)
		geometry.setIndex(Array.fromIterable(this.index.subarray(0, this.indices)))
		return geometry
	}
}

export type Sewn = ReturnType<Garment['finish']>
