// What stands in the way of feet, bodies and blades alike: boxes, slanted boxes and upright posts.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp, forRange, larger, smaller} from './math.ts'
import {Vec} from './vector.ts'

const SIDES = [-1, 1] as const

// How far a point is from a solid, negative inside, and the shortest way out.
export class Way {
	d = 0
	x = 0
	y = 0
	z = 0

	put(d: number, x: number, y: number, z: number) {
		this.d = d
		this.x = x
		this.y = y
		this.z = z
		return this
	}

	// Out along the axis of a box whose side is nearest.
	along(d: number, axis: Vec, side: number) {
		return this.put(d, side * axis.x, side * axis.y, side * axis.z)
	}
}

// One side of an outline on the floor: where it starts, how long it is and which way is out.
export class Edge {
	readonly length: number
	readonly nx: number
	readonly nz: number
	x: number
	z: number

	constructor(from: Vec, to: Vec) {
		const x = to.x - from.x
		const z = to.z - from.z
		const length = exactHypot(x, z)
		this.length = length === 0 ? 1 : length
		this.nx = z / this.length
		this.nz = -x / this.length
		this.x = from.x
		this.z = from.z
	}

	out(x: number, z: number) {
		return (x - this.x) * this.nx + (z - this.z) * this.nz
	}

	nearest(x: number, z: number, way: Way) {
		const along = clamp((x - this.x) * -this.nz + (z - this.z) * this.nx, 0, this.length)
		const dx = x - this.x + this.nz * along
		const dz = z - this.z - this.nx * along
		const d = exactHypot(dx, dz)
		if (d >= way.d) return
		if (d > 1e-6) way.put(d, dx / d, 0, dz / d)
		else way.put(d, this.nx, 0, this.nz)
	}
}

function dropInner(chain: readonly Vec[], point: Vec): readonly Vec[] {
	const [before, last] = Array.takeRight(chain, 2)
	if (Predicate.isUndefined(last) || Predicate.isUndefined(before)) return chain
	return (last.x - before.x) * (point.z - before.z) - (last.z - before.z) * (point.x - before.x) > 1e-9
		? chain
		: dropInner(Array.dropRight(chain, 1), point)
}

function halfHull(points: readonly Vec[]) {
	return pipe(
		points,
		Array.reduce<readonly Vec[], Vec>([], (chain, point) => [...dropInner(chain, point), point]),
		Array.dropRight(1)
	)
}

export type PlacedOptions = {
	readonly axes: readonly [Vec, Vec, Vec]
	readonly centre: Vec
	readonly half: Vec
	readonly moves: boolean
	readonly name: string
	readonly prop: boolean
	readonly radius: number
	readonly rim?: readonly Vec[]
	readonly stand: boolean
}

type Bounds = {
	readonly x0: number
	readonly x1: number
	readonly y0: number
	readonly y1: number
	readonly z0: number
	readonly z1: number
}

export class Solid {
	readonly axes: readonly [Vec, Vec, Vec]
	readonly centre: Vec
	readonly far: number
	readonly half: Vec
	readonly moves: boolean
	readonly name: string
	readonly outline: readonly Edge[]
	readonly polygon: boolean
	readonly prop: boolean
	readonly radius: number
	readonly stand: boolean
	x0: number
	x1: number
	y0: number
	y1: number
	z0: number
	z1: number

