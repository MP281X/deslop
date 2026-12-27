import {Array, Number, Option, Predicate, pipe} from 'effect'

import {AREA, cell, east, mm, N, neighbours, south} from './relief.ts'
import type {Relief} from './relief.ts'

import {clamp, forRange, lerp, soft} from '#rules/math.ts'

export type Point = {x: number; z: number}
export type Site = Point & {d: number; y: number}
export type Station = Site & {u: number; v: number; w: number}
export type Link = {a: number; b: number; high: boolean; path: Station[]}
export function dist(a: Point, b: Point) {
	return Math.hypot(a.x - b.x, a.z - b.z)
}
export function district(type: number, x: number, z: number) {
	if (type === 0) {
		if (z > 100) return 2
		return x < 0 ? 0 : 1
	}
	if (type === 1 ? x * x + z * z < 248 ** 2 : x + z * 0.49 < -180) return 0
	return z < 0 ? 1 : 2
}

// An A* frontier reused between routes. Cells are re-opened when a gentler approach wins.
class Frontier {
	private readonly index = new Int32Array(AREA)
	private readonly score = new Float64Array(AREA)
	size = 0
	offer(i: number, c: number) {
		const at = {k: this.size}
		this.size = Number.increment(this.size)
		while (at.k > 0) {
			const j = Math.floor(Number.decrement(at.k) / 2)
			if ((this.score[j] ?? 0) <= c) break
			this.copy(at.k, j)
			at.k = j
		}
		this.index[at.k] = i
		this.score[at.k] = c
	}
	private copy(to: number, from: number) {
		this.index[to] = this.index[from] ?? 0
		this.score[to] = this.score[from] ?? 0
	}
	take() {
		const first = this.index[0] ?? 0
		const at = {k: 0}
		this.size = Number.decrement(this.size)
		while (Number.increment(at.k * 2) < this.size) {
			const right = at.k * 2 + 2
			const left = Number.decrement(right)
			const j = right < this.size && (this.score[right] ?? 0) < (this.score[left] ?? 0) ? right : left
			if ((this.score[j] ?? 0) >= (this.score[this.size] ?? 0)) break
			this.copy(at.k, j)
			at.k = j
		}
		this.copy(at.k, this.size)
		return first
	}
}

