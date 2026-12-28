// A conservative depth image from the nearest solid walls. A complete rectangle,
// including the room needed for the moving eye, has to lie behind the wall.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {BlockModel} from './pack.ts'
import {apart} from './triple.ts'

import {atNum, forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const WIDTH = 88
const HEIGHT = 136
const SIDE = 8
const COLS = WIDTH / SIDE
const TILES = (COLS * HEIGHT) / SIDE
// Limit the work in a dense street, even when approaching from above.
const LIMIT = 72
export const TRAVEL = 0.13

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
			const x = atNum(model.v, i)
			const y = atNum(model.v, Number.increment(i))
			const z = atNum(model.v, i + 2)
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
class Image {
	private readonly depth = new Float32Array(WIDTH * HEIGHT)
	private readonly blank = new Float32Array(WIDTH * HEIGHT)
	private readonly front = new Float32Array(TILES)
	private readonly back = new Float32Array(TILES)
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
		forRange(top, bottom, y => {
			this.line.left = 1e9
			this.line.right = -1e9
			this.line.cut(y + 0.5, a, b)
			this.line.cut(y + 0.5, b, c)
			this.line.cut(y + 0.5, c, a)
			const left = larger(0, Math.ceil(this.line.left - 0.5))
			const right = smaller(WIDTH, Number.increment(Math.floor(this.line.right - 0.5)))
			const origin = a.w + (left + 0.5 - a.u) * gx + (y + 0.5 - a.v) * gy - back
			forRange(left, right, x => {
				const i = y * WIDTH + x
				const w = origin + (x - left) * gx
				if (w > atNum(this.depth, i)) this.depth[i] = w
			})
		})
	}
	group() {
		forRange(0, TILES, i => {
			const start = Math.floor(i / COLS) * WIDTH * SIDE + (i % COLS) * SIDE
			const span = {high: 0, low: 9}
			forRange(0, SIDE, y => {
				const row = start + y * WIDTH
				forRange(row, row + SIDE, j => {
					const w = atNum(this.depth, j)
					span.low = smaller(w, span.low)
					span.high = larger(w, span.high)
				})
			})
			this.front[i] = span.high
			this.back[i] = span.low
		})
	}
	nearest(r: Bounds) {
		const x0 = Math.floor(r.x0 / SIDE)
		const x1 = Math.floor(r.x1 / SIDE)
		const y0 = Math.floor(r.y0 / SIDE)
		const y1 = Math.floor(r.y1 / SIDE)
		const scan = {max: 0}
		forRange(y0, Number.increment(y1), y => {
			forRange(y * COLS + x0, Number.increment(y * COLS + x1), i => {
				scan.max = larger(scan.max, atNum(this.front, i))
			})
		})
		return scan.max
	}

	covers(r: Bounds, inverse: number, dilation: number) {
		if (r.x1 < r.x0 || r.y1 < r.y0) return false
		const mid = Math.floor((r.y0 + r.y1) / 2) * WIDTH + Math.floor((r.x0 + r.x1) / 2)
		if (atNum(this.depth, mid) <= inverse) return false
		const margin = Math.ceil(TRAVEL * this.nearest(r) * 0.5 * dilation)
		const x0 = larger(0, r.x0 - margin)
		const x1 = smaller(Number.decrement(WIDTH), r.x1 + margin)
		const y0 = larger(0, r.y0 - margin)
		const y1 = smaller(Number.decrement(HEIGHT), r.y1 + margin)
		const broad = (x1 - x0) * (y1 - y0) > 150
		const size = broad ? SIDE : 1
		const width = broad ? COLS : WIDTH
		const values = broad ? this.back : this.depth
		const index = {y: Math.floor(y0 / size)}
		while (index.y <= Math.floor(y1 / size)) {
			const row = index.y * width
			const cursor = {at: row + Math.floor(x0 / size)}
			const end = row + Math.floor(x1 / size)
			while (cursor.at <= end) {
				if (atNum(values, cursor.at) <= inverse) return false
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
	drift(eye: Vec3) {
		this.shift = [eye[0] - this.eye[0], eye[1] - this.eye[1], eye[2] - this.eye[2]]
	}
	begin(areas: readonly Walls[], revision: number, view: Float32Array, eye: Vec3, frame: Float32Array) {
		this.eye = eye
		this.shift = [0, 0, 0]
		this.view.set(view)
		this.kx = Math.hypot(atNum(view, 0), atNum(view, 8))
		this.ky = Math.hypot(atNum(view, 1), atNum(view, 5), atNum(view, 9))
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
		return x * atNum(this.view, 0) + z * atNum(this.view, 8)
	}
	private vertical(x: number, y: number, z: number) {
		return x * atNum(this.view, 1) + y * atNum(this.view, 5) + z * atNum(this.view, 9)
	}
	private depth(x: number, y: number, z: number) {
		return x * atNum(this.view, 3) + y * atNum(this.view, 7) + z * atNum(this.view, 11)
	}

	private open(frame: Float32Array, x: number, z: number, r: number) {
		const cursor = {i: 208}
		const end = 208 + 8 * atNum(frame, 55)
		while (cursor.i < end) {
			const i: number = cursor.i
			if (
				Math.hypot(x + this.eye[0] - atNum(frame, i), z + this.eye[2] - atNum(frame, Number.increment(i))) - r <
				Math.hypot(atNum(frame, i + 2), atNum(frame, i + 3))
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
			this.facing(
				atNum(model.indices, i),
				atNum(model.indices, Number.increment(i)),
				atNum(model.indices, i + 2),
				centre
			)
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
		return this.image.covers(this.area, 1 / (d - r), larger(WIDTH * this.kx, HEIGHT * this.ky))
	}
	clear(x: number, y: number, z: number, r: number) {
		if (!this.on) return true
		const d = this.depth(x, y, z)
		if (d - r < 0.3) return false
		this.bounds(x, y, z, d, r)
		return this.image.nearest(this.area) <= 1 / (d + r)
	}
}
