// Parts made in metres of their own and set down turned, scaled and moved: houses, gates, cranes and the stones of the road.
import {Number, Option, Predicate, Tuple} from 'effect'

import {WEAR, WHOLE} from './foundry-clay.ts'
import type {Clay, Corners, Rounded, Spots} from './foundry-clay.ts'
import {OUT, frame, scaled, toward} from './vectors.ts'

import {UP, add, cross, unit} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const ARCH_TOP = 5.7

export type SpotOptions = {
	readonly at: Vec3
	// Whatever would stand higher than its arch is pressed down.
	readonly isCompact?: boolean
	readonly scale?: number
	readonly yaw?: number
}

export type BoxOptions = {readonly cap?: number; readonly taper?: number; readonly yaw?: number}

export type DrumOptions = {
	// What closes both ends, if anything does.
	readonly cap?: Option.Option<number>
	readonly end: number
	// The rows of its picture it is wrapped in.
	readonly rows?: readonly [number, number]
	readonly sides?: number
	readonly start: number
}

export type RingOptions = {
	readonly across: Vec3
	readonly deep: number
	readonly over: Vec3
	readonly parts?: number
	readonly thick: number
	// How far round it goes.
	readonly to?: number
}

function ringOf(at: Vec3, x: Vec3, y: Vec3) {
	const corners = [
		add(add(at, x, -1), y),
		add(add(at, x), y),
		add(add(at, x), y, -1),
		add(add(at, x, -1), y, -1)
	] as const
	return (index: number) => corners[index % 4] ?? at
}

export function patch(left: number, top: number, right: number, bottom: number) {
	return [
		[left, top],
		[right, top],
		[right, bottom],
		[left, bottom]
	] satisfies Spots
}

export function moved(at: Vec3, x: number, y = 0, z = 0) {
	return [at[0] + x, at[1] + y, at[2] + z] satisfies Vec3
}

// Which way is right for somebody turned by `yaw`.
export function sideways(yaw: number) {
	return [Math.cos(yaw), 0, -Math.sin(yaw)] satisfies Vec3
}

function onDisk(turn: number) {
	return Tuple.make(0.5 + 0.482 * Math.cos(turn * 2 * Math.PI), 0.5 + 0.482 * Math.sin(turn * 2 * Math.PI))
}

export class Kit {
	private readonly clay: Clay
	private readonly normal: (x: number, y: number, z: number) => Vec3
	private readonly spot: Required<SpotOptions>

	constructor(clay: Clay, spot: SpotOptions, turned: number = spot.yaw ?? 0) {
		this.clay = clay
		this.spot = {at: spot.at, isCompact: spot.isCompact ?? false, scale: spot.scale ?? 1, yaw: spot.yaw ?? 0}
		this.normal = frame([0, 0, 0], turned)
	}

	place(at: Vec3) {
		const height = this.spot.isCompact && at[1] > ARCH_TOP ? ARCH_TOP + (at[1] - ARCH_TOP) * 0.4 : at[1]
		const cos = Math.cos(this.spot.yaw)
		const sin = Math.sin(this.spot.yaw)
		return [
			this.spot.at[0] + this.spot.scale * (at[0] * cos + at[2] * sin),
			this.spot.at[1] + this.spot.scale * height,
			this.spot.at[2] + this.spot.scale * (at[2] * cos - at[0] * sin)
		] satisfies Vec3
	}

	face(corners: Corners, wear: number, spots: Spots = WHOLE) {
		const normal = this.normal(...unit(cross(add(corners[1], corners[0], -1), add(corners[2], corners[0], -1))))
		const stone = Math.abs(normal[1]) < 0.3 ? WEAR.brick : WEAR.rock
		const own = wear === WEAR.footing ? stone : wear
		const [a, b, c, d] = corners
		const placed = [this.place(a), this.place(b), this.place(c)] as const
		this.clay.put(Predicate.isUndefined(d) ? placed : [...placed, this.place(d)], normal, own, spots)
	}

	// Walls between two rings that go around counterclockwise as seen from outside, and what closes them.
	sides(count: number, low: Rounded, high: Rounded, wear: number, cap: Option.Option<number> = Option.some(wear)) {
		forRange(0, count, index => {
			const next = Number.increment(index) % count
			this.face([low(index), low(next), high(next), high(index)], wear)
		})
		for (const lid of Option.toArray(cap)) {
			this.face([high(3), high(2), high(1), high(0)], lid)
			this.face([low(0), low(1), low(2), low(3)], lid)
		}
	}

