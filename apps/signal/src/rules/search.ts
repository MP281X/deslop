// One search is spread over 36 steps. Its inputs alone are on the tape: after a
// rewind the same search can finish in one step and produce the same corners.
import {Array, MutableRef, Number, Option, Predicate, pipe, Tuple, Function} from 'effect'

import {exactAtan2, exactHypot} from './exact.ts'
import type {Land} from './land.ts'
import {larger, smaller} from './math.ts'
import {CELL, DROP, barred, floors, level, overhead, passages, straight, terrain, visible} from './terrain.ts'
import type {Floor, Terrain} from './terrain.ts'
import type {Vec} from './vector.ts'

// At most this many visited places per search.
const LIMIT = 5200
const STARTS = Array.flatMap([1, 2, 3], radius => {
	const offsets = Array.range(-radius, radius)
	return [Array.flatMap(offsets, x => Array.map(offsets, z => ({x, z})))]
})

type Node = {
	cost: number
	done: boolean
	readonly floor: Floor
	kind: number
	parent: Option.Option<Node>
	score: number
	readonly used: number
}

class Queue {
	private readonly heap = Array.empty<Node>()
	get empty() {
		return Array.isArrayEmpty(this.heap)
	}
	insert(node: Node) {
		const cursor = MutableRef.make(this.heap.length)
		while (cursor.current > 0) {
			const parent = Math.floor(Number.decrement(cursor.current) / 2)
			const other = this.heap[parent]
			if (Predicate.isUndefined(other) || other.score <= node.score) break
			this.heap[cursor.current] = other
			cursor.current = parent
		}
		this.heap[cursor.current] = node
	}
	take() {
		const first = this.heap[0]
		const last = this.heap[Number.decrement(this.heap.length)]
		if (Predicate.isNotUndefined(last)) this.heap.length -= 1
		if (Predicate.isUndefined(last) || this.empty) return first
		const cursor = MutableRef.make(0)
		for (;;) {
			const left = Number.increment(2 * cursor.current)
			const a = this.heap[left]
			const b = this.heap[Number.increment(left)]
			if (Predicate.isUndefined(a)) break
			const right = Predicate.isNotUndefined(b) && b.score < a.score
			const child = right ? b : a
			if (child.score >= last.score) break
			this.heap[cursor.current] = child
			cursor.current = right ? Number.increment(left) : left
		}
		this.heap[cursor.current] = last
		return first
	}
}

function openDrop(land: Land, start: Vec, end: Vec, d: number) {
	if (d <= 0.3) return false
	const steps = larger(1, Math.floor(d / 0.3))
	return Array.every(Array.range(1, steps), i =>
		overhead(land, start.x + ((end.x - start.x) * i) / steps, start.z + ((end.z - start.z) * i) / steps, start.y)
	)
}

function distance(from: Vec, to: Vec) {
	return exactHypot(from.x - to.x, from.z - to.z)
}

export class Search {
	private readonly grid: Terrain
	private readonly start: Vec
	private readonly end: Vec
	private readonly bars: Float64Array
	private readonly queue = new Queue()
	private readonly nodes = new WeakMap<Floor, Node[]>()
	private readonly all = Array.empty<Node>()
	private readonly i: number
	private readonly j: number
	private readonly far: number
	private found = Option.none<Node>()

	constructor(land: Land, start: Vec, end: Vec, bars: Float64Array) {
		this.grid = terrain(land)
		this.start = start
		this.end = end
		this.bars = bars
		this.i = Number.round((start.x + end.x) / 2 / CELL, 0)
		this.j = Number.round((start.z + end.z) / 2 / CELL, 0)
		this.far = smaller(39, larger(13, distance(start, end) / 2 + 6) / CELL)
		// First walk, then drop, and only then start from any nearby floor.
		for (const mode of [0, 1, 2]) {
			for (const ring of STARTS) {
				if (!this.queue.empty) return
				for (const offset of ring) {
					this.seed(Number.round(start.x / CELL, 0) + offset.x, Number.round(start.z / CELL, 0) + offset.z, mode)
				}
			}
		}
	}

	private seed(i: number, j: number, mode: number) {
		const places = floors(this.grid, i, j)
		if (barred(this.bars, i * CELL, j * CELL, mode === 1 ? 0.7 : 0.4)) return
		if (mode === 1) {
			const drop = Option.getOrUndefined(Array.findLast(places, place => place.at.y - this.start.y <= -0.5))
			if (Predicate.isUndefined(drop) || drop.at.y - this.start.y < -DROP) return
			const d = distance(this.start, drop.at)
			if (openDrop(this.grid.land, this.start, drop.at, d)) this.add(drop, 2, 2, d + 1.5)
			return
		}
		const next = Option.getOrUndefined(level(places, this.start.y))
		if (
			Predicate.isNotUndefined(next) &&
			(mode !== 0 || straight(this.grid.land, this.start, next.at, this.bars, 0.3, 0))
		) {
			this.add(next, 0, 0, distance(this.start, next.at))
		}
	}