	constructor(placed: PlacedOptions, bounds = Option.none<Bounds>()) {
		const [right, up, front] = placed.axes
		this.axes = placed.axes
		this.polygon = Predicate.isNotUndefined(placed.rim)
		this.centre = placed.centre
		this.half = placed.half
		this.moves = placed.moves
		this.name = placed.name
		this.prop = placed.prop
		this.radius = placed.radius
		this.stand = placed.stand
		this.far = exactHypot(
			placed.half.x * exactHypot(right.x, right.z),
			placed.half.y * exactHypot(up.x, up.z),
			placed.half.z * exactHypot(front.x, front.z)
		)
		// Camera panels come with bounds and never need a footprint for contact.
		const box = Option.getOrUndefined(bounds)
		if (Predicate.isNotUndefined(box)) {
			this.x0 = box.x0
			this.x1 = box.x1
			this.y0 = box.y0
			this.y1 = box.y1
			this.z0 = box.z0
			this.z1 = box.z1
			this.outline = []
			return
		}
		if (Predicate.isNotUndefined(placed.rim)) {
			const rim = placed.rim
			this.x0 = Infinity
			this.z0 = Infinity
			this.x1 = -Infinity
			this.z1 = -Infinity
			this.y0 = this.centre.y - this.half.y
			this.y1 = this.centre.y + this.half.y
			this.outline = Array.map(rim, (point, k) => {
				this.x0 = smaller(this.x0, point.x)
				this.x1 = larger(this.x1, point.x)
				this.z0 = smaller(this.z0, point.z)
				this.z1 = larger(this.z1, point.z)
				return new Edge(point, rim[Number.increment(k) % rim.length] ?? point)
			})
			return
		}
		const corners = Array.flatMap(SIDES, x =>
			Array.flatMap(SIDES, y =>
				Array.map(SIDES, z =>
					new Vec()
						.sum(placed.centre, right, x * placed.half.x)
						.add(up, y * placed.half.y)
						.add(front, z * placed.half.z)
				)
			)
		)
		const xs = Array.map(corners, corner => corner.x)
		const ys = Array.map(corners, corner => corner.y)
		const zs = Array.map(corners, corner => corner.z)
		this.x0 = Array.min(xs, Number.Order)
		this.x1 = Array.max(xs, Number.Order)
		this.y0 = Array.min(ys, Number.Order)
		this.y1 = Array.max(ys, Number.Order)
		this.z0 = Array.min(zs, Number.Order)
		this.z1 = Array.max(zs, Number.Order)
		const points = Array.sortBy(
			Order.mapInput(Number.Order, (point: Vec) => point.x),
			Order.mapInput(Number.Order, (point: Vec) => point.z)
		)(corners)
		const hull = [...halfHull(points), ...halfHull(Array.reverse(points))]
		this.outline = Array.map(
			hull,
			(point, index) => new Edge(point, hull[Number.increment(index) % hull.length] ?? point)
		)
	}

	// A translating wall retains its identity for contacts and camera fades. Derive
	// every coordinate from the rest pose so seeking a replay cannot accumulate error.
	follow(rest: Solid, by: Vec) {
		this.centre.sum(rest.centre, by)
		this.x0 = rest.x0 + by.x
		this.x1 = rest.x1 + by.x
		this.y0 = rest.y0 + by.y
		this.y1 = rest.y1 + by.y
		this.z0 = rest.z0 + by.z
		this.z1 = rest.z1 + by.z
		forRange(0, this.outline.length, i => {
			const from = rest.outline[i]
			const to = this.outline[i]
			if (Predicate.isNotUndefined(from) && Predicate.isNotUndefined(to)) {
				to.x = from.x + by.x
				to.z = from.z + by.z
			}
		})
		return this
	}

	covers(x: number, z: number) {
		if (this.polygon) return Array.every(this.outline, edge => edge.out(x, z) <= 1e-8)
		const [right, , front] = this.axes
		const dx = x - this.centre.x
		const dz = z - this.centre.z
		return Math.abs(dx * right.x + dz * right.z) <= this.half.x && Math.abs(dx * front.x + dz * front.z) <= this.half.z
	}

	// Above or below its box, widened by a margin.
	beside(x: number, z: number, margin: number) {
		if (x < this.x0 - margin || z < this.z0 - margin) return false
		return x <= this.x1 + margin && z <= this.z1 + margin
	}

	// On the floor: how far a point is from the outline, negative inside.
	away(x: number, z: number, way: Way) {
		if (this.radius > 0) return this.awayFromPost(x - this.centre.x, z - this.centre.z, way)
		way.put(-1e9, 0, 0, 0)
		for (const edge of this.outline) {
			const d = edge.out(x, z)
			if (d > way.d) way.put(d, edge.nx, 0, edge.nz)
		}
		if (way.d <= 0) return way
		way.put(1e9, 0, 0, 0)
		for (const edge of this.outline) edge.nearest(x, z, way)
		return way
	}

	private awayFromPost(x: number, z: number, way: Way) {
		const flat = exactHypot(x, z)
		const safe = flat === 0 ? 1e-6 : flat
		return way.put(safe - this.radius, x / safe, 0, z / safe)
	}

