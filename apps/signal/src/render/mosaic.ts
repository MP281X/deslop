// Thin plates of two tones lying flat become one mosaic of whole stones, each a small shape of its own. The numbers are
// those by which the paving is painted in the shader, so both agree where a stone lies.
import {Array, Filter, Function, MutableRef, Number, Option, Struct, Tuple, pipe} from 'effect'

import {threeOf} from './dice.ts'
import type {BlockModel} from './pack.ts'
import {solidsOf} from './solids.ts'
import type {Solid} from './solids.ts'

import {f32, forRange, larger, leastOf, mostOf, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Stones to a metre.
const SMALL = 9.6
// The words of a piece that hold its three sides.
const SIDES = [0, 1, 2, 4, 5, 6, 8, 9, 10] as const
const NEAR = [-2, -1, 0, 1, 2] as const
// Where a stone's ground can end, in stones from its middle.
const WHOLE: readonly Corner[] = [
	[-1.4, -1.4],
	[1.4, -1.4],
	[1.4, 1.4],
	[-1.4, 1.4]
]
const AROUND = Array.flatMap(NEAR, z => Array.map(NEAR, x => Tuple.make(x, z)))

// What there is where a stone could lie.
export const Cell = {Bare: 0, Dark: 2, Gone: 3, Pale: 1} as const

type Corner = readonly [x: number, z: number]

// `corners` are in stones, around its middle.
export type Stone = {
	readonly at: Vec3
	readonly corners: readonly (readonly [x: number, z: number])[]
	readonly kind: number
	readonly nth: number
	readonly seed: number
	readonly tone: number
}

type Plate = {
	readonly isDark: boolean
	readonly solid: Solid
	readonly x0: number
	readonly x1: number
	readonly z0: number
	readonly z1: number
}

// Plates that touch.
type Floor = {
	readonly plates: readonly Plate[]
	readonly x0: number
	readonly x1: number
	readonly y: number
	readonly z0: number
	readonly z1: number
}

// Where the middle of a stone lies, in stones.
function middleOf(x: number, z: number) {
	const [right, down] = threeOf(x + 777, z + 777)
	return Tuple.make(x + 0.5 + (right - 0.5) * 0.72, z + 0.5 + (down - 0.5) * 0.72)
}

function isTouching(plate: Plate, floor: Floor) {
	return (
		plate.x0 < floor.x1 + 0.1 &&
		plate.x1 > floor.x0 - 0.1 &&
		plate.z0 < floor.z1 + 0.1 &&
		plate.z1 > floor.z0 - 0.1 &&
		Math.abs(plate.solid.at[1] - floor.y) < 0.4
	)
}

// The ground of one stone, cut smaller by its neighbours.
class StoneGround {
	corners: readonly Corner[] = WHOLE

	private next(nth: number) {
		return this.corners[Number.increment(nth) % this.corners.length] ?? [0, 0]
	}

	// Keeps what is nearer to its middle than to another's, which lies that far from it.
	cut(x: number, z: number) {
		const half = (x ** 2 + z ** 2) / 2
		this.corners = Array.flatMap(this.corners, (corner, nth) => {
			const next = this.next(nth)
			const here = corner[0] * x + corner[1] * z - half
			const there = next[0] * x + next[1] * z - half
			const share = here / (here - there)
			return [
				...(here <= 0 ? [corner] : []),
				...(here * there < 0
					? [Tuple.make(corner[0] + (next[0] - corner[0]) * share, corner[1] + (next[1] - corner[1]) * share)]
					: [])
			]
		})
	}

	// There is room for eight corners; the shortest sides go.
	simplify() {
		while (this.corners.length > 8) {
			const sides = Array.map(this.corners, (corner, nth) =>
				Math.hypot(corner[0] - this.next(nth)[0], corner[1] - this.next(nth)[1])
			)
			const short = Array.findFirstIndex(sides, side => side === leastOf(sides))
			this.corners = Array.filter(this.corners, (_, nth) => !Option.contains(short, nth))
		}
	}
}

class FloorPlan {
	private readonly cells: Uint8Array
	private readonly cols: number
	private readonly floor: Floor
	private readonly left: number
	private readonly rows: number
	private readonly top: number

	constructor(floor: Floor) {
		this.floor = floor
		this.left = Math.floor(floor.x0 * SMALL) - 3
		this.top = Math.floor(floor.z0 * SMALL) - 3
		this.cols = Math.ceil(floor.x1 * SMALL) + 3 - this.left
		this.rows = Math.ceil(floor.z1 * SMALL) + 3 - this.top
		this.cells = new Uint8Array(this.cols * this.rows)
		for (const plate of floor.plates) this.lay(plate)
	}

	private lay(plate: Plate) {
		const x0 = larger(0, Number.decrement(Math.floor(plate.x0 * SMALL) - this.left))
		const x1 = smaller(this.cols, Math.ceil(plate.x1 * SMALL) - this.left + 2)
		const z1 = smaller(this.rows, Math.ceil(plate.z1 * SMALL) - this.top + 2)
		forRange(larger(0, Number.decrement(Math.floor(plate.z0 * SMALL) - this.top)), z1, z => {
			forRange(x0, x1, x => {
				const [right, down] = middleOf(x + this.left, z + this.top)
				if (plate.solid.holds([right / SMALL, plate.solid.at[1], down / SMALL], 0.002)) {
					this.cells[z * this.cols + x] = plate.isDark ? Cell.Dark : Cell.Pale
				}
			})
		})
	}

	// At the border some stones are gone, and some strayed out over the slabs.
	private worn(x: number, z: number) {
		const own = this.cells[z * this.cols + x] ?? 0
		const near = Array.flatMap(AROUND, step => {
			const i = x + step[0]
			const j = z + step[1]
			const kind = i < 0 || j < 0 || i >= this.cols || j >= this.rows ? 0 : (this.cells[j * this.cols + i] ?? 0)
			return kind === Cell.Bare ? [] : [kind]
		})
		if (Array.isArrayEmpty(near)) return Cell.Bare
		const [chance] = threeOf(x + this.left + 91, z + this.top + 455)
		if (own === Cell.Bare) return chance < near.length * 0.021 ? (near[Number.decrement(near.length)] ?? 0) : Cell.Gone
		return (near.length < 23 && chance < (23 - near.length) * 0.036) || chance > 0.9965 ? Cell.Gone : own
	}

	private stone(x: number, z: number, kind: number) {
		const middle = middleOf(x, z)
		const ground = new StoneGround()
		for (const step of AROUND) {
			if (step[0] !== 0 || step[1] !== 0) {
				const other = middleOf(x + step[0], z + step[1])
				ground.cut(other[0] - middle[0], other[1] - middle[1])
			}
		}
		ground.simplify()
		const [bright, tone, seed] = threeOf(x + 777, z + 777)
		const shine = bright > 0.88 ? 0.07 : 0
		return {
			at: [middle[0] / SMALL, this.floor.y + 0.004, middle[1] / SMALL],
			corners: ground.corners,
			kind,
			nth: this.floor.plates[0]?.solid.nth ?? 0,
			seed,
			tone: kind === Cell.Pale ? 0.63 + 0.17 * (tone - 0.5) + shine : 0.235 + 0.085 * (tone - 0.5)
		} satisfies Stone
	}

	stones() {
		return pipe(
			this.cells.length,
			Array.makeBy(Function.identity),
			Array.flatMap(cell => {
				const x = cell % this.cols
				const z = Math.floor(cell / this.cols)
				const kind = this.worn(x, z)
				return kind === Cell.Bare ? [] : [this.stone(x + this.left, z + this.top, kind)]
			})
		)
	}
}

// The mosaics of a block.
export class Mosaics {
	private readonly models: readonly BlockModel[]
	private readonly rows: Float32Array

	constructor(rows: Float32Array, models: readonly BlockModel[]) {
		this.rows = rows
		this.models = models
	}

	private plates(chunks: ArrayBuffer) {
		return pipe(
			solidsOf(this.rows, chunks, this.models),
			Array.filter(
				solid => solid.material === 21 && solid.thin < 0.035 && solid.thin >= 1e-5 && Math.abs(solid.upright[1]) > 0.8
			),
			Array.map(solid => {
				const wide = solid.reach[0] - 0.04
				const deep = solid.reach[2] - 0.04
				return {
					isDark: Number.sumAll(this.rows.subarray(solid.nth * 20 + 16, solid.nth * 20 + 19)) < 0.9,
					solid,
					x0: solid.at[0] - wide,
					x1: solid.at[0] + wide,
					z0: solid.at[2] - deep,
					z1: solid.at[2] + deep
				} satisfies Plate
			})
		)
	}

	// The stones of them all; the plates they are made from shrink to nothing.
	lay(chunks: ArrayBuffer) {
		const floors = MutableRef.make<readonly Floor[]>([])
		const plates = this.plates(chunks)
		for (const plate of plates) {
			const [touching, others] = Array.partition(
				floors.current,
				Filter.fromPredicate((floor: Floor) => isTouching(plate, floor))
			)
			floors.current = [
				...others,
				{
					plates: [plate, ...Array.flatMap(touching, Struct.get('plates'))],
					x0: leastOf([plate.x0, ...Array.map(touching, Struct.get('x0'))]),
					x1: mostOf([plate.x1, ...Array.map(touching, Struct.get('x1'))]),
					y: plate.solid.at[1],
					z0: leastOf([plate.z0, ...Array.map(touching, Struct.get('z0'))]),
					z1: mostOf([plate.z1, ...Array.map(touching, Struct.get('z1'))])
				}
			]
		}
		const stones = Array.flatMap(floors.current, floor => new FloorPlan(floor).stones())
		for (const plate of plates) {
			const o = plate.solid.nth * 20
			for (const word of SIDES) this.rows.set([f32(this.rows, o + word) * 1e-5], o + word)
		}
		return stones
	}
}

// The point of the paving's long joints that is nearest to a place, and which way the joint runs there.
export function onJoint(x: number, z: number, turn: number) {
	const c = Math.cos(turn)
	const s = Math.sin(turn)
	const along = c * x - s * z
	const across = Math.floor((s * x + c * z) * 1.72 + 0.5) / 1.72
	return {at: Tuple.make(c * along + s * across, -s * along + c * across), way: Tuple.make(c, -s)}
}