	private add(floor: Floor, used: number, kind: number, cost: number, parent = Option.none<Node>()) {
		if ((floor.i - this.i) ** 2 + (floor.j - this.j) ** 2 > this.far ** 2 || this.all.length >= LIMIT) return
		const group = this.nodes.get(floor) ?? []
		const old = group[used]
		const node: Node = old ?? {cost, done: false, floor, kind, parent, score: 0, used}
		if (Predicate.isNotUndefined(old)) {
			if (node.done || node.cost <= cost) return
			node.cost = cost
			node.parent = parent
			node.kind = kind
		} else {
			group[used] = node
			this.nodes.set(floor, group)
			this.all[this.all.length] = node
		}
		node.score = cost + distance(floor.at, this.end)
		this.queue.insert(node)
	}

	run(count: number) {
		const left = MutableRef.make(count)
		while (left.current > 0 && Option.isNone(this.found)) {
			const node = this.queue.take()
			if (Predicate.isUndefined(node)) return
			if (!node.done) {
				node.done = true
				MutableRef.decrement(left)
				const point: Vec = node.floor.at
				if ((point.x - this.end.x) ** 2 + (point.z - this.end.z) ** 2 < 2.25 && Math.abs(point.y - this.end.y) < 0.95) {
					this.found = Option.some(node)
					return
				}
				this.expand(node)
			}
		}
	}

	private expand(node: Node) {
		for (const edge of passages(this.grid, node.floor)) {
			if (
				(edge.kind === 0 || (node.used !== edge.kind && node.used !== 3)) &&
				!barred(this.bars, edge.floor.at.x, edge.floor.at.z, edge.kind === 0 ? 0.4 : 0.7)
			) {
				this.add(edge.floor, node.used + edge.kind, edge.kind, node.cost + edge.cost, Option.some(node))
			}
		}
	}
	result(out: Float64Array, others: readonly Vec[], home: Option.Option<Vec>, tries: number) {
		this.run(Infinity)
		const found = Option.isSome(this.found) && tries < 5
		const chain = Array.unfold(found ? this.found : this.wait(others, home), current =>
			Option.map(current, node => Tuple.make(node, node.parent))
		)
		const length = this.write(Array.reverse(chain), out)
		return found ? length : -length
	}

	private corner(chain: readonly Node[], from: Vec, index: number) {
		if (chain[index]?.kind !== 0) return index
		const right = MutableRef.make(index)
		while (chain[Number.increment(right.current)]?.kind === 0) MutableRef.increment(right)
		const free = (k: number) => straight(this.grid.land, from, chain[k]?.floor.at ?? from, this.bars, 0.2, 0)
		if (right.current === index || free(right.current)) return right.current
		const left = MutableRef.make(index)
		while (right.current - left.current > 1) {
			const mid = Math.floor((left.current + right.current) / 2)
			if (free(mid)) left.current = mid
			else right.current = mid
		}
		return left.current
	}

	private write(chain: readonly Node[], out: Float64Array) {
		const cursor = {from: this.start, index: 0, n: 0}
		while (cursor.index < chain.length && cursor.n < out.length / 4) {
			const last = this.corner(chain, cursor.from, cursor.index)
			const corner = chain[last]
			if (Predicate.isUndefined(corner)) break
			cursor.from = corner.floor.at
			out.set([cursor.from.x, cursor.from.z, cursor.from.y, corner.kind], cursor.n * 4)
			cursor.n += 1
			cursor.index = Number.increment(last)
		}
		return cursor.n
	}

	private nearest(home: Vec) {
		const best = MutableRef.make(Option.none<Node>())
		const far = MutableRef.make(2)
		for (const node of this.all) {
			const d = distance(node.floor.at, home)
			if (node.done && node.used % 2 === 0 && d < far.current) {
				best.current = Option.some(node)
				far.current = d
			}
		}
		return best.current
	}

	// Wait below, in sight, clear of the others. Score the distance from the
	// foot of the obstacle in sixteen directions rather than from its centre.
	private wait(others: readonly Vec[], home: Option.Option<Vec>) {
		const near = Option.flatMap(home, at => this.nearest(at))
		if (Option.isSome(near)) return near
		const foot = Array.makeBy(16, Function.constant(1e9))
		const side = (at: Vec) => (Math.floor((exactAtan2(at.x - this.end.x, at.z - this.end.z) / Math.PI) * 8) + 16) % 16
		for (const node of this.all) {
			if (node.done) {
				const at: Vec = node.floor.at
				const i = side(at)
				foot[i] = smaller(foot[i] ?? 1e9, distance(at, this.end))
			}
		}
		const candidates = Array.filter(this.all, node => node.done && node.used % 2 === 0)
		for (const node of candidates) {
			const at: Vec = node.floor.at
			const d = distance(at, this.end) - (foot[side(at)] ?? 0)
			const gap = larger(0, 6.2 - d) + larger(0, d - 8.5)
			node.score = gap + larger(0, Number.decrement(node.cost)) * 0.15 + (node.used === 0 ? 0 : 2)
			for (const other of others) node.score += larger(0, 5 - distance(other, at)) * 0.8
		}
		const best = pipe(
			candidates,
			Array.sortWith((node: Node) => node.score, Number.Order),
			Array.take(10)
		)
		return pipe(
			best,
			Array.findFirst(node => visible(this.grid.land, node.floor.at, this.end)),
			Option.orElse(() => Array.head(best))
		)
	}
}