export class Router {
	private readonly cost = new Float64Array(AREA)
	private readonly prev = new Int32Array(AREA)
	private readonly open = new Frontier()
	private readonly used = new Uint8Array(AREA)
	private readonly relief: Relief
	constructor(land: Relief) {
		this.relief = land
	}
	private costOf(p: number, d: number, penalty: number) {
		const i = p + d
		const y = this.relief.H[i] ?? 0
		const grade = Number.max(0, this.relief.H[p] ?? 0) - Number.max(0, y)
		return (
			(this.cost[p] ?? 0) +
			(Math.abs(d) === 1 || Math.abs(d) === N ? 4 : 5.657) +
			penalty * (grade * grade * 0.89 + (y < 0 ? 3.5 : 0) + (this.used[i] ?? 0) * 5)
		)
	}
	private expand(p: number, a: Site, b: Site, penalty: number) {
		for (const d of neighbours) {
			const i = p + d
			const x = east(i)
			const z = south(i)
			if (Math.abs(x) <= 480 && Math.abs(z) <= 480 && z >= Number.min(a.z, b.z) - 4) {
				const c = this.costOf(p, d, penalty)
				if (c < (this.cost[i] ?? Infinity)) {
					this.prev[i] = p
					this.cost[i] = c
					this.open.offer(i, c + dist({x, z}, b) * 1.03)
				}
			}
		}
	}
	private find(a: Site, b: Site, penalty: number) {
		const start = cell(a.x, a.z)
		const goal = cell(b.x, b.z)

		forRange(0, AREA, i => {
			this.cost[i] = Infinity
		})
		this.prev[start] = -1
		this.open.size = 0
		this.open.offer(start, 0)
		this.cost[start] = 0
		while (this.open.size > 0) {
			const p = this.open.take()
			if (p === goal) break
			this.expand(p, a, b, penalty)
		}
		return Array.reverse(
			Array.unfold(goal, i =>
				i < 0 ? Option.none() : Option.some([{x: east(i), z: south(i)}, this.prev[i] ?? -1] as const)
			)
		)
	}
	route(a: Site, b: Site, options: {high: boolean}) {
		const guide = this.find(a, b, options.high ? 0.13 : 1)
		forRange(0, 11, () => {
			pipe(
				guide,
				Array.map((p, i) => {
					const l = guide[Number.decrement(i)]
					const r = guide[Number.increment(i)]
					if (Predicate.isUndefined(l) || Predicate.isUndefined(r)) return p
					return {x: (l.x + 2 * p.x + r.x) / 4, z: (l.z + 2 * p.z + r.z) / 4}
				}),
				Array.forEach((p, i) => {
					guide[i] = p
				})
			)
		})

		const count = {carried: 0}
		const path = pipe(
			guide,
			Array.drop(1),
			Array.flatMap((q, j) => {
				const p = guide[j] ?? a
				const len = dist(p, q)
				if (count.carried >= len) {
					count.carried -= len
					return []
				}
				const samples = pipe(
					len - count.carried,
					Math.ceil,
					Array.makeBy(() => {
						const x = mm(lerp(p.x, q.x, count.carried / len))
						const z = mm(lerp(p.z, q.z, count.carried / len))
						count.carried = Number.increment(count.carried)
						return {
							d: district(this.relief.type, x, z),
							u: 0,
							v: 0,
							w: 0,
							x,
							y: Number.max(3, (this.relief.H[cell(x, z)] ?? 0) + 0.56),
							z
						}
					})
				)
				count.carried -= len
				return samples
			}),
			Array.append({...b, u: 0, v: 0, w: 0})
		)
		const end = Number.decrement(path.length)
		forRange(0, path.length, i => {
			const p = path[i]
			if (Predicate.isUndefined(p)) return
			const l = path[Number.max(0, i - 3)] ?? a
			const r = path[Number.min(end, i + 3)] ?? b
			const len = Number.max(0.001, dist(l, r))
			p.u = mm((r.z - l.z) / len)
			p.v = mm((l.x - r.x) / len)
			const edge = Number.min(i, end - i)
			p.w = mm(
				(options.high ? 2.54 : ([3.92, 2.38, 3.04][p.d] ?? 3)) +
					0.27 * Math.sin(i * 0.055 + this.relief.phase) +
					Number.max(0, 16 - edge) * 0.29
			)
			if (edge < 16) p.y = i < end / 2 ? a.y : b.y
			if (edge > 18) {
				const k = cell(p.x, p.z)
				this.used[k] = 1
				for (const d of neighbours) this.used[k + d] = 1
			}
		})

		forRange(0, 4, () => {
			const heights = Array.map(path, (p, i) => {
				if (i <= 14 || i >= path.length - 15) return p.y
				const sum = {y: 0}
				forRange(i - 8, i + 9, k => {
					sum.y += path[k]?.y ?? 0
				})
				return sum.y / 17
			})
			forRange(0, path.length, i => {
				const p = path[i]
				if (Predicate.isUndefined(p)) return
				p.y = heights[i] ?? p.y
			})
		})

		if (options.high) {
			forRange(0, path.length, i => {
				const p = path[i]
				if (Predicate.isUndefined(p)) return
				p.y += 13 * soft(Number.min(i - 14, end - i - 14) / 52)
			})
		}
		return path
	}
}
export function terrace(links: Link[], sites: Site[]) {
	forRange(0, 6, () => {
		for (const link of links) {
			const a = sites[link.a]
			const b = sites[link.b]
			const rise = 0.286 * (link.path.length - 31)
			if (Predicate.isNotUndefined(a) && Predicate.isNotUndefined(b)) {
				if (a.y > b.y + rise) a.y = mm(b.y + rise)
				if (b.y > a.y + rise) b.y = mm(a.y + rise)
			}
		}
	})
	for (const entry of links) {
		const from = sites[entry.a]?.y ?? 0
		const to = sites[entry.b]?.y ?? 0
		const slope = {last: from}
		forRange(0, entry.path.length, i => {
			const p = entry.path[i]
			if (Predicate.isUndefined(p)) return
			const reach = Number.max(0, entry.path.length - 15 - i) * 0.289
			p.y = i <= 14 ? from : mm(clamp(clamp(p.y, to - reach, to + reach), slope.last - 0.289, slope.last + 0.289))
			slope.last = p.y
		})
	}
}
