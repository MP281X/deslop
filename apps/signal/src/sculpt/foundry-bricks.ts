// How sheets lie on a surface. Rows of bricks are level all over the town, and run on round every corner.
import {Array, Function, MutableHashMap, Number, Option, Order, Tuple, pipe} from 'effect'

import {WEAR} from './foundry-clay.ts'
import {addTo, nearest, sizeOf} from './foundry-faces.ts'
import {PIECE} from './foundry-mass.ts'
import type {Flat, Lying, Surface} from './foundry-planes.ts'
import {KIND} from './foundry-wear.ts'

import {add, cross, dot, unit} from '#hero/frames.ts'
import {between} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How many metres a sheet covers close by.
const BASES = [
	[WEAR.brick, 5.2],
	[WEAR.kerb, 5.2],
	[WEAR.iron, 2.6],
	[WEAR.rock, 6],
	[WEAR.timber, 2.4]
] as const

// How a sheet lies: along the wall it runs `turn` times as far, from `off` on.
type Run = {readonly off: number; readonly turn: number}
type Lead = Run & {readonly to: number}

// An upright edge of a wall.
type Side = {
	readonly bottom: number
	readonly middle: Vec3
	readonly side: number
	readonly surface: Surface
	readonly top: number
	readonly x: number
}

type Block = {far: number; readonly high: [number, number]; readonly low: [number, number]}

function isWall(surface: Surface) {
	return (
		surface.kind === KIND.sheet &&
		(surface.wear === WEAR.brick || surface.wear === WEAR.rock || surface.wear === WEAR.kerb) &&
		Math.abs(surface.plane.normal[1]) <= 0.7
	)
}

function sideOf(surface: Surface, lying: Lying, index: number) {
	const from = lying.face.places[index] ?? lying.face.places[0]
	const to = lying.face.places[Number.increment(index)] ?? lying.face.places[0]
	const way = add(to, from, -1)
	const long = Math.hypot(...way)
	if (long < 0.12 || Math.abs(way[1]) / long < 0.5) return []
	const middle = between(from, to, 0.5)
	const x = dot(middle, surface.plane.right)
	const side = Math.sign(x - (lying.low[0] + lying.high[0]) / 2)
	return [
		{
			bottom: Number.min(from[1], to[1]),
			middle,
			side: side === 0 ? 1 : side,
			surface,
			top: Number.max(from[1], to[1]),
			x
		} satisfies Side
	]
}

type Corner = {readonly one: Side; readonly other: Side; readonly shared: number}

// Upright edges by where they stand, to find which meet at a corner.
class Sides {
	private readonly cells = MutableHashMap.empty<number, readonly Side[]>()

	private static cell(side: Side) {
		return Tuple.make(nearest(side.middle[0] * 12), nearest(side.middle[2] * 12))
	}

	add(side: Side) {
		const [x, z] = Sides.cell(side)
		addTo(this.cells, x * 100_003 + z, side)
	}

	private static meeting(side: Side, other: Side) {
		const shared = Number.min(other.top, side.top) - Number.max(other.bottom, side.bottom)
		return other.surface !== side.surface &&
			Math.hypot(other.middle[0] - side.middle[0], other.middle[2] - side.middle[2]) < 0.07 &&
			(other.surface.wear === WEAR.rock) === (side.surface.wear === WEAR.rock) &&
			shared > 0.1
			? Option.some({one: other, other: side, shared} satisfies Corner)
			: Option.none()
	}

	met(side: Side) {
		const [x, z] = Sides.cell(side)
		return Array.flatMap(Array.range(0, 8), index =>
			this.cells.pipe(
				MutableHashMap.get(Number.decrement(Number.decrement(x + Math.floor(index / 3)) * 100_003 + z + (index % 3))),
				Option.match({
					onNone: Array.empty<Corner>,
					onSome: Array.flatMap(other => Option.toArray(Sides.meeting(side, other)))
				})
			)
		)
	}
}

// How the bricks of each wall follow from those of the first of its row.
class Runs {
	private readonly leads = MutableHashMap.empty<number, Lead>()

	of(id: number): Lead {
		return this.leads.pipe(
			MutableHashMap.get(id),
			Option.match({
				onNone: () => ({off: 0, to: id, turn: 1}),
				onSome: lead => {
					const up = this.of(lead.to)
					return {off: up.turn * lead.off + up.off, to: up.to, turn: up.turn * lead.turn}
				}
			})
		)
	}