	// Out by a side where `from` stands: solids built together do not hand a limb on from one into the next.
	exit(x: number, z: number, from: Vec, way: Way) {
		if (this.radius > 0) {
			const dx = from.x - this.centre.x
			const dz = from.z - this.centre.z
			const flat = exactHypot(dx, dz)
			const safe = flat === 0 ? 1 : flat
			const along = (x - this.centre.x) * dx + (z - this.centre.z) * dz
			return along > 0 ? this.away(x, z, way) : way.put(along / safe - this.radius, dx / safe, 0, dz / safe)
		}
		way.put(-1e9, 0, 0, 0)
		for (const edge of this.outline) {
			const d = edge.out(x, z)
			if (d > way.d && edge.out(from.x, from.z) > 0.02) way.put(d, edge.nx, 0, edge.nz)
		}
		return way.d < -1e8 ? this.away(x, z, way) : way
	}

	// Anywhere: how far a point is from the solid itself, negative inside.
	gap(x: number, y: number, z: number, way: Way) {
		const px = x - this.centre.x
		const py = y - this.centre.y
		const pz = z - this.centre.z
		if (this.radius > 0) return this.gapToPost(px, py, pz, way)
		if (this.polygon) return this.gapToBed(x, py, z, way)
		const right = this.axes[0]
		const up = this.axes[1]
		const front = this.axes[2]
		const a = px * right.x + py * right.y + pz * right.z
		const b = px * up.x + py * up.y + pz * up.z
		const c = px * front.x + py * front.y + pz * front.z
		const u = Math.abs(a) - this.half.x
		const v = Math.abs(b) - this.half.y
		const w = Math.abs(c) - this.half.z
		const sa = a < 0 ? -1 : 1
		const sb = b < 0 ? -1 : 1
		const sc = c < 0 ? -1 : 1
		if (u <= 0 && v <= 0 && w <= 0) {
			if (u >= v && u >= w) return way.along(u, right, sa)
			return v >= w ? way.along(v, up, sb) : way.along(w, front, sc)
		}
		const ou = larger(u, 0)
		const ov = larger(v, 0)
		const ow = larger(w, 0)
		const d = exactHypot(ou, ov, ow)
		const p = ou * (sa / d)
		const q = ov * (sb / d)
		const r = ow * (sc / d)
		return way.put(
			d,
			p * right.x + q * up.x + r * front.x,
			p * right.y + q * up.y + r * front.y,
			p * right.z + q * up.z + r * front.z
		)
	}

	private gapToBed(x: number, py: number, z: number, way: Way) {
		this.away(x, z, way)
		const vertical = Math.abs(py) - this.half.y
		const sign = py < 0 ? -1 : 1
		if (vertical <= 0 || way.d <= 0) return way.d >= vertical ? way : way.put(vertical, 0, sign, 0)
		const d = exactHypot(way.d, vertical)
		return way.put(d, (way.x * way.d) / d, (sign * vertical) / d, (way.z * way.d) / d)
	}

	private gapToPost(x: number, y: number, z: number, way: Way) {
		const flat = exactHypot(x, z)
		const safe = flat === 0 ? 1e-6 : flat
		const u = safe - this.radius
		const v = Math.abs(y) - this.half.y
		const side = y < 0 ? -1 : 1
		if (u <= 0 && v <= 0) return u > v ? way.put(u, x / safe, 0, z / safe) : way.put(v, 0, side, 0)
		const ou = larger(u, 0)
		const ov = larger(v, 0)
		const d = exactHypot(ou, ov)
		return way.put(d, ((x / safe) * ou) / d, (side * ov) / d, ((z / safe) * ou) / d)
	}
}

// The part of a line inside a solid grown a little: from where to where, and the face it goes in by, none when it starts inside.
export class Cut {
	from = 0
	readonly normal = new Vec()
	to = 1
	private readonly run = new Vec()
	private readonly start = new Vec()

	through(solid: Solid, a: Vec, b: Vec, grow = 0) {
		this.from = 0
		this.to = 1
		this.normal.put(0, 0, 0)
		this.start.difference(a, solid.centre)
		this.run.difference(b, a)
		const right = solid.axes[0]
		const up = solid.axes[1]
		const front = solid.axes[2]
		if (solid.polygon) return this.throughBed(solid, a, b, grow)
		if (solid.radius > 0) return this.round(solid.radius + grow) && this.slab(up, solid.half.y + grow)
		return (
			this.slab(right, solid.half.x + grow) &&
			this.slab(up, solid.half.y + grow) &&
			this.slab(front, solid.half.z + grow)
		)
	}

