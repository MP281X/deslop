import {Array, Function, HashSet, MutableHashMap, Number, Option, Tuple, pipe} from 'effect'

import type {Line} from './line.ts'
import {between, clamp, forRange} from './math.ts'

const CELL = 9
const TALL = 1.945

// Beside a road these never carry a foot, and the last ones never stop a body either.
const NEVER_FLOOR = HashSet.make(
	'bench',
	'furnace',
	'gate',
	'guard',
	'landing',
	'plinth',
	'rail',
	'rim',
	'skirt',
	'smith',
	'vat',
	'viaduct'
)
const NEVER_WALL = HashSet.make('apron', 'bridge', 'forge', 'landing', 'plinth', 'rail', 'steps', 'vault', 'viaduct')
const STEPPED = HashSet.make('bridge', 'join', 'steps')
// Two walls and a corner settle in this many rounds.
const PASSES = Array.range(1, 5)

// Probe above the boots so a step up still counts as ground.
export const STEP_UP = 0.335

// x, y, z, width, depth, thickness, angle, slope and kind, as the builders of a place write it.
export type PackedSlab = readonly [number, number, number, number, number, number, number, number, string]

// One board, wall or step: a turned box whose top may slope along its length.
export type Slab = ReturnType<typeof slabOf>

// Somebody who stands in the way: a worker, a cart, what is left of the enemy.
export type Bystander = {
	readonly r: number
	readonly tall: number
	readonly x: number
	readonly y: number
	readonly z: number
}

// A body on the move. Whoever is in the air clears a low rim, whoever is past the edge is free of it.
export type Mover = {
	readonly isAirborne: boolean
	readonly isBeyond: boolean
	readonly radius: number
	readonly x: number
	readonly y: number
	readonly z: number
}

// How a place that is one road between edges bends the ordinary rules of slabs.
export type Road = {
	readonly inside: (x: number, z: number) => boolean
	readonly line: Line
	readonly treads: (x: number, z: number, level: number) => number
}

function cellOf(x: number, z: number) {
	return Math.floor(x / CELL) + Math.floor(z / CELL) * 131_071
}

function slabOf(packed: PackedSlab) {
	const angle = packed[6]
	return {
		angle,
		cos: Math.cos(angle),
		grade: packed[7],
		kind: packed[8],
		sin: Math.sin(angle),
		thick: packed[5],
		u: packed[3] / 2,
		v: packed[4] / 2,
		x: packed[0],
		y: packed[1],
		z: packed[2]
	}
}

function padOf(kind: string, pad: number) {
	if (kind === 'freight') return Number.min(-0.044, pad)
	return kind === 'forge' ? Number.min(0, pad) : pad
}

// The paving between the slabs of a bend is ground too, as wide as the road is there.
function halfOf(along: number) {
	if (along > 43) return 2.8
	if (along < 12.5) return 5 - 0.111 * along
	return along > 19.5 && along < 32 ? 6.48 : 3.47
}

function paving(road: Road, x: number, z: number) {
	const near = road.line.closest(x, z)
	return near.far <= halfOf(near.along) && near.along > 0.04 ? road.line.place(near.along)[1] : -Infinity
}

function isInTheWay(slab: Slab, height: number, mover: Mover) {
	if (slab.kind === 'vat') return true
	if (slab.kind === 'rim') return !mover.isBeyond && !(mover.isAirborne && mover.y >= height - 0.024)
	return height > mover.y + 0.339 && height - slab.thick < mover.y + TALL - 0.003
}

// How far a disc has to go to leave a slab, in the slab's own directions.
function wayOut(slab: Slab, u: number, v: number, radius: number) {
	const across = u - clamp(u, -slab.u, slab.u)
	const ahead = v - clamp(v, -slab.v, slab.v)
	const square = across * across + ahead * ahead
	if (square > 1e-8) {
		const by = Number.decrement(radius / Math.sqrt(square))
		return Tuple.make(across * by, ahead * by)
	}
	if (slab.u - Math.abs(u) < slab.v - Math.abs(v)) {
		return Tuple.make((u < 0 ? -1 : 1) * (slab.u + radius - Math.abs(u)), 0)
	}
	return Tuple.make(0, (v < 0 ? -1 : 1) * (slab.v + radius - Math.abs(v)))
}

