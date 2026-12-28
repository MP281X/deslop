// What stands still as whole bodies: their flat faces, the edges between two of them, and which body fills a point.
import {Array, MutableHashMap, Number, Option, Order, Predicate, Struct, Tuple, pipe} from 'effect'

import type {BlockModel} from './pack.ts'
import {apart, cross, dot, minus, moved, scaled, unit} from './triple.ts'

import {atNum, forRange, leastOf} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Metres to the side of a cell in which bodies are looked up.
const CELL = 3
// Metres; what is thinner is a sheet: cloth, a sign, a layer of paint.
const SHEET = 0.07

// Which shapes these are among the models.
export const Shape = {Box: 0, Drum: 1, Wedge: 4} as const

export type Face = {readonly corners: readonly Vec3[]; readonly far: number; readonly normal: Vec3}

// Its two ends, and the numbers of the faces that meet there.
export type HullEdge = readonly [from: Vec3, to: Vec3, one: number, two: number]

type WideFace = {readonly corners: Vec3[]; readonly far: number; readonly normal: Vec3}

function hasCorner(corners: readonly Vec3[], corner: Vec3) {
	return Array.some(corners, one => apart(one, corner) < 1e-4)
}

// The flat faces of a shape, and the edges between two of them.
export class Hull {
	readonly edges: readonly HullEdge[]
	readonly faces: readonly Face[]
	private readonly made = Array.empty<WideFace>()

	constructor(model: BlockModel) {
		forRange(0, model.i.length / 3, triangle => {
			const corners = Array.map([0, 1, 2], corner => {
				const at = atNum(model.i, triangle * 3 + corner) * 8
				return Tuple.make(atNum(model.v, at), atNum(model.v, Number.increment(at)), atNum(model.v, at + 2))
			})
			this.add(corners)
		})
		this.faces = this.made
		this.edges = Array.flatMap(this.faces, (one, nth) =>
			pipe(
				this.faces,
				Array.map((two, other) => {
					const [from, to, ...more] =
						other > nth ? Array.filter(one.corners, corner => hasCorner(two.corners, corner)) : []
					return Predicate.isNotUndefined(from) && Predicate.isNotUndefined(to) && Array.isReadonlyArrayEmpty(more)
						? Option.some(Tuple.make(from, to, nth, other))
						: Option.none()
				}),
				Array.getSomes
			)
		)
	}

	private add(corners: readonly Vec3[]) {
		const [a = [0, 0, 0], b = a, c = a] = corners
		const across = cross(minus(b, a), minus(c, a))
		if (Math.hypot(...across) < 1e-7) return
		const normal = unit(dot(across, a) < 0 ? scaled(across, -1) : across)
		const far = dot(normal, a)
		const face = pipe(
			this.made,
			Array.findFirst(one => dot(one.normal, normal) > 0.999 && Math.abs(one.far - far) < 1e-3),
			Option.getOrElse(() => {
				const made: WideFace = {corners: [], far, normal}
				this.made[this.made.length] = made
				return made
			})
		)
		for (const corner of corners) {
			if (!hasCorner(face.corners, corner)) face.corners[face.corners.length] = corner
		}
	}
}

export class Solid {
	readonly at: Vec3
	readonly axes: readonly [Vec3, Vec3, Vec3]
	readonly hull: Hull
	readonly isWhole: boolean
	readonly material: number
	readonly mesh: number
	readonly nth: number
	// Half of the room it takes along the three ways of the world.
	readonly reach: Vec3
	readonly sizes: Vec3
	readonly thin: number
	// Which way its thinnest side looks.
	readonly upright: Vec3
	private readonly back: readonly [Vec3, Vec3, Vec3]

	constructor(rows: Float32Array, nth: number, mesh: number, hull: Hull) {
		const o = nth * 20
		const x: Vec3 = [atNum(rows, o), atNum(rows, Number.increment(o)), atNum(rows, o + 2)]
		const y: Vec3 = [atNum(rows, o + 4), atNum(rows, o + 5), atNum(rows, o + 6)]
		const z: Vec3 = [atNum(rows, o + 8), atNum(rows, o + 9), atNum(rows, o + 10)]
		const room = dot(x, cross(y, z))
		this.nth = nth
		this.mesh = mesh
		this.hull = hull
		this.material = Math.trunc(atNum(rows, o + 3))
		this.at = [atNum(rows, o + 12), atNum(rows, o + 13), atNum(rows, o + 14)]
		this.axes = [x, y, z]
		this.isWhole = Math.abs(room) >= 1e-9
		this.back = [scaled(cross(y, z), 1 / room), scaled(cross(z, x), 1 / room), scaled(cross(x, y), 1 / room)]
		this.sizes = [Math.hypot(...x), Math.hypot(...y), Math.hypot(...z)]
		this.thin = leastOf(this.sizes)
		const flat = this.sizes[1] === this.thin ? y : z
		this.upright = unit(this.sizes[0] === this.thin ? x : flat)
		this.reach = [
			(Math.abs(x[0]) + Math.abs(y[0]) + Math.abs(z[0])) / 2 + 0.04,
			(Math.abs(x[1]) + Math.abs(y[1]) + Math.abs(z[1])) / 2 + 0.04,
			(Math.abs(x[2]) + Math.abs(y[2]) + Math.abs(z[2])) / 2 + 0.04
		]
	}