	private throughBed(solid: Solid, a: Vec, b: Vec, grow: number) {
		if (!this.slab(solid.axes[1], solid.half.y + grow)) return false
		for (const edge of solid.outline) {
			const start = edge.out(a.x, a.z) - grow
			const end = edge.out(b.x, b.z) - grow
			if (start >= 0 && end >= 0) return false
			if (larger(start, end) >= 0) {
				const t = start / (start - end)
				if (end >= 0) {
					this.to = smaller(t, this.to)
				} else if (t > this.from) {
					this.normal.put(edge.nx, 0, edge.nz)
					this.from = t
				}
				if (this.from >= this.to) return false
			}
		}
		return true
	}

	private round(radius: number) {
		const a = this.run.x * this.run.x + this.run.z * this.run.z
		const b = this.start.x * this.run.x + this.start.z * this.run.z
		const c = this.start.x * this.start.x + this.start.z * this.start.z - radius * radius
		if (a < 1e-9) return c <= 0
		const inside = b * b - a * c
		if (inside <= 0) return false
		const root = Math.sqrt(inside)
		const enter = (-b - root) / a
		if (enter > this.from) {
			this.from = enter
			this.normal.put(
				(this.start.x + this.run.x * enter) / radius,
				this.normal.y,
				(this.start.z + this.run.z * enter) / radius
			)
		}
		this.to = smaller(this.to, (-b + root) / a)
		return this.from < this.to
	}

	private slab(axis: Vec, half: number) {
		const at = this.start.dot(axis)
		const speed = this.run.dot(axis)
		if (Math.abs(speed) < 1e-9) return Math.abs(at) < half
		const side = speed > 0 ? -1 : 1
		const enter = (side * half - at) / speed
		if (enter > this.from) {
			this.from = enter
			this.normal.scaled(axis, side)
		}
		this.to = smaller(this.to, (-side * half - at) / speed)
		return this.from < this.to
	}
}

// How far a whole line has to move to be out of a solid, and which way; a thin sheet it goes right through counts for
// what sticks out behind. `share` is the end that is furthest in. Negative depth: they do not touch.
export class Sunk {
	readonly normal = new Vec()
	depth = 0
	share = 0
	private readonly axis = new Vec()
	private readonly cut = new Cut()
	private readonly end = new Vec()
	private readonly run = new Vec()
	private readonly start = new Vec()

	measure(solid: Solid, a: Vec, b: Vec) {
		this.start.difference(a, solid.centre)
		this.end.difference(b, solid.centre)
		this.run.difference(this.end, this.start)
		this.depth = 1e9
		const right = solid.axes[0]
		const up = solid.axes[1]
		const front = solid.axes[2]
		if (solid.radius > 0) {
			this.axis.put(0, 1, 0)
			this.face(this.axis, solid.half.y)
			this.round(solid.radius)
			return this
		}
		if (solid.polygon) return this.bed(solid, a, b)
		this.face(right, solid.half.x)
		this.face(up, solid.half.y)
		this.face(front, solid.half.z)
		this.rib(solid, right, a, b)
		this.rib(solid, up, a, b)
		this.rib(solid, front, a, b)
		return this
	}

	private bed(solid: Solid, a: Vec, b: Vec) {
		this.face(solid.axes[1], solid.half.y)
		for (const edge of solid.outline) {
			const start = edge.out(a.x, a.z)
			const end = edge.out(b.x, b.z)
			const depth = -smaller(start, end)
			if (depth < this.depth) {
				this.depth = depth
				this.normal.put(edge.nx, 0, edge.nz)
				this.share = start < end ? 0 : 1
				if (Math.abs(start - end) < 1e-3) this.share = 0.5
			}
		}
		// The remaining separating axes are perpendicular to the segment
		// and to a vertical seam or a rim edge. A diagonal can miss a
		// clipped corner even when every face projection overlaps.
		if (this.depth < 0) return this
		this.bedRib(solid, solid.axes[1], a, b)
		for (const edge of solid.outline) {
			if (this.depth < 0) break
			this.bedRib(solid, this.end.put(-edge.nz, 0, edge.nx), a, b)
		}
		return this
	}

