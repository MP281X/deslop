// One search is spread over 36 steps. Its inputs alone are on the tape: after a
// rewind the same search can finish in one step and produce the same corners.
import {Array, MutableRef, Number, Option, Order, Predicate, pipe, Tuple, Function} from 'effect'

import {exactAtan2, exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Land} from './land.ts'
import {larger, smaller} from './math.ts'
import {CELL, DROP, barred, terrain, visible} from './terrain.ts'
import type {Floor, Passage, Terrain} from './terrain.ts'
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
		if (Predicate.isUndefined(last)) return first
		this.heap.length -= 1
		if (!this.empty) this.settle(last)
		return first
	}
	private score(at: number) {
		return this.heap[at]?.score ?? Infinity
	}
	// From the top down to where nothing under it is better.
	private settle(node: Node) {
		const cursor = MutableRef.make(0)
		for (;;) {
			const left = Number.increment(2 * cursor.current)
			const next = this.score(Number.increment(left)) < this.score(left) ? Number.increment(left) : left
			const child = this.heap[next]
			if (Predicate.isUndefined(child) || child.score >= node.score) break
			this.heap[cursor.current] = child
			cursor.current = next
		}
		this.heap[cursor.current] = node
	}
}

function distance(from: Vec, to: Vec) {
	return exactHypot(from.x - to.x, from.z - to.z)
}

export class Search {
	get current() {
		return this.grid.current
	}

	private readonly grid: Terrain
	private readonly land: Land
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

	constructor(me: Fighter, start: Vec, end: Vec, bars: Float64Array) {
		this.land = me.land
		this.grid = terrain(me.land, me.feel.ground)
		this.start = start
		this.end = end
		this.bars = bars
		this.i = Number.round((start.x + end.x) / 2 / CELL, 0)
		this.j = Number.round((start.z + end.z) / 2 / CELL, 0)
		this.far = smaller(39, larger(13, distance(start, end) / 2 + 6) / CELL)
		// First walk, then drop, and only then start from any nearby floor.
		for (const mode of [0, 1, 2]) this.begin(mode)
	}

	private begin(mode: number) {
		const i = Number.round(this.start.x / CELL, 0)
		const j = Number.round(this.start.z / CELL, 0)
		for (const ring of STARTS) {
			if (!this.queue.empty) return
			for (const offset of ring) this.seed(i + offset.x, j + offset.z, mode)
		}
	}

	private seed(i: number, j: number, mode: number) {
		const places = this.grid.floors(i, j)
		if (barred(this.bars, i * CELL, j * CELL, mode === 1 ? 0.7 : 0.4)) return
		if (mode === 1) {
			this.seedDrop(places)
			return
		}
		const floor = Option.getOrUndefined(this.grid.level(places, this.start.y))
		if (Predicate.isUndefined(floor)) return
		if (mode === 0 && !this.grid.straight(this.start, floor.at, this.bars, {from: 0.3, to: 0})) return
		const cost = distance(this.start, floor.at)
		this.add({cost, floor, kind: 0}, cost, 0)
	}

	private seedDrop(places: readonly Floor[]) {
		const floor = Option.getOrUndefined(Array.findLast(places, place => place.at.y - this.start.y <= -0.5))
		if (Predicate.isUndefined(floor) || floor.at.y - this.start.y < -DROP) return
		const d = distance(this.start, floor.at)
		if (d > 0.3 && this.opens(floor.at, Math.floor(d / 0.3))) this.add({cost: d + 1.5, floor, kind: 2}, d + 1.5, 2)
	}

	// Free as high as he stands, all the way to over there.
	private opens(end: Vec, steps: number) {
		const start: Vec = this.start
		return Array.every(Array.range(1, steps), i =>
			this.grid.overhead(start.x + ((end.x - start.x) * i) / steps, start.z + ((end.z - start.z) * i) / steps, start.y)
		)
	}

	private add(edge: Passage, cost: number, used: number, parent = Option.none<Node>()) {
		const floor: Floor = edge.floor
		if ((floor.i - this.i) ** 2 + (floor.j - this.j) ** 2 > this.far ** 2 || this.all.length >= LIMIT) return
		const old = this.nodes.get(floor)?.[used]
		if (Predicate.isNotUndefined(old) && (old.done || old.cost <= cost)) return
		const node = old ?? this.meet(floor, used)
		node.cost = cost
		node.kind = edge.kind
		node.parent = parent
		node.score = cost + distance(floor.at, this.end)
		this.queue.insert(node)
	}

	private meet(floor: Floor, used: number) {
		const node: Node = {cost: 0, done: false, floor, kind: 0, parent: Option.none(), score: 0, used}
		const group = this.nodes.get(floor) ?? []
		group[used] = node
		this.nodes.set(floor, group)
		this.all[this.all.length] = node
		return node
	}

	run(count: number) {
		const left = MutableRef.make(count)
		while (left.current > 0 && Option.isNone(this.found)) {
			const node = this.queue.take()
			if (Predicate.isUndefined(node)) return
			if (!node.done) {
				node.done = true
				MutableRef.decrement(left)
				this.visit(node)
			}
		}
	}

	private visit(node: Node) {
		const at: Vec = node.floor.at
		const from = Option.some(node)
		if ((at.x - this.end.x) ** 2 + (at.z - this.end.z) ** 2 < 2.25 && Math.abs(at.y - this.end.y) < 0.95) {
			this.found = from
			return
		}
		for (const edge of this.grid.passages(node.floor)) {
			// One climb and one drop at most.
			const again = edge.kind !== 0 && (node.used === edge.kind || node.used === 3)
			const wide = edge.kind === 0 ? 0.4 : 0.7
			if (!again && !barred(this.bars, edge.floor.at.x, edge.floor.at.z, wide)) {
				this.add(edge, node.cost + edge.cost, node.used + edge.kind, from)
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
		const free = (k: number) => this.grid.straight(from, chain[k]?.floor.at ?? from, this.bars, {from: 0.2, to: 0})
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

	// Where he could wait: visited, without having climbed.
	private get candidates() {
		return Array.filter(this.all, node => node.done && node.used % 2 === 0)
	}

	private nearest(home: Vec) {
		const near = Array.filter(this.candidates, node => distance(node.floor.at, home) < 2)
		if (!Array.isArrayNonEmpty(near)) return Option.none<Node>()
		return Option.some(
			Array.min(
				near,
				Order.mapInput(Number.Order, (node: Node) => distance(node.floor.at, home))
			)
		)
	}

	// In which of sixteen directions from the obstacle's centre.
	private side(at: Vec) {
		return (Math.floor((exactAtan2(at.x - this.end.x, at.z - this.end.z) / Math.PI) * 8) + 16) % 16
	}

	// How far the foot of the obstacle is from its centre in each of them.
	private outline() {
		const foot = Array.makeBy(16, Function.constant(1e9))
		for (const node of this.all) {
			const i = this.side(node.floor.at)
			if (node.done) foot[i] = smaller(foot[i] ?? 1e9, distance(node.floor.at, this.end))
		}
		return foot
	}

	// Wait below, in sight, clear of the others.
	private wait(others: readonly Vec[], home: Option.Option<Vec>) {
		const near = Option.flatMap(home, at => this.nearest(at))
		if (Option.isSome(near)) return near
		const foot = this.outline()
		const candidates = this.candidates
		for (const node of candidates) {
			const at: Vec = node.floor.at
			const d = distance(at, this.end) - (foot[this.side(at)] ?? 0)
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
			Array.findFirst(node => visible(this.land, node.floor.at, this.end)),
			Option.orElse(() => Array.head(best))
		)
	}
}
