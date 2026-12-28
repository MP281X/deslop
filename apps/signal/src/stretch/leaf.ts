// Three authored crowns are shared by all the orange trees. One seed
// builds both resolutions, including the tilt and curl of each leaf.
import {Array, Number, Tuple} from 'effect'

import type {Form} from '#render/pack.ts'
import {cross, dot, moved, scaled, unit} from '#render/triple.ts'
import {clamp, forRange, larger} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

function normal(d: Vec3) {
	return unit([d[0], d[1] * 1.15 + 0.05, d[2]])
}
function polar(a: number, y: number) {
	const width = Math.sqrt(larger(0, 1 - y * y))
	return [Math.cos(a) * width, y, Math.sin(a) * width] satisfies Vec3
}
function uv(d: Vec3) {
	const y = Math.asin(clamp(d[1], -1, 1))
	return Tuple.make(Math.atan2(d[2], d[0]) * Math.cos(y) * 0.5, y * 0.5)
}
class Crown {
	private state: number
	private readonly vertices: Float32Array<ArrayBuffer>
	private readonly faces: Uint16Array<ArrayBuffer>
	private readonly bumps: readonly {readonly d: Vec3; readonly size: number}[]
	private points = 0
	private used = 0
	constructor(id: number) {
		const few = id > 3
		const leafCount = few ? 46 : 150
		const width = few ? 9 : 14
		const height = few ? 5 : 8
		this.state = (((Number.decrement(id) % 3) + 401) * 7919) % 2_147_483_647
		forRange(0, 4, () => {
			this.dice(0, 1)
		})
		this.bumps = Array.makeBy(9, () => ({
			d: polar(this.dice(0, 6.28), this.dice(-0.5, 0.95)),
			size: this.dice(0.1, 0.24)
		}))
		this.vertices = new Float32Array((Number.increment(width) * Number.increment(height) + leafCount * 4) * 8)
		this.faces = new Uint16Array((width * height + leafCount) * 6)
		this.skin(width, height)
		forRange(0, leafCount, i => this.leaf(i, leafCount))
	}
	private dice(low: number, high: number) {
		this.state = (this.state * 48_271) % 2_147_483_647
		return low + (high - low) * (this.state / 2_147_483_647)
	}
	private surface(d: Vec3) {
		const rough = Array.reduce(this.bumps, 0.8, (sum, b) => sum + b.size * larger(0, dot(d, b.d)) ** 9)
		const r = (d[1] < 0 ? rough * (1 + 0.3 * d[1]) : rough) * 0.5
		return [d[0] * r, d[1] * r * 0.74, d[2] * r] satisfies Vec3
	}
	private vertex(at: Vec3, n: Vec3, u: number, v: number) {
		const i = this.points
		this.vertices.set([...at, ...n, u, v], i * 8)
		this.points = Number.increment(i)
		return i
	}
	private quad(a: number, b: number, c: number, d: number) {
		this.faces.set([a, b, c, a, c, d], this.used)
		this.used += 6
	}
	private skin(width: number, height: number) {
		const stride = Number.increment(width)
		forRange(0, Number.increment(height), j => {
			const y = -Math.cos((j / height) * Math.PI)
			forRange(0, stride, i => {
				const d = polar(((i + (j % 2) * 0.5) / width) * 2 * Math.PI, y)
				this.vertex(this.surface(d), normal(d), ...uv(d))
				if (j < height && i < width) {
					const a = j * stride + i
					const b = Number.increment(a)
					const c = b + stride
					const e = a + stride
					this.faces.set(j % 2 === 1 ? [a, e, b, b, e, c] : [a, c, b, a, e, c], this.used)
					this.used += 6
				}
			})
		})
	}
	private leaf(i: number, total: number) {
		const seed = polar(i * 2.399963, -0.72 + (1.66 * (i + 0.5)) / total)
		const d = unit([seed[0] + this.dice(-0.1, 0.1), seed[1], seed[2] + this.dice(-0.1, 0.1)])
		const p = moved(this.surface(d), d, -0.012)
		const n = normal(d)
		const t = unit(cross(d, [0, 1, 0.01]))
		const down = cross(t, d)
		const way = unit(moved(moved(scaled(t, this.dice(-1, 1)), down, -this.dice(0.1, 1)), d, this.dice(0.25, 0.75)))
		const wide = unit(cross(way, d))
		const length = this.dice(0.085, 0.15) * (total < 100 ? 1.5 : 1)
		const w = length * this.dice(0.26, 0.36) * (total < 100 ? 1.15 : 1)
		const [u, v] = uv(d)
		const middle = moved(p, way, length * 0.45)
		this.quad(
			this.vertex(p, n, u, v),
			this.vertex(moved(middle, wide, w), unit(moved(n, wide, 0.3)), u + w, v),
			this.vertex(moved(moved(p, way, length), d, -length * 0.18), n, u, v + length),
			this.vertex(moved(middle, wide, -w), unit(moved(n, wide, -0.3)), u - w, v)
		)
	}
	form() {
		return {edges: new Float32Array(), i: this.faces, v: this.vertices} satisfies Form
	}
}

export function leaves(id: number) {
	return new Crown(id).form()
}