	private bedRib(solid: Solid, edge: Vec, a: Vec, b: Vec) {
		this.axis.cross(edge, this.run)
		if (this.axis.length() < 1e-8) return
		this.axis.unit()
		const extent = solid.half.y * Math.abs(this.axis.y)
		const bounds = {high: -Infinity, low: Infinity}
		for (const corner of solid.outline) {
			const d = (corner.x - a.x) * this.axis.x + (corner.z - a.z) * this.axis.z - this.start.y * this.axis.y
			bounds.high = larger(bounds.high, d + extent)
			bounds.low = smaller(bounds.low, d - extent)
		}
		if (smaller(bounds.high, -bounds.low) >= this.depth) return
		this.depth = smaller(bounds.high, -bounds.low)
		this.normal.scaled(this.axis, bounds.high < -bounds.low ? 1 : -1)
		this.share = this.cut.through(solid, a, b) ? (this.cut.from + this.cut.to) / 2 : 0.5
	}

	private face(axis: Vec, half: number) {
		const s = this.start.dot(axis)
		const t = this.end.dot(axis)
		const up = half - smaller(s, t)
		const down = half + larger(s, t)
		const level = Math.abs(s - t) < 1e-3
		if (up < down) {
			if (up >= this.depth) return
			this.depth = up
			this.normal.set(axis)
			this.share = s < t ? 0 : 1
		} else {
			if (down >= this.depth) return
			this.depth = down
			this.normal.scaled(axis, -1)
			this.share = s > t ? 0 : 1
		}
		if (level) this.share = 0.5
	}

	private round(radius: number) {
		const run = this.run.x * this.run.x + this.run.z * this.run.z
		const share = run < 1e-9 ? 0 : larger(0, smaller(1, -(this.start.x * this.run.x + this.start.z * this.run.z) / run))
		const x = this.start.x + this.run.x * share
		const z = this.start.z + this.run.z * share
		const flat = exactHypot(x, z)
		const safe = flat === 0 ? 1e-6 : flat
		if (radius - safe >= this.depth) return
		this.depth = radius - safe
		this.normal.put(x / safe, 0, z / safe)
		this.share = share
	}

	private rib(solid: Solid, edge: Vec, a: Vec, b: Vec) {
		if (this.depth <= 0) return
		this.axis.cross(edge, this.run)
		const length = this.axis.length()
		if (length < 0.05) return
		this.axis.put(this.axis.x / length, this.axis.y / length, this.axis.z / length)
		const right = solid.axes[0]
		const up = solid.axes[1]
		const front = solid.axes[2]
		const reach =
			(edge === right ? 0 : solid.half.x * Math.abs(right.dot(this.axis))) +
			(edge === up ? 0 : solid.half.y * Math.abs(up.dot(this.axis))) +
			(edge === front ? 0 : solid.half.z * Math.abs(front.dot(this.axis)))
		const s = this.start.dot(this.axis)
		const out = reach - s
		const back = reach + s
		if (smaller(out, back) >= this.depth - 1e-4) return
		this.depth = smaller(out, back)
		this.normal.scaled(this.axis, out < back ? 1 : -1)
		this.share = this.cut.through(solid, a, b) ? (this.cut.from + this.cut.to) / 2 : 0.5
	}
}

export type BoxOptions = {
	readonly a?: number
	readonly hx: number
	readonly hz: number
	readonly name?: string
	readonly prop?: boolean
	readonly stand?: boolean
	readonly x: number
	readonly y0: number
	readonly y1: number
	readonly z: number
}

export function makeBox(options: BoxOptions) {
	const angle = options.a ?? 0
	const c = exactCos(angle)
	const s = exactSin(angle)
	return new Solid({
		axes: [new Vec(c, 0, s), new Vec(0, 1, 0), new Vec(-s, 0, c)],
		centre: new Vec(options.x, (options.y0 + options.y1) / 2, options.z),
		half: new Vec(options.hx, (options.y1 - options.y0) / 2, options.hz),
		moves: false,
		name: options.name ?? 'box',
		prop: options.prop ?? false,
		radius: 0,
		stand: options.stand ?? true
	})
}

export type PostOptions = {
	readonly name?: string
	readonly prop?: boolean
	readonly r: number
	readonly x: number
	readonly y0: number
	readonly y1: number
	readonly z: number
}

export function makePost(options: PostOptions) {
	return new Solid({
		axes: [new Vec(1, 0, 0), new Vec(0, 1, 0), new Vec(0, 0, 1)],
		centre: new Vec(options.x, (options.y0 + options.y1) / 2, options.z),
		half: new Vec(options.r, (options.y1 - options.y0) / 2, options.r),
		moves: false,
		name: options.name ?? 'post',
		prop: options.prop ?? false,
		radius: options.r,
		stand: false
	})
}
