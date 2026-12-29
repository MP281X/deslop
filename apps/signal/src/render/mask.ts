// A conservative depth image from the nearest solid walls. A complete rectangle,
// including the room needed for the moving eye, has to lie behind the wall.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {BlockModel} from './pack.ts'
import {apart} from './triple.ts'

import {f32, forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const WIDTH = 88
const HEIGHT = 136
const SIDE = 8
const COLS = WIDTH / SIDE
const TILES = (COLS * HEIGHT) / SIDE
// Limit the work in a dense street, even when approaching from above.
const LIMIT = 72

type Point = {u: number; v: number; w: number; x: number; y: number; z: number}
type Bounds = {x0: number; x1: number; y0: number; y1: number}
type Candidate = {readonly box: Occluder; readonly origin: Vec3; readonly score: number}
export type Occluder = {
	readonly at: Vec3
	readonly axis: readonly [Vec3, Vec3, Vec3]
	readonly mesh: number
	readonly radius: number
	readonly size: number
}
export type Walls = {readonly origin: Vec3; readonly walls: readonly Occluder[]}

// Deduplicate seams in the building mesh before rasterizing.
// Work on one end of a shared edge only once.
class Shape {
	readonly indices: Uint16Array
	readonly points: readonly Vec3[]
	constructor(model: BlockModel) {
		const points = Array.empty<Vec3>()
		const indices = Array.makeBy(model.v.length / 8, j => {
			const i = j * 8
			const x = f32(model.v, i)
			const y = f32(model.v, Number.increment(i))
			const z = f32(model.v, i + 2)
			return pipe(
				points,
				Array.findFirstIndex(p => p[0] === x && p[1] === y && p[2] === z),
				Option.getOrElse(() => {
					const next: number = points.length
					points[next] = [x, y, z]
					return next
				})
			)
		})
		this.indices = Uint16Array.from(model.i, i => indices[i] ?? 0)
		this.points = points
	}
}

class Span {
	left = 0
	right = 0
	cut(y: number, a: Point, b: Point) {
		if (a.v <= y !== b.v <= y) {
			const x = a.u + ((y - a.v) * (b.u - a.u)) / (b.v - a.v)
			this.left = smaller(this.left, x)
			this.right = larger(this.right, x)
		}
	}
}
// An interval ending at i has i + 1 possible starts. Number only
// non-empty rectangles: 66 horizontal intervals × 153 vertical.
function intervals(n: number) {
	return (n * Number.increment(n)) / 2
}
const ACROSS = intervals(COLS)
const RECTANGLES = ACROSS * intervals(HEIGHT / SIDE)
function rectangle(x0: number, y0: number, x1: number, y1: number) {
	return (intervals(y1) + y0) * ACROSS + intervals(x1) + x0
}

class Image {
	private readonly depth = new Float32Array(WIDTH * HEIGHT)
	private readonly blank = new Float32Array(WIDTH * HEIGHT)
	private readonly front = new Float32Array(TILES)
	private readonly back = new Float32Array(TILES)
	// The same tile rectangles recur across neighbouring pieces, shadows
	// and strokes. Cache depths only, never a camera or a visibility result.
	private readonly near = new Float32Array(RECTANGLES)
	private readonly far = new Float32Array(RECTANGLES)
	private readonly line = new Span()
	clear() {
		this.depth.set(this.blank)
	}

	paint(a: Point, b: Point, c: Point) {
		const area = (b.u - a.u) * (c.v - a.v) - (c.u - a.u) * (b.v - a.v)
		if (Math.abs(area) < 1e-6) return
		const top = larger(0, Math.ceil(smaller(a.v, smaller(b.v, c.v)) - 0.5))
		const bottom = smaller(HEIGHT, Number.increment(Math.floor(larger(a.v, larger(b.v, c.v)) - 0.5)))
		const gx = ((b.w - a.w) * (c.v - a.v) - (c.w - a.w) * (b.v - a.v)) / area
		const gy = ((c.w - a.w) * (b.u - a.u) - (b.w - a.w) * (c.u - a.u)) / area
		// The furthest corner, not the middle of each square.
		const back = 0.5 * (Math.abs(gx) + Math.abs(gy))
		const row = {y: top}
		while (row.y < bottom) {
			const y = row.y + 0.5
			this.line.left = 1e9
			this.line.right = -1e9
			this.line.cut(y, a, b)
			this.line.cut(y, b, c)
			this.line.cut(y, c, a)
			const left = larger(0, Math.ceil(this.line.left - 0.5))
			const right = smaller(WIDTH, Number.increment(Math.floor(this.line.right - 0.5)))
			const origin = a.w + (left + 0.5 - a.u) * gx + (y - a.v) * gy - back
			const at = {x: left}
			while (at.x < right) {
				const i = row.y * WIDTH + at.x
				const w = origin + (at.x - left) * gx
				if (w > f32(this.depth, i)) this.depth[i] = w
				at.x += 1
			}
			row.y += 1
		}
	}
	group() {
		for (const cache of [this.near, this.far]) {
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Float32Array's own in-place reset.
			cache.fill(-1)
		}
		const at = {high: 0, i: 0, low: 9, tile: 0, y: 0}
		while (at.tile < TILES) {
			const start = Math.floor(at.tile / COLS) * WIDTH * SIDE + (at.tile % COLS) * SIDE
			at.low = 9
			at.high = 0
			at.y = 0
			while (at.y < SIDE) {
				at.i = start + at.y * WIDTH
				const end = at.i + SIDE
				while (at.i < end) {
					const w = f32(this.depth, at.i)
					at.low = smaller(w, at.low)
					at.high = larger(w, at.high)
					at.i += 1
				}
				at.y += 1
			}
			this.front[at.tile] = at.high
			this.back[at.tile] = at.low
			at.tile += 1
		}
	}
	nearest(r: Bounds) {
		const x0 = Math.floor(r.x0 / SIDE)
		const x1 = Math.floor(r.x1 / SIDE)
		const y0 = Math.floor(r.y0 / SIDE)
		const y1 = Math.floor(r.y1 / SIDE)
		if (x0 > x1 || y0 > y1) return 0
		const key = rectangle(x0, y0, x1, y1)
		const known = f32(this.near, key)
		if (known >= 0) return known
		const scan = {max: 0, x: x0, y: y0}
		while (scan.y <= y1) {
			scan.x = x0
			while (scan.x <= x1) {
				scan.max = larger(scan.max, f32(this.front, scan.y * COLS + scan.x))
				scan.x += 1
			}
			scan.y += 1
		}
		this.near[key] = scan.max
		return scan.max
	}
	private furthest(x0: number, y0: number, x1: number, y1: number) {
		const key = rectangle(x0, y0, x1, y1)
		const known = f32(this.far, key)
		if (known >= 0) return known
		const scan = {min: Infinity, x: x0, y: y0}
		while (scan.y <= y1 && scan.min > 0) {
			scan.x = x0
			while (scan.x <= x1) {
				scan.min = smaller(scan.min, f32(this.back, scan.y * COLS + scan.x))
				scan.x += 1
			}
			scan.y += 1
		}
		this.far[key] = scan.min
		return scan.min
	}
	// `room` is how far the eye that asks may be from the one that saw this.
	covers(r: Bounds, inverse: number, dilation: number, room: number) {
		const mid = Math.floor((r.y0 + r.y1) / 2) * WIDTH + Math.floor((r.x0 + r.x1) / 2)
		if (r.x0 <= 0 || r.y0 <= 0 || r.x1 >= WIDTH || r.y1 >= HEIGHT || f32(this.depth, mid) <= inverse) return false
		// Which part of the way to the nearest wall the eye may have gone: past it, the wall hides nothing.
		const gone = room * this.nearest(r)
		if (gone >= 1) return false
		const margin = Math.ceil((gone / (1 - gone)) * 0.5 * dilation)
		const x0 = r.x0 - margin
		const x1 = r.x1 + margin
		const y0 = r.y0 - margin
		const y1 = r.y1 + margin
		// Nothing is known beyond the edge.
		if (x0 <= 0 || y0 <= 0 || x1 >= Number.decrement(WIDTH) || y1 >= Number.decrement(HEIGHT)) return false
		const broad = (x1 - x0) * (y1 - y0) > 150
		// If every touched tile is solid, each pixel in the smaller
		// rectangle is solid too. Otherwise keep its exact pixel test.
		const covered =
			this.furthest(Math.floor(x0 / SIDE), Math.floor(y0 / SIDE), Math.floor(x1 / SIDE), Math.floor(y1 / SIDE)) >
			inverse
		if (broad || covered) return covered
		const index = {y: y0}
		while (index.y <= y1) {
			const row = index.y * WIDTH
			const cursor = {at: row + x0}
			const end = row + x1
			while (cursor.at <= end) {
				if (f32(this.depth, cursor.at) <= inverse) return false
				cursor.at = Number.increment(cursor.at)
			}
			index.y = Number.increment(index.y)
		}
		return true
	}
}

function lower(extent: number, near: number, off: number, width: number) {
	return larger(0, Number.decrement(Math.floor((extent * (extent < 0 ? near : off) * 0.5 + 0.5) * width)))
}
function upper(extent: number, near: number, off: number, width: number) {
	return smaller(
		Number.decrement(width),
		Number.increment(Math.floor((extent * (extent < 0 ? off : near) * 0.5 + 0.5) * width))
	)
}

export class Mask {
	private readonly boxes: readonly Option.Option<Shape>[]
	private readonly image = new Image()
	private list: readonly Candidate[] = []
	private last: Vec3 = [0, 0, 0]
	private revision = -1
	private on = false
	private readonly points = Array.makeBy(64, () => ({u: 0, v: 0, w: 0, x: 0, y: 0, z: 0}))
	private readonly area: Bounds = {x0: 0, x1: 0, y0: 0, y1: 0}
	private readonly view = new Float32Array(16)
	private kx = 0
	private ky = 0
	private eye: Vec3 = [0, 0, 0]
	private shift: Vec3 = [0, 0, 0]
	constructor(models: readonly BlockModel[]) {
		this.boxes = Array.map(models, (model, i) =>
			i === 0 || i === 4 ? Option.some(new Shape(model)) : Option.none<Shape>()
		)
	}
	private room = 0
	// Who asks next, and how far that eye may still go.
	look(eye: Vec3, travel: number) {
		this.shift = [eye[0] - this.eye[0], eye[1] - this.eye[1], eye[2] - this.eye[2]]
		this.room = Math.hypot(this.shift[0], this.shift[1], this.shift[2]) + travel
	}
	begin(areas: readonly Walls[], revision: number, view: Float32Array, eye: Vec3, frame: Float32Array) {
		this.eye = eye
		this.shift = [0, 0, 0]
		this.view.set(view)
		this.kx = Math.hypot(f32(view, 0), f32(view, 8))
		this.ky = Math.hypot(f32(view, 1), f32(view, 5), f32(view, 9))
		if (this.revision !== revision || apart(eye, this.last) > 1) {
			this.revision = revision
			this.last = eye
			this.list = pipe(
				areas,
				Array.flatMap(area =>
					Array.flatMap(area.walls, box => {
						const x = box.at[0] + area.origin[0] - eye[0]
						const y = box.at[1] + area.origin[1] - eye[1]
						const z = box.at[2] + area.origin[2] - eye[2]
						const score = box.size / larger(4, x * x + y * y + z * z)
						return score > 0.004 ? [{box, origin: area.origin, score}] : []
					})
				),
				Array.sortWith(one => -one.score, Number.Order)
			)
		}
		this.on = false
		if (Array.isReadonlyArrayEmpty(this.list)) return
		this.image.clear()
		const count = {drawn: 0}
		for (const option of this.list) {
			if (this.draw(option, frame)) count.drawn = Number.increment(count.drawn)
			if (count.drawn === LIMIT) break
		}
		this.on = count.drawn > 0
		if (this.on) this.image.group()
	}
	private horizontal(x: number, z: number) {
		return x * f32(this.view, 0) + z * f32(this.view, 8)
	}
	private vertical(x: number, y: number, z: number) {
		return x * f32(this.view, 1) + y * f32(this.view, 5) + z * f32(this.view, 9)
	}
	private depth(x: number, y: number, z: number) {
		return x * f32(this.view, 3) + y * f32(this.view, 7) + z * f32(this.view, 11)
	}

	private open(frame: Float32Array, x: number, z: number, r: number) {
		const cursor = {i: 208}
		const end = 208 + 8 * f32(frame, 55)
		while (cursor.i < end) {
			const i: number = cursor.i
			if (
				Math.hypot(x + this.eye[0] - f32(frame, i), z + this.eye[2] - f32(frame, Number.increment(i))) - r <
				Math.hypot(f32(frame, i + 2), f32(frame, i + 3))
			) {
				return true
			}
			cursor.i += 8
		}
		return false
	}

	private draw(one: Candidate, frame: Float32Array) {
		const [x, y, z] = one.box.at
		const ox = x + one.origin[0] - this.eye[0]
		const oy = y + one.origin[1] - this.eye[1]
		const oz = z + one.origin[2] - this.eye[2]
		const radius: number = one.box.radius
		const back = this.depth(ox, oy, oz) + radius
		if (
			back < 0.2 ||
			Math.abs(this.horizontal(ox, oz)) > back + this.kx * radius ||
			Math.abs(this.vertical(ox, oy, oz)) > back + this.ky * radius
		) {
			return false
		}
		if (this.open(frame, ox, oz, radius)) return false
		const model = Option.getOrUndefined(this.boxes[one.box.mesh] ?? Option.none<Shape>())
		if (Predicate.isUndefined(model)) return false
		const centre: Vec3 = [ox, oy, oz]
		const [a, b, c] = one.box.axis
		Array.forEach(model.points, (point, i) => {
			const p = this.points[i]
			if (Predicate.isUndefined(p)) return
			const [u, v, w] = point
			const dx = a[0] * u + b[0] * v + c[0] * w + ox
			const dy = a[1] * u + b[1] * v + c[1] * w + oy
			const dz = a[2] * u + b[2] * v + c[2] * w + oz
			const d = this.depth(dx, dy, dz)
			p.x = Math.fround(dx)
			p.y = Math.fround(dy)
			p.z = Math.fround(dz)
			p.w = d < 0.12 ? 0 : Math.fround(1 / d)
			p.u = Math.fround(((this.horizontal(dx, dz) / d) * 0.5 + 0.5) * WIDTH)
			p.v = Math.fround(((this.vertical(dx, dy, dz) / d) * 0.5 + 0.5) * HEIGHT)
		})
		this.raster(model, centre)
		return true
	}

	private raster(model: Shape, centre: Vec3) {
		forRange(0, model.indices.length / 3, triangle => {
			const i = triangle * 3
			this.facing(model.indices[i] ?? 0, model.indices[Number.increment(i)] ?? 0, model.indices[i + 2] ?? 0, centre)
		})
	}
	// Test the camera and box centre against the same plane.
	private facing(first: number, second: number, third: number, centre: Vec3) {
		const a = this.points[first]
		const b = this.points[second]
		const c = this.points[third]
		if (Predicate.isUndefined(a) || Predicate.isUndefined(b) || Predicate.isUndefined(c)) return
		if (a.w <= 0 || b.w <= 0 || c.w <= 0) return
		const dx = b.x - a.x
		const x = c.x - a.x
		const dy = b.y - a.y
		const y = c.y - a.y
		const dz = b.z - a.z
		const z = c.z - a.z
		const nx = dy * z - dz * y
		const ny = dz * x - dx * z
		const nz = dx * y - dy * x
		const lens = nx * a.x + ny * a.y + nz * a.z
		if (lens * (lens - nx * centre[0] - ny * centre[1] - nz * centre[2]) < 0) this.image.paint(a, b, c)
	}

	private bounds(x: number, y: number, z: number, d: number, r: number) {
		const u = this.horizontal(x, z)
		const v = this.vertical(x, y, z)
		const near = 1 / (d - r)
		const off = 1 / (d + r)
		this.area.x0 = lower(u - r * this.kx, near, off, WIDTH)
		this.area.x1 = upper(u + r * this.kx, near, off, WIDTH)
		this.area.y0 = lower(v - r * this.ky, near, off, HEIGHT)
		this.area.y1 = upper(v + r * this.ky, near, off, HEIGHT)
	}
	behind(dx: number, dy: number, dz: number, r: number) {
		if (!this.on) return false
		const x = dx + this.shift[0]
		const y = dy + this.shift[1]
		const z = dz + this.shift[2]
		const d = this.depth(x, y, z)
		if (d - r < 3) return false
		this.bounds(x, y, z, d, r)
		return this.image.covers(this.area, 1 / (d - r), larger(WIDTH * this.kx, HEIGHT * this.ky), this.room)
	}
	clear(x: number, y: number, z: number, r: number) {
		if (!this.on) return true
		const d = this.depth(x, y, z)
		if (d - r < 0.3) return false
		this.bounds(x, y, z, d, r)
		return this.image.nearest(this.area) <= 1 / (d + r)
	}
}
