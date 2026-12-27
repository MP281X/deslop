// The faces as the page draws them: each with corners of its own, cut finer where a painting is unrolled along the road.
import {Array, Number, Option} from 'effect'

import type {Bricks} from './foundry-bricks.ts'
import {NO_EDGE, endsOf, nearest} from './foundry-faces.ts'
import type {Edges} from './foundry-faces.ts'
import type {Line} from './foundry-line.ts'
import {PIECE} from './foundry-mass.ts'
import type {Mass} from './foundry-mass.ts'
import type {LightNet} from './foundry-net.ts'
import {isInside} from './foundry-planes.ts'
import type {Flat, Lying, Surface} from './foundry-planes.ts'
import {KIND, isBurning, isRoad, paintSpot, pictureOf} from './foundry-wear.ts'
import type {Worn} from './foundry-wear.ts'
import {Numbers} from './numbers.ts'
import {distance} from './vectors.ts'

import {clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// A painting that is unrolled along the road is cut into pieces about so many metres long.
const STEP = 1.1

export type Corner = {
	readonly at: Vec3
	// Its picture, its kind, what it is made of and whether it burns.
	readonly how: readonly [number, number, number, number]
	readonly light: Flat
	readonly normal: Vec3
	readonly rims: readonly number[]
	readonly spot: Flat
}

export class Skin {
	readonly how = new Numbers()
	readonly lights = new Numbers()
	readonly normals = new Numbers()
	readonly places = new Numbers()
	readonly rims = new Numbers()
	readonly spots = new Numbers()
	// What stands, what turns and what hangs.
	readonly triangles = [new Numbers(), new Numbers(), new Numbers()] as const

	get count() {
		return this.places.length / 3
	}

	put(corner: Corner) {
		const first = this.count
		this.places.add(...corner.at)
		this.normals.add(...corner.normal)
		this.spots.add(...corner.spot)
		this.how.add(...corner.how)
		this.rims.add(...corner.rims)
		this.lights.add(...corner.light)
		return first
	}
}

export const NO_LIGHT: Flat = [-1, -1]

// Whether an edge runs inside its surface: other faces of its plane lie beyond it.
function isSeam(lying: Lying, surface: Surface, index: number) {
	const from = lying.outline[index] ?? lying.outline[0]
	const to = lying.outline[Number.increment(index)] ?? lying.outline[0]
	const wide = to[0] - from[0]
	const high = to[1] - from[1]
	const long = Math.hypot(wide, high)
	if (long < 0.05) return true
	const side =
		((lying.low[0] + lying.high[0]) / 2 - from[0]) * (-high / long) +
			((lying.low[1] + lying.high[1]) / 2 - from[1]) * (wide / long) >
		0
			? -0.02
			: 0.02
	return (
		Array.countBy([0.17, 0.5, 0.83], share => {
			const x = from[0] + wide * share + (-high / long) * side
			const y = from[1] + high * share + (wide / long) * side
			return Array.some(surface.plane.close(x, y), one => one !== lying && isInside(one.outline, x, y, 0.002))
		}) > 1
	)
}

// How much each corner of a face counts at a place on it.
type Share = readonly number[]

function mixed(shares: Share, values: readonly (readonly number[])[], index: number) {
	return Number.sumAll(Array.map(values, (value, corner) => (value[index] ?? 0) * (shares[corner] ?? 0)))
}

export type Cutting = {
	readonly edges: Edges
	readonly fires: readonly Vec3[]
	readonly line: Line
	readonly net: LightNet
	readonly solid: Mass
}

function partsOf(face: Worn, long: number) {
	return Option.exists(face.paint, isRoad) ? clamp(nearest(long / STEP + 0.2), 1, 24) : 1
}

// Shares of its corners for every new corner of a face, and the triangles between those.
function gridOf(count: number, wide: number, high: number) {
	if (count === 4) {
		return {
			shares: Array.flatMap(Array.range(0, high), row =>
				Array.map(Array.range(0, wide), column => {
					const x = column / wide
					const y = row / high
					return [(1 - x) * (1 - y), x * (1 - y), x * y, (1 - x) * y] satisfies Share
				})
			),
			triangles: Array.flatMap(Array.range(0, Number.decrement(high)), row =>
				Array.flatMap(Array.range(0, Number.decrement(wide)), column => {
					const first = row * Number.increment(wide) + column
					const next = Number.increment(first + wide)
					return [first, Number.increment(first), Number.increment(next), first, Number.increment(next), next]
				})
			)
		}
	}
	return {
		shares: Array.flatMap(Array.range(0, wide), row =>
			Array.map(
				Array.range(0, wide - row),
				column => [1 - (column + row) / wide, column / wide, row / wide] satisfies Share
			)
		),
		triangles: Array.flatMap(Array.range(0, Number.decrement(wide)), row =>
			Array.flatMap(Array.range(0, Number.decrement(wide - row)), column => {
				const first = row * Number.increment(wide) - (row * Number.decrement(row)) / 2 + column
				const next = Number.increment(first + wide) - row
				return [
					first,
					Number.increment(first),
					next,
					...(column + row < Number.decrement(wide) ? [Number.increment(first), Number.increment(next), next] : [])
				]
			})
		)
	}
}

function cutsOf(face: Worn) {
	const [a, b, c, d] = endsOf(face.places)
	const isFour = face.places.length === 4
	return gridOf(
		face.places.length,
		partsOf(face, Number.max(distance(a, b), isFour ? distance(d, c) : distance(a, c))),
		partsOf(face, Number.max(distance(a, d), distance(b, c)))
	)
}

function listOf(piece: number) {
	if (piece === PIECE.wheel) return 1
	return piece === PIECE.hoist ? 2 : 0
}

export class Cutter {
	readonly skin = new Skin()
	private readonly tools: Cutting

	constructor(tools: Cutting) {
		this.tools = tools
	}

	private rimsOf(surface: Surface, lying: Lying) {
		const seams = Array.map(lying.outline, (_corner, index) => isSeam(lying, surface, index))
		return Array.map(this.tools.edges.rims(lying.face), row =>
			Array.map(row, (far, index) => (seams[index] === true ? NO_EDGE : far))
		)
	}

	// Where a place on a face without a painting of its own lies on its picture.
	private spotOf(face: Worn, at: Vec3, shares: Share, layer: ReturnType<Bricks['layerOf']>) {
		if (face.kind === KIND.plate) {
			const own = Array.map(face.corners, corner => [
				this.tools.solid.value(corner, 7),
				1 - this.tools.solid.value(corner, 8)
			])
			return [mixed(shares, own, 0), mixed(shares, own, 1)] satisfies Flat
		}
		if (face.kind === KIND.river) return [at[0] / 24, at[2] / 24] satisfies Flat
		if (face.kind !== KIND.glow) return layer(face.piece, at)
		if (Math.abs(face.normal[1]) > 0.7) return [at[0] / 2.4, at[2] / 2.4] satisfies Flat
		return [(at[0] * 0.9 + at[2] * 0.4) / 2.4, -at[1] / 4.3] satisfies Flat
	}

	cut(surface: Surface, lying: Lying, layer: ReturnType<Bricks['layerOf']>) {
		const found = cutsOf(lying.face)
		const rims = this.rimsOf(surface, lying)
		const how = [
			pictureOf(lying.face, this.tools.fires),
			lying.face.kind,
			lying.face.wear > 15 ? 0 : lying.face.wear,
			isBurning(lying.face) ? 1 : 0
		] as const
		const made = Array.map(found.shares, shares => {
			const at: Vec3 = [
				mixed(shares, lying.face.places, 0),
				mixed(shares, lying.face.places, 1),
				mixed(shares, lying.face.places, 2)
			]
			return {
				at,
				how,
				light: Option.getOrElse(this.tools.net.spotOf(lying.face.triangle, at), () => NO_LIGHT),
				normal: lying.face.normal,
				rims: Array.makeBy(4, index => mixed(shares, rims, index)),
				spot: Option.match(lying.face.paint, {
					onNone: () => this.spotOf(lying.face, at, shares, layer),
					onSome: paint => paintSpot(this.tools.line, paint, at)
				})
			} satisfies Corner
		})
		// Sheets repeat, so every face may count from nought.
		const isSheet = lying.face.kind === KIND.sheet || lying.face.kind === KIND.glow
		const [across, over] = Array.map([0, 1] as const, axis =>
			isSheet ? nearest(Number.sumAll(Array.map(made, corner => corner.spot[axis])) / made.length) : 0
		)
		const first = this.skin.count
		for (const corner of made) {
			this.skin.put({...corner, spot: [corner.spot[0] - across, corner.spot[1] - (over ?? 0)]})
		}
		this.skin.triangles[listOf(lying.face.piece)].add(...Array.map(found.triangles, corner => first + corner))
	}
}