	join(one: Side, other: Side) {
		const a = this.of(one.surface.id)
		const b = this.of(other.surface.id)
		if (a.to === b.to) return
		const turn = -(a.turn * one.side) * (b.turn * other.side)
		const at = a.turn * one.x + a.off
		MutableHashMap.set(this.leads, b.to, {off: at - turn * (b.turn * other.x + b.off), to: a.to, turn})
	}
}

function baseOf(surface: Surface) {
	if (surface.wear === WEAR.road) return surface.lying[0].face.piece === PIECE.yard ? 2.8 : 5.2
	return pipe(
		BASES,
		Array.findFirst(base => base[0] === surface.wear),
		Option.match({onNone: Function.constant(3.4), onSome: base => base[1]})
	)
}

// The farther a surface can only ever be, the larger its bricks: about as large on the screen, so the town stays drawn.
function sizeAt(surface: Surface, far: number) {
	const ends = surface.wear === WEAR.rock ? [14, 34, 70] : [20, 48, 105]
	return baseOf(surface) * 2 ** Array.countBy(ends, end => far >= end)
}

// Boards and beams run along the longest edge of the largest face.
function grainOf(surface: Surface) {
	const places = Array.reduce(surface.lying, surface.lying[0], (best, one) => (one.area > best.area ? one : best)).face
		.places
	const [first, last] = sizeOf(places)
	const to = first > last ? (places[1] ?? places[0]) : Array.lastNonEmpty(places)
	const along = unit(add(to, places[0], -1))
	const lead = Array.reduce(along, 0, (best, value) => (Math.abs(value) > Math.abs(best) ? value : best))
	return {
		across: cross(surface.plane.normal, along),
		along: lead < 0 ? ([-along[0], -along[1], -along[2]] satisfies Vec3) : along
	}
}

export class Bricks {
	private readonly blocks = MutableHashMap.empty<number, Block>()
	private readonly runs = new Runs()

	constructor(surfaces: readonly Surface[]) {
		const walls = Array.filter(surfaces, isWall)
		const sides = new Sides()
		const corners = pipe(
			walls,
			Array.flatMap(wall =>
				Array.flatMap(wall.lying, lying => Array.flatMap(lying.face.places, (_at, index) => sideOf(wall, lying, index)))
			),
			Array.flatMap(side => {
				const met = sides.met(side)
				sides.add(side)
				return met
			}),
			// Those that share most of it first.
			Array.sortWith(corner => corner.shared, Order.flip(Order.Number))
		)
		for (const corner of corners) this.runs.join(corner.one, corner.other)
		for (const wall of walls) {
			const block = this.blockOf(wall)
			block.far = Number.min(block.far, wall.far)
			for (const one of wall.lying) {
				for (const pair of [
					[0, 0],
					[1, 2]
				] as const) {
					block.low[pair[0]] = Number.min(block.low[pair[0]], one.face.middle[pair[1]])
					block.high[pair[0]] = Number.max(block.high[pair[0]], one.face.middle[pair[1]])
				}
			}
		}
	}

	// All walls whose bricks run on from one to the next.
	private blockOf(wall: Surface) {
		const id = this.runs.of(wall.id).to
		return this.blocks.pipe(
			MutableHashMap.get(id),
			Option.getOrElse(() => {
				const block: Block = {far: 9e9, high: [-9e9, -9e9], low: [9e9, 9e9]}
				MutableHashMap.set(this.blocks, id, block)
				return block
			})
		)
	}

	private sizeOf(surface: Surface) {
		return sizeAt(
			surface,
			pipe(
				Option.some(surface),
				Option.filter(isWall),
				Option.map(wall => this.blockOf(wall)),
				Option.filter(block => Math.hypot(block.high[0] - block.low[0], block.high[1] - block.low[1]) < 45),
				Option.match({onNone: () => surface.far, onSome: block => block.far})
			)
		)
	}

	// Where each place of a surface lies on its sheet.
	layerOf(surface: Surface) {
		const size = this.sizeOf(surface)
		const grain = pipe(
			Option.some(surface),
			Option.filter(one => one.wear === WEAR.timber || one.wear === WEAR.iron),
			Option.map(grainOf)
		)
		const run = this.runs.of(surface.id)
		const isFlat = Math.abs(surface.plane.normal[1]) > 0.7
		return (piece: number, at: Vec3) => {
			const whole = piece === PIECE.wheel ? 22 : size
			return Option.match(grain, {
				onNone: () => {
					if (isFlat) return [at[0] / whole, at[2] / whole] satisfies Flat
					return [(run.turn * dot(at, surface.plane.right) + run.off) / whole, -at[1] / whole] satisfies Flat
				},
				onSome: board => [dot(at, board.across) / whole, dot(at, board.along) / whole] satisfies Flat
			})
		}
	}
}
