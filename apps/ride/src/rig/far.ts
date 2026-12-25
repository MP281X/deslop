// What is far away needs fewer triangles. Every shape has a few lists of them, each lighter than the one before, and is drawn with the lightest whose worst corner is off by less than one sees.
import {Array, Function, Number, Predicate, pipe} from 'effect'

import {length} from './space.ts'

// A corner is eight numbers. The last two end with the step at which it folds, and into which other one, see src/sculpt/lighter.ts.
const SIZE = 8
// A list is worth having when it is this much shorter than the one before.
const SHORTER = 0.85
// The most bones a figure has.
const BONES = 24
const AXES = [0, 1, 2]

// Where a list begins in the buffer, its corners, how many of them are the skin, and how far off it may be, in the shape's own units.
export type List = {readonly at: number; readonly count: number; readonly off: number; readonly outside: number}

// The ball around what one bone carries, in the clay.
export type Ball = {
	readonly bone: number
	readonly reach: number
	readonly x: number
	readonly y: number
	readonly z: number
}

export type ListsOptions = {
	readonly corners: Uint16Array
	// How large one step of their numbers is.
	readonly grain: number
	readonly outside: number
	// How much may be off for each time it gets lighter.
	readonly steps: readonly number[]
	readonly triangles: Uint16Array
}

function middle(box: Float32Array, n: number) {
	return ((box[n + 3] ?? 0) + (box[n] ?? 0)) / 2
}

function half(box: Float32Array, n: number) {
	return ((box[n + 3] ?? 0) - (box[n] ?? 0)) / 2
}

function widen(box: Float32Array, n: number, place: number) {
	box.set([Number.min(box[n] ?? 0, place)], n)
	box.set([Number.max(box[n + 3] ?? 0, place)], n + 3)
}

// A box around the corners of every bone, and the ball around that.
function ballsOf(options: ListsOptions) {
	const places = new Int16Array(options.corners.buffer)
	const boxes = Array.makeBy(BONES, () =>
		Float32Array.from([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity])
	)
	const at = {n: 0}
	while (at.n < places.length) {
		const bones = options.corners[at.n + 3] ?? 0
		const pull = (options.corners[at.n + 6] ?? 0) % 256
		const first = boxes[bones % 256]
		const second = boxes[Math.floor(bones / 256)]
		for (const n of AXES) {
			const place = (places[at.n + n] ?? 0) * options.grain
			if (Predicate.isNotUndefined(first) && pull > 0) widen(first, n, place)
			if (Predicate.isNotUndefined(second) && pull < 255) widen(second, n, place)
		}
		at.n += SIZE
	}
	return pipe(
		boxes,
		Array.map(
			(box, bone) =>
				({
					bone,
					reach: length(half(box, 0), half(box, 1), half(box, 2)),
					x: middle(box, 0),
					y: middle(box, 1),
					z: middle(box, 2)
				}) satisfies Ball
		),
		Array.filter(ball => ball.reach < Infinity)
	)
}

export class Lists {
	readonly lists: Array.NonEmptyArray<List>
	// How many corners at the end of every list are marks painted on the skin. They are fans: every triangle begins at the same corner as one beside it. What comes between them and the skin are loose strokes.
	readonly marks: number
	// Around what each bone carries.
	readonly balls: readonly Ball[]
	// One list after the other, until the graphics chip has them.
	triangles: Uint16Array<ArrayBuffer>
	// The ball around the shape: how high its middle is, and how large.
	readonly middle: number
	readonly reach: number

	private options: ListsOptions
	// Where each corner has gone by now.
	private to: Uint16Array
	private length: number
	private done = 0

	constructor(options: ListsOptions) {
		const count: number = options.triangles.length
		this.options = options
		this.to = new Uint16Array(Array.makeBy(options.corners.length / SIZE, Function.identity))
		this.triangles = new Uint16Array(count * Number.increment(options.steps.length))
		this.triangles.set(options.triangles)
		this.length = count
		this.lists = [{at: 0, count, off: 0, outside: options.outside}]
		this.marks =
			count -
			3 -
			options.triangles.findLastIndex(
				(corner, n, all) => n % 3 === 0 && (n < options.outside || (corner !== all[n + 3] && corner !== all[n - 3]))
			)
		const places = new Int16Array(options.corners.buffer)
		const box = {high: -Infinity, low: Infinity, n: 0, wide: 0}
		while (box.n < places.length) {
			const y = (places[Number.increment(box.n)] ?? 0) * options.grain
			box.low = Number.min(box.low, y)
			box.high = Number.max(box.high, y)
			box.wide = Number.max(
				box.wide,
				length((places[box.n] ?? 0) * options.grain, (places[box.n + 2] ?? 0) * options.grain)
			)
			box.n += SIZE
		}
		this.middle = (box.low + box.high) / 2
		this.reach = Math.hypot(box.wide, (box.high - box.low) / 2)
		this.balls = ballsOf(options)
	}

	// One step lighter. Says whether there are more.
	step() {
		const off = this.options.steps[this.done]
		if (Predicate.isUndefined(off)) {
			this.triangles = new Uint16Array(this.triangles.subarray(0, this.length))
			this.options = {...this.options, corners: new Uint16Array(), triangles: new Uint16Array()}
			this.to = new Uint16Array()
			return false
		}
		this.done += 1
		this.fold(this.done)
		const before = Array.lastNonEmpty(this.lists)
		const list = this.shorten(before, off)
		if (list.count <= before.count * SHORTER) {
			this.length += list.count
			this.lists[this.lists.length] = list
		}
		return true
	}

	// The graphics chip has them now, and nobody else needs them.
	sent() {
		this.triangles = new Uint16Array()
	}

	private fold(step: number) {
		const at = {n: 0}
		while (at.n < this.to.length) {
			const corner = at.n * SIZE
			if (Math.floor((this.options.corners[corner + 6] ?? 0) / 256) === step) {
				this.to[at.n] = at.n + (this.options.corners[corner + 7] ?? 0)
			}
			at.n += 1
		}
	}

	private end(corner: number) {
		const at = {n: corner}
		while (this.to[at.n] !== at.n) at.n = this.to[at.n] ?? 0
		return at.n
	}

	// The triangles of a list that are left by now, written behind everything that is kept.
	private shorten(from: List, off: number) {
		const list = {count: 0, outside: 0}
		const read = {n: from.at}
		while (read.n < from.at + from.count) {
			if (read.n === from.at + from.outside) list.outside = list.count
			const a = this.end(this.triangles[read.n] ?? 0)
			const b = this.end(this.triangles[Number.increment(read.n)] ?? 0)
			const c = this.end(this.triangles[read.n + 2] ?? 0)
			if (a !== b && b !== c && a !== c) {
				const next = this.length + list.count
				this.triangles[next] = a
				this.triangles[Number.increment(next)] = b
				this.triangles[next + 2] = c
				list.count += 3
			}
			read.n += 3
		}
		const outside = from.outside === from.count ? list.count : list.outside
		return {at: this.length, count: list.count, off, outside} satisfies List
	}

	// Which list may be drawn when so much of the shape, in its own units, may be off.
	allowed(off: number) {
		const last = {n: Number.decrement(this.lists.length)}
		while (last.n > 0 && this.list(last.n).off > off) last.n -= 1
		return last.n
	}

	list(n: number) {
		return this.lists[n] ?? this.lists[0]
	}
}