	// A point of its shape, in the world.
	place(point: Vec3) {
		const [x, y, z] = this.axes
		return [
			this.at[0] + x[0] * point[0] + y[0] * point[1] + z[0] * point[2],
			this.at[1] + x[1] * point[0] + y[1] * point[1] + z[1] * point[2],
			this.at[2] + x[2] * point[0] + y[2] * point[1] + z[2] * point[2]
		] satisfies Vec3
	}

	// Which way a side of its shape looks in the world.
	turn(normal: Vec3) {
		const [x, y, z] = this.back
		return unit([
			x[0] * normal[0] + y[0] * normal[1] + z[0] * normal[2],
			x[1] * normal[0] + y[1] * normal[1] + z[1] * normal[2],
			x[2] * normal[0] + y[2] * normal[1] + z[2] * normal[2]
		])
	}

	// Whether that point of the world lies in it, or no more than `skin` out of it, in parts of its size.
	holds(point: Vec3, skin = 0) {
		const off = minus(point, this.at)
		if (Math.abs(off[0]) > this.reach[0] || Math.abs(off[1]) > this.reach[1] || Math.abs(off[2]) > this.reach[2]) {
			return false
		}
		const x = dot(this.back[0], off)
		const y = dot(this.back[1], off)
		const z = dot(this.back[2], off)
		if (this.mesh === Shape.Drum) return x * x + z * z < 0.25 && Math.abs(y) <= 0.5
		if (this.mesh === Shape.Box) {
			return Math.abs(x) <= 0.5 + skin && Math.abs(y) <= 0.5 + skin && Math.abs(z) <= 0.5 + skin
		}
		for (const face of this.hull.faces) {
			if (face.normal[0] * x + face.normal[1] * y + face.normal[2] * z > face.far + skin) return false
		}
		return true
	}
}

// Adds one to those kept under a key.
export function listAt<A>(lists: MutableHashMap.MutableHashMap<number, A[]>, key: number, one: A) {
	const list = pipe(
		lists,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			const made = Array.empty<A>()
			MutableHashMap.set(lists, key, made)
			return made
		})
	)
	list[list.length] = one
}

function cellOf(x: number, y: number, z: number) {
	return (x + 2048) * 16_777_216 + (y + 2048) * 4096 + z + 2048
}

function cellNumbers(point: Vec3) {
	return Tuple.make(Math.floor(point[0] / CELL), Math.floor(point[1] / CELL), Math.floor(point[2] / CELL))
}

function filling(cells: MutableHashMap.MutableHashMap<number, Solid[]>, point: Vec3, but: Solid) {
	return pipe(
		cells,
		MutableHashMap.get(cellOf(...cellNumbers(point))),
		Option.flatMap(Array.findFirst(solid => solid !== but && solid.holds(point)))
	)
}

// Finds what fills a point.
export class SolidGrid {
	private readonly sheets = MutableHashMap.empty<number, Solid[]>()
	private readonly thick = MutableHashMap.empty<number, Solid[]>()

	add(solid: Solid) {
		const cells = solid.thin < SHEET ? this.sheets : this.thick
		const low = cellNumbers(minus(solid.at, solid.reach))
		const high = cellNumbers(moved(solid.at, solid.reach, 1))
		forRange(low[0], Number.increment(high[0]), x => {
			forRange(low[1], Number.increment(high[1]), y => {
				forRange(low[2], Number.increment(high[2]), z => {
					listAt(cells, cellOf(x, y, z), solid)
				})
			})
		})
	}

	// The body, other than `but`, that fills a point.
	bodyAt(point: Vec3, but: Solid) {
		return filling(this.thick, point, but)
	}

	sheetAt(point: Vec3, but: Solid) {
		return filling(this.sheets, point, but)
	}
}

// All bodies of a block. A drum is known without its faces; the shapes that are none of the three are no bodies here.
export function solidsOf(rows: Float32Array, chunks: ArrayBuffer, models: readonly BlockModel[]) {
	const hulls = Array.map(models, (model, mesh) =>
		mesh === Shape.Drum || mesh === Shape.Box || mesh === Shape.Wedge ? Option.some(new Hull(model)) : Option.none()
	)
	const runs = new Uint32Array(chunks)
	return pipe(
		runs.length / 8,
		Array.makeBy(run => {
			const first = atNum(runs, run * 8 + 5)
			const mesh = atNum(runs, run * 8 + 4)
			return Option.match(Option.flatten(Array.get(hulls, mesh)), {
				onNone: () => [],
				onSome: hull => Array.makeBy(atNum(runs, run * 8 + 6), nth => new Solid(rows, first + nth, mesh, hull))
			})
		}),
		Array.flatten,
		Array.sortWith(Struct.get('nth'), Order.Number)
	)
}
