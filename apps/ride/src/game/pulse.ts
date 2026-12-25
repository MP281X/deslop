// What the real phone feels: every ten seconds a few numbers for the server. If the phone cannot keep up, the picture gets a little coarser, never the ride slower.
import {Array, Number, Option} from 'effect'

import {Feeling} from '#room/contract.ts'

const MANY = 1300

function at(sorted: Float32Array, share: number) {
	return Number.round(sorted[Number.min(Number.decrement(sorted.length), Math.floor(sorted.length * share))] ?? 0, 1)
}

export class Pulse {
	// How many of the canvas' pixels a point of the page gets.
	public scale: number

	private readonly finest: number
	private readonly frames = new Float32Array(MANY)
	private readonly scripts = new Float32Array(MANY)
	private count = 0
	private time = 0
	// Ten-second spells in a row that were too slow, and how slow it was before the picture got coarser.
	private tight = 0
	private before = Option.none<number>()
	private isSettled = false

	public constructor(ratio: number) {
		this.finest = Number.min(3, ratio)
		this.scale = this.finest
	}

	private coarser(middle: number) {
		this.tight = middle > 18.5 && !this.isSettled ? Number.increment(this.tight) : 0
		if (this.tight < 2) return
		this.tight = 0
		// A phone that is held at thirty to save power gains nothing by it: back to full, and leave it.
		if (Option.exists(this.before, before => middle > before * 0.85)) {
			this.isSettled = true
			this.scale = this.finest
			return
		}
		this.before = Option.some(middle)
		this.scale = Number.min(this.finest, this.scale > 2.3 ? 2.25 : 1.75)
	}

	// One frame: how long it took, and how much of that was ours. Every ten seconds there is something to say.
	public beat(frame: number, script: number, people: number, opened: number) {
		// Longer than that, nobody was looking.
		if (frame > 240) return Option.none<Feeling>()
		if (this.count < MANY) {
			this.frames[this.count] = frame
			this.scripts[this.count] = script
			this.count += 1
		}
		this.time += frame
		if (this.time < 10_000) return Option.none<Feeling>()
		const frames = this.frames.subarray(0, this.count).toSorted()
		const scripts = this.scripts.subarray(0, this.count).toSorted()
		const middle = at(frames, 0.5)
		const feeling = Feeling.make({
			fps: Number.round((this.count / Number.sumAll(frames)) * 1000, 1),
			height: innerHeight,
			late: Array.countBy(Array.fromIterable(frames), ms => ms > 25),
			middle,
			opened,
			people,
			ratio: devicePixelRatio,
			scale: this.scale,
			script: at(scripts, 0.5),
			slowest: at(frames, 1),
			width: innerWidth
		})
		this.count = 0
		this.time = 0
		this.coarser(middle)
		return Option.some(feeling)
	}
}