	box(at: Vec3, size: Vec3, wear: number, options: BoxOptions = {}) {
		const spot = frame(at, options.yaw ?? 0)
		function ring(share: number, y: number) {
			const x = size[0] * share
			const z = size[2] * share
			const corners = [spot(-x, y, z), spot(x, y, z), spot(x, y, -z), spot(-x, y, -z)] as const
			return (index: number) => corners[index % 4] ?? at
		}
		this.sides(
			4,
			ring(0.5, -0.5 * size[1]),
			ring(0.5 * (options.taper ?? 1), 0.5 * size[1]),
			wear,
			Option.some(options.cap ?? wear)
		)
	}

	plate(
		at: Vec3,
		width: number,
		height: number,
		wear: number,
		options: {readonly spots?: Spots; readonly yaw?: number} = {}
	) {
		const spot = frame(at, options.yaw ?? 0)
		this.face(
			[spot(-width * 0.5), spot(width * 0.5), spot(width * 0.5, height), spot(-width * 0.5, height)],
			wear,
			options.spots
		)
	}

	beam(from: Vec3, to: Vec3, width: number, deep: number, wear: number, upright: Vec3 = UP) {
		const along = toward(from, to)
		const across = cross(upright, along)
		const x = scaled(unit(Math.hypot(...across) < 0.0001 ? cross(OUT, along) : across), width * 0.5)
		const y = scaled(unit(cross(along, x)), deep * 0.5)
		this.sides(4, ringOf(to, x, y), ringOf(from, x, y), wear)
	}

	drum(from: Vec3, to: Vec3, wear: number, drum: DrumOptions) {
		const sides = drum.sides ?? 12
		const rows = drum.rows ?? [0, 1]
		const along = toward(from, to)
		const across = unit(cross(Math.abs(along[1]) > 0.85 ? OUT : UP, along))
		const over = cross(across, along)
		const cap = drum.cap ?? Option.some(wear)
		function ring(at: Vec3, radius: number) {
			return (index: number) => {
				const turn = (index * 2 * Math.PI) / sides
				return add(add(at, across, radius * Math.sin(turn)), over, radius * Math.cos(turn))
			}
		}
		const low = ring(from, drum.start)
		const high = ring(to, drum.end)
		forRange(0, sides, index => {
			const next = Number.increment(index)
			this.face(
				[low(index), low(next), high(next), high(index)],
				wear,
				patch(index / sides, rows[0], next / sides, rows[1])
			)
			for (const lid of Option.toArray(cap)) {
				this.wedge([from, low(next), low(index)], lid, [next / sides, index / sides])
				this.wedge([to, high(index), high(next)], lid, [index / sides, next / sides])
			}
		})
	}

	// One slice of a painted disk.
	private wedge(corners: Corners, wear: number, turns: readonly [number, number]) {
		this.face(corners, wear, [[0.5, 0.5], onDisk(turns[0]), onDisk(turns[1]), [0, 0]])
	}

	// A bent bar. `across` and `over` are its radii.
	ring(at: Vec3, ring: RingOptions, wear: number) {
		const parts = ring.parts ?? 18
		const to = ring.to ?? 2 * Math.PI
		const deep = scaled(unit(cross(ring.across, ring.over)), ring.deep * 0.5)
		const x = unit(ring.across)
		const y = unit(ring.over)
		function slice(part: number) {
			const turn = (to * part) / parts
			const outward = add(scaled(x, Math.cos(turn)), y, Math.sin(turn))
			const middle = add(add(at, ring.across, Math.cos(turn)), ring.over, Math.sin(turn))
			const inner = add(middle, outward, -ring.thick * 0.5)
			const outer = add(middle, outward, ring.thick * 0.5)
			const corners = [add(inner, deep, -1), add(outer, deep, -1), add(outer, deep), add(inner, deep)] as const
			return (index: number) => corners[index % 4] ?? at
		}
		forRange(0, parts, part => {
			this.sides(4, slice(part), slice(Number.increment(part)), wear, Option.none())
		})
		if (to > 2 * Math.PI - 0.01) return
		const first = slice(0)
		const last = slice(parts)
		this.face([first(3), first(2), first(1), first(0)], wear)
		this.face([last(0), last(1), last(2), last(3)], wear)
	}

	arch(
		at: Vec3,
		size: {readonly deep: number; readonly high: number; readonly thick: number; readonly wide: number},
		options: {readonly parts?: number; readonly yaw?: number} = {}
	) {
		const yaw = options.yaw ?? 0
		const spot = frame(at, yaw)
		const radius = size.wide / 2
		const spring = size.high - radius
		for (const side of [-1, 1]) {
			this.box(spot(side * (radius + size.thick / 2), spring * 0.5), [size.thick, spring, size.deep], WEAR.brick, {yaw})
		}
		this.ring(
			spot(0, spring),
			{
				across: scaled(sideways(yaw), radius + size.thick * 0.5),
				deep: size.deep,
				over: scaled(UP, radius + size.thick * 0.5),
				parts: options.parts ?? 12,
				thick: size.thick,
				to: Math.PI
			},
			WEAR.kerb
		)
	}
}