// A body on its way out of everything it runs into.
class Disc {
	burn = Option.none<readonly [number, number]>()
	x: number
	z: number

	constructor(mover: Mover) {
		this.x = mover.x
		this.z = mover.z
	}

	passBystander(one: Bystander, mover: Mover) {
		const dx = this.x - one.x
		const dz = this.z - one.z
		const reach = mover.radius + one.r
		const far = Math.hypot(dx, dz)
		if (mover.y > one.y + one.tall + 0.02 || mover.y + TALL < one.y || far >= reach - 0.000001) return false
		const by = far > 1e-5 ? Number.decrement(reach / far) : 0
		this.x += far > 1e-5 ? dx * by : reach
		this.z += dz * by
		return true
	}

	passSlab(slab: Slab, mover: Mover, road: {readonly isRoad: boolean}) {
		const dx = this.x - slab.x
		const dz = this.z - slab.z
		const u = dx * slab.cos - dz * slab.sin
		const v = dx * slab.sin + dz * slab.cos
		if (
			Math.hypot(u - clamp(u, -slab.u, slab.u), v - clamp(v, -slab.v, slab.v)) >= mover.radius ||
			(road.isRoad && HashSet.has(NEVER_WALL, slab.kind))
		) {
			return false
		}
		const height = slab.y + slab.grade * clamp(v, -slab.v, slab.v)
		if (!isInTheWay(slab, height, mover)) return false
		const out = wayOut(slab, u, v, mover.radius)
		const x = out[0] * slab.cos + out[1] * slab.sin
		const z = out[1] * slab.cos - out[0] * slab.sin
		const size = Math.hypot(x, z)
		this.x += x
		this.z += z
		if (slab.kind === 'vat' && mover.isAirborne && Math.abs(mover.y - height - 0.203) < 0.527 && size > 0.0001) {
			this.burn = Option.some([x / size, z / size])
		}
		return size > 1e-5
	}
}

// How far over the feet a floor may be and still carry them.
function stepOf(slab: Slab) {
	return slab.kind === 'forge' ? 0.126 : 0.0001
}

function covers(slab: Slab, u: number, v: number, margin: number) {
	return Math.abs(u) <= slab.u + margin && Math.abs(v) <= slab.v + margin
}

// What carries, stops and covers whoever moves. Heights are asked from where the feet are, so a roof can be a floor too.
export class Ground {
	readonly slabs: readonly Slab[]
	bystanders: readonly Bystander[] = []
	private readonly cells = MutableHashMap.empty<number, readonly Slab[]>()
	private readonly road: Option.Option<Road>

	constructor(packed: readonly PackedSlab[], road: Option.Option<Road>) {
		this.road = road
		this.slabs = Array.map(packed, slabOf)
		for (const slab of this.slabs) this.index(slab)
	}

	private index(slab: Slab) {
		const wide = Math.abs(slab.cos) * slab.u + Math.abs(slab.sin) * slab.v + 0.86
		const deep = Math.abs(slab.cos) * slab.v + Math.abs(slab.sin) * slab.u + 0.86
		const across = [Math.floor((slab.x - wide) / CELL), Math.floor((slab.x + wide) / CELL)] as const
		const ahead = [Math.floor((slab.z - deep) / CELL), Math.floor((slab.z + deep) / CELL)] as const
		forRange(across[0], Number.increment(across[1]), i => {
			forRange(ahead[0], Number.increment(ahead[1]), j => {
				const cell = cellOf(i * CELL, j * CELL)
				MutableHashMap.set(this.cells, cell, [...this.near(i * CELL, j * CELL), slab])
			})
		})
	}

	near(x: number, z: number) {
		return pipe(this.cells, MutableHashMap.get(cellOf(x, z)), Option.getOrElse(Array.empty<Slab>))
	}

