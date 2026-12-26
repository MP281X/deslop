// What a real phone feels: every ten seconds a few numbers for the server.
import {Array, Number, Option} from 'effect'

import {Feeling} from '#room/contract.ts'

const MANY = 1300

function at(sorted: Float32Array, share: number) {
	return Number.round(sorted[Number.min(Number.decrement(sorted.length), Math.floor(sorted.length * share))] ?? 0, 1)
}

export class Pulse {
	private count = 0
	private readonly frames = new Float32Array(MANY)
	private readonly scripts = new Float32Array(MANY)
	private time = 0

	// One picture: milliseconds since the last one, and how many of them were ours.
	beat(frame: number, script: number, now: {readonly opened: number; readonly people: number}) {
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
		const feeling = Feeling.make({
			fps: Number.round((this.count / Number.sumAll(frames)) * 1000, 1),
			height: innerHeight,
			late: Array.countBy(Array.fromIterable(frames), ms => ms > 25),
			middle: at(frames, 0.5),
			opened: now.opened,
			people: now.people,
			ratio: devicePixelRatio,
			script: at(scripts, 0.5),
			slowest: at(frames, 1),
			width: innerWidth
		})
		this.count = 0
		this.time = 0
		return Option.some(feeling)
	}
}
