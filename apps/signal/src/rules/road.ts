// The same six-metre grid for the bridge, the hills and the moving works.
// Board a rising platform or pass underneath only once it clears the head.
import {Array, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {Crossing} from './crossing.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Ride} from './land.ts'
import {atNum, clamp, forRange, larger, smaller} from './math.ts'
import type {Parcel} from './parcel.ts'
import {makeBox, makePost, Solid} from './solid.ts'
import {Vec} from './vector.ts'

const WIDTH = 16
const SIDE = 6
const MARK = 7

function key(i: number, j: number) {
	return (i + 4096) * 8192 + j + 4096
}

function displace(at: Vec, x: number, z: number, across: number, along: number) {
	const place: Vec = at
	place.x += z * across + x * along
	place.z += x * -across + z * along
}

class Feature {
	readonly x: number
	readonly z: number
	readonly far: number
	readonly move: number
	private readonly height: number
	private readonly low: number
	private readonly radius: number
	private readonly hx: number
	private readonly hz: number
	private readonly angle: number
	private readonly cos: number
	private readonly sin: number
	private readonly name: string
	readonly base: number
	private readonly ax: number
	private readonly az: number
	private readonly points: Float64Array
	private readonly by: Vec
	private rest = Option.none<Solid>()
	private wall = Option.none<Solid>()
	private last = 0
	constructor(row: Float64Array, points: Float64Array, names: readonly string[], works: Crossing) {
		this.x = atNum(row, 0)
		this.low = atNum(row, 1)
		this.z = atNum(row, 2)
		this.height = atNum(row, 3)
		this.far = atNum(row, 4)
		this.radius = atNum(row, 5)
		this.hx = atNum(row, 6)
		this.hz = atNum(row, 7)
		this.angle = atNum(row, 8)
		this.cos = exactCos(this.angle)
		this.sin = exactSin(this.angle)
		this.name = names[atNum(row, 9)] ?? 'rock'
		this.move = atNum(row, 10)
		this.by = works.offset(this.move)
		this.points = points.subarray(atNum(row, 11), atNum(row, 12))
		this.base = atNum(row, 13)
		this.ax = atNum(row, 14)
		this.az = atNum(row, 15)
	}

	get deck() {
		return this.points.byteLength > 0
	}
	top(x: number, z: number) {
		return this.deck
			? this.base + (this.ax * (x - this.by.x) + this.az * (z - this.by.z) + this.by.y)
			: this.height + this.by.y
	}
	over(x: number, z: number) {
		if (this.deck) return this.inside(x - this.by.x, z - this.by.z)
		const dx = x - (this.x + this.by.x)
		const dz = z - (this.z + this.by.z)
		return this.radius > 0
			? dx * dx + dz * dz < this.radius * this.radius
			: Math.abs(dx * this.cos + dz * this.sin) < this.hx && Math.abs(-dx * this.sin + dz * this.cos) < this.hz
	}
	private inside(x: number, z: number) {
		const sides = {left: false, right: false}
		const i = {at: 0}
		while (i.at < this.points.length) {
			const j = (i.at + 2) % this.points.length
			const a = atNum(this.points, i.at)
			const b = atNum(this.points, Number.increment(i.at))
			const c = (atNum(this.points, j) - a) * (z - b) - (atNum(this.points, Number.increment(j)) - b) * (x - a)
			if (c > 0) sides.left = true
			if (c < 0) sides.right = true
			if (sides.left && sides.right) return false
			i.at += 2
		}
		return true
	}
	// The hoist is square. The first edge faces the ship; the other
	// three are exits. Use the same corners as the surface underfoot.
	guide(at: Vec, alt: number) {
		const dx = at.x - this.x - this.by.x
		const dz = at.z - this.z - this.by.z
		if (dx * dx + dz * dz > 12) return
		const x = atNum(this.points, 2) - atNum(this.points, 0)
		const z = atNum(this.points, 3) - atNum(this.points, 1)
		const width = exactHypot(x, z)
		const side = width / 2
		const across = (dx * z - dz * x) / width
		const along = (dx * x + dz * z) / width
		const above = this.base + this.by.y - at.y - alt
		if (larger(Math.abs(along), Math.abs(across)) > side + 0.4) return
		if (above > 0.45) {
			// Empty the space below the floor as it closes, before it meets a head.
			const rim = side + 0.36 - clamp((above - 2.45) / 2.3) * (side + 0.36)
			if (rim <= 0 || larger(-across, Math.abs(along)) >= rim) return
			if (-across > Math.abs(along)) displace(at, x, z, (-rim - across) / width, 0)
			else displace(at, x, z, 0, ((along < 0 ? -rim : rim) - along) / width)
		} else if (
			Math.abs(above) < 0.06 &&
			this.by.y > 0.32 &&
			this.by.y < 8.5 &&
			larger(Math.abs(along), Math.abs(across)) <= side
		) {
			// In transit keep both feet on the boards; release at either landing.
			const edge = side - 0.32
			displace(at, x, z, (clamp(across, -edge, edge) - across) / width, (clamp(along, -edge, edge) - along) / width)
		}
	}
	private get solid() {
		const rest = Option.getOrElse(this.rest, () => {
			const common = {name: this.name, x: this.x, y0: this.low, y1: this.height, z: this.z}
			const solid =
				this.radius > 0
					? makePost({...common, r: this.radius})
					: makeBox({...common, a: this.angle, hx: this.hx, hz: this.hz})
			this.rest = Option.some(solid)
			return solid
		})
		if (this.move < 0) return rest
		return Option.getOrElse(this.wall, () => {
			const solid = new Solid({
				axes: rest.axes,
				centre: new Vec().set(rest.centre),
				half: rest.half,
				moves: true,
				name: rest.name,
				prop: rest.prop,
				radius: rest.radius,
				stand: rest.stand
			})
			this.wall = Option.some(solid)
			return solid
		}).follow(rest, this.by)
	}
	// A camera can keep a wall between queries. Move that same solid on its drawing tick.
	sync() {
		const wall = Option.getOrUndefined(this.wall)
		const rest = Option.getOrUndefined(this.rest)
		if (Predicate.isNotUndefined(wall) && Predicate.isNotUndefined(rest)) wall.follow(rest, this.by)
	}
	visit(query: number, x: number, z: number, r: number, found: Solid[]) {
		if (this.last === query || this.deck) return
		this.last = query
		if (exactHypot(this.x + this.by.x - x, this.z + this.by.z - z) < r + this.far) {
			const list: Solid[] = found
			list[list.length] = this.solid
		}
	}
}

// The half-metre centreline is also the boundary between stretches. Search
// every eighth metre first, then refine around the nearest coarse mark.
export class Line {
	private readonly path: Float64Array
	constructor(path: Float64Array) {
		this.path = path
	}
	private closest(x: number, z: number) {
		const best = {d: 1e12, i: 0}
		const scan = (from: number, to: number, step: number) => {
			const n = {at: from}
			while (n.at < to) {
				const d = (atNum(this.path, n.at) - x) ** 2 + (atNum(this.path, Number.increment(n.at)) - z) ** 2
				if (d < best.d) {
					best.d = d
					best.i = n.at
				}
				n.at += step
			}
		}
		scan(0, this.path.length, 16 * MARK)
		scan(larger(0, best.i - 16 * MARK), smaller(this.path.length, best.i + 17 * MARK), MARK)
		return best
	}
	street(x: number, z: number, y: number, ground: number) {
		const i = this.closest(x, z).i
		return atNum(this.path, i + 2) <= 104.5 ? y - atNum(this.path, i + 6) < 1.3 : y <= ground + 2
	}
	// Where the road is after so many metres, looking along it.
	spot(metres: number) {
		const first = atNum(this.path, 2)
		const i = clamp(Number.round((metres - first) * 2, 0) * MARK, 0, this.path.length - MARK)
		return {
			x: atNum(this.path, i),
			y: atNum(this.path, i + 6),
			yaw: atNum(this.path, i + 3),
			z: atNum(this.path, Number.increment(i))
		}
	}
	metres(x: number, z: number) {
		return atNum(this.path, this.closest(x, z).i + 2)
	}
	// If the first step was already on the lip, try the way just behind
	// him, then its two shoulders, before falling back to the start.
	back(at: Vec, height: (x: number, z: number) => number) {
		const best = this.closest(at.x, at.z)
		for (const n of Array.range(0, 28)) {
			const i = larger(0, best.i - (3 + n * 2) * MARK)
			const a = atNum(this.path, i + 3)
			for (const across of [0, 3.5, -3.5]) {
				const x = atNum(this.path, i) + exactCos(a) * across
				const z = atNum(this.path, Number.increment(i)) - exactSin(a) * across
				const y = height(x, z)
				if (y > 0.6 && Math.abs(y - larger(atNum(this.path, i + 6), 1.2)) < 3) {
					at.put(x, y, z)
					return true
				}
			}
		}
		return false
	}
	outside(x: number, z: number) {
		const best = this.closest(x, z)
		if (atNum(this.path, best.i + 2) <= 104.5) return false
		const a = atNum(this.path, best.i + 3)
		const right =
			(x - atNum(this.path, best.i)) * exactCos(a) - (z - atNum(this.path, Number.increment(best.i))) * exactSin(a) >= 0
		return Math.sqrt(best.d) > atNum(this.path, best.i + (right ? 5 : 4)) + 2
	}
}

function visit(x: number, z: number, r: number, apply: (id: number) => void) {
	forRange(Math.floor((z - r) / SIDE), Number.increment(Math.floor((z + r) / SIDE)), j => {
		forRange(Math.floor((x - r) / SIDE), Number.increment(Math.floor((x + r) / SIDE)), i => apply(key(i, j)))
	})
}
export class Road {
	readonly line: Line
	readonly works: Crossing
	private readonly cells = MutableHashMap.empty<number, Feature[]>()
	private readonly moving = Array.empty<Feature>()
	private lift = Option.none<Feature>()
	private winner = -1
	private query = 0
	constructor(plan: Parcel) {
		const names = plan.names()
		this.line = new Line(plan.doubles())
		this.works = new Crossing(plan)
		const rows = plan.doubles()
		const points = plan.doubles()
		forRange(0, rows.length / WIDTH, i => {
			const part = new Feature(rows.subarray(i * WIDTH, Number.increment(i) * WIDTH), points, names, this.works)
			if (part.move === 5 && part.deck) this.lift = Option.some(part)
			if (part.move >= 0 && !part.deck) this.moving[this.moving.length] = part
			visit(part.x, part.z, part.far + (part.move < 0 ? 0 : 3), id => {
				const bin = pipe(
					this.cells,
					MutableHashMap.get(id),
					Option.getOrElse(() => {
						const items = Array.empty<Feature>()
						MutableHashMap.set(this.cells, id, items)
						return items
					})
				)
				bin[bin.length] = part
			})
		})
	}
	sweep(at: Vec, alt: number) {
		this.works.sweep(at, alt)
		Option.map(this.lift, lift => {
			lift.guide(at, alt)
		})
	}
	sync() {
		for (const part of this.moving) part.sync()
	}
	near(x: number, z: number, r: number) {
		this.query = Number.increment(this.query)
		const list = Array.empty<Solid>()
		visit(x, z, r, id => {
			const parts = Option.getOrUndefined(MutableHashMap.get(this.cells, id))
			if (Predicate.isNotUndefined(parts)) for (const part of parts) part.visit(this.query, x, z, r, list)
		})
		return list
	}
	// The flat ship deck has four metres of hull underneath. Its sloping gangway does not.
	roof(x: number, z: number, y: number) {
		const parts = Option.getOrUndefined(MutableHashMap.get(this.cells, key(Math.floor(x / SIDE), Math.floor(z / SIDE))))
		if (Predicate.isUndefined(parts)) return Infinity
		for (const part of parts) {
			if (part.deck && part.over(x, z)) {
				if (part.move === 5 && y < part.top(x, z) - 0.35) return part.top(x, z) - 0.32
				if (part.move === 0 && part.base === 36 && y < part.top(x, z) - 4) return part.top(x, z) - 4
			}
		}
		return Infinity
	}
	floor(x: number, z: number, ceiling: number, ground: number) {
		this.winner = -1
		const parts = Option.getOrUndefined(MutableHashMap.get(this.cells, key(Math.floor(x / SIDE), Math.floor(z / SIDE))))
		if (Predicate.isUndefined(parts)) return ground
		const best = {h: ground}
		for (const part of parts) {
			const h = part.top(x, z)
			if (
				part.deck &&
				h > ceiling &&
				part.over(x, z) &&
				((part.move > 0 && h < ceiling + 1.65) || (part.move === 0 && part.base === 36 && h < ceiling + 5.65))
			) {
				this.winner = -1
				return Infinity
			}
			if (h > best.h && h <= ceiling && part.over(x, z)) {
				best.h = h
				this.winner = part.move
			}
		}
		return best.h
	}
	ride(x: number, y: number, z: number, ground: number, out: Ride) {
		return this.floor(x, z, y + 0.35, ground) > y - 0.35 && this.winner >= 0 && this.works.ride(this.winner, out)
	}
}