	setBystanders(bystanders: readonly Bystander[]) {
		this.bystanders = bystanders
	}

	isInside(x: number, z: number) {
		return Option.match(this.road, {onNone: Function.constTrue, onSome: road => road.inside(x, z)})
	}

	// What the slabs alone say.
	private between(x: number, y: number, z: number, pad: number) {
		const found = {ceiling: Infinity, level: -Infinity, slab: Option.none<Slab>()}
		const isRoad = Option.isSome(this.road)
		for (const slab of this.near(x, z)) {
			const dx = x - slab.x
			const dz = z - slab.z
			const v = dx * slab.sin + dz * slab.cos
			if (
				covers(slab, dx * slab.cos - dz * slab.sin, v, padOf(slab.kind, pad)) &&
				!(isRoad && HashSet.has(NEVER_FLOOR, slab.kind))
			) {
				const height = slab.y + slab.grade * clamp(v, -slab.v, slab.v)
				if (height <= y + stepOf(slab) && height > found.level) {
					found.level = height
					found.slab = Option.some(slab)
				}
				if (height - slab.thick > y) found.ceiling = Number.min(found.ceiling, height - slab.thick)
			}
		}
		return found
	}

	// The highest floor at or under `y`, and the lowest ceiling over it. `pad` lets a foot stand past an edge.
	under(x: number, y: number, z: number, pad = 0) {
		if (!this.isInside(x, z)) return {ceiling: Infinity, kind: Option.none<string>(), level: -Infinity}
		const found = this.between(x, y, z, pad)
		const bare = {ceiling: found.ceiling, kind: Option.map(found.slab, slab => slab.kind), level: found.level}
		return Option.match(this.road, {
			onNone: () => bare,
			onSome: road => {
				const paved = Option.match(found.slab, {
					onNone: Function.constTrue,
					onSome: slab => slab.y < -1.35 || slab.kind === 'forge'
				})
					? paving(road, x, z)
					: -Infinity
				const isPaved = Number.between(paved, {maximum: y, minimum: bare.level})
				const kind = isPaved ? Option.some('join') : bare.kind
				const level = isPaved ? paved : bare.level
				const isStepped = Option.exists(kind, name => HashSet.has(STEPPED, name))
				return {ceiling: bare.ceiling, kind, level: isStepped ? road.treads(x, z, level) : level}
			}
		})
	}

	// Where a body ends up once it is out of whatever it ran into, corners too, and which way hot metal threw it.
	free(mover: Mover, bystanders = this.bystanders) {
		const disc = new Disc(mover)
		const isRoad = Option.isSome(this.road)
		Array.takeWhile(PASSES, () => {
			const passed = Array.filter(bystanders, one => disc.passBystander(one, mover))
			const left = Array.filter(this.near(disc.x, disc.z), slab => disc.passSlab(slab, mover, {isRoad}))
			return passed.length + left.length > 0
		})
		return {burn: disc.burn, x: disc.x, z: disc.z}
	}

	// How much of the way from one point to another is free for something `radius` thick, from 0 to 1.
	clear(from: readonly [number, number, number], to: readonly [number, number, number], radius: number) {
		const long = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
		const steps = Number.max(2, Math.ceil(long / 0.13))
		return pipe(
			Array.range(1, steps),
			Array.findFirst(step => {
				const share = step / steps
				return this.isSolid(between(from, to, share), radius)
			}),
			Option.match({onNone: Function.constant(1), onSome: step => Number.max(0.02, Number.decrement(step) / steps)})
		)
	}

	private isSolid(at: readonly [number, number, number], radius: number) {
		return Array.some(this.near(at[0], at[2]), slab => {
			const dx = at[0] - slab.x
			const dz = at[2] - slab.z
			const v = dx * slab.sin + dz * slab.cos
			if (Math.abs(dx * slab.cos - dz * slab.sin) > slab.u + radius || Math.abs(v) > slab.v + radius) return false
			const height = slab.y + slab.grade * clamp(v, -slab.v, slab.v)
			return at[1] < height + radius && at[1] > height - slab.thick - radius
		})
	}
}
