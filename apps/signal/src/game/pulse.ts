// What the real phone feels: every ten seconds a few numbers for the server. If the phone cannot keep up, less is drawn, never the game slower.
import {Array, Number, Option} from 'effect'

import {Ease} from './ease.ts'

import {Feeling} from '#room/contract.ts'
import {lerp} from '#rules/math.ts'

const MANY = 1300
// How many sizes the canvas has below the finest: each new one costs memory and a moment.
const STEPS = 5
// Milliseconds after the first picture until it counts how fast they come.
const EARLY = 1000

function at(sorted: Float32Array, share: number) {
	return Number.round(sorted[Number.min(Number.decrement(sorted.length), Math.floor(sorted.length * share))] ?? 0, 1)
}

export class Pulse {
	readonly ease = new Ease()

	private readonly frames = new Float32Array(MANY)
	private readonly scripts = new Float32Array(MANY)
	private count = 0
	private time = 0

	// How many of the canvas' pixels a point of the page gets, between these two.
	scale(finest: number, least: number) {
		return lerp(finest, Number.min(finest, least), Number.round(this.ease.share * STEPS, 0) / STEPS)
	}

	// One frame: how long it took, and how much of that was ours. Every ten seconds there is something to say.
	beat(frame: number, script: number, people: number, now: {readonly opened: number; readonly scale: number}) {
		// Longer than that, nobody was looking.
		if (frame > 240) return Option.none<Feeling>()
		// Until there is a picture the page works as hard as it can, and it still catches up then.
		if (now.opened > 0 && performance.now() > now.opened + EARLY) this.ease.beat(frame)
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
			people,
			ratio: devicePixelRatio,
			scale: Number.round(now.scale, 2),
			script: at(scripts, 0.5),
			slowest: at(frames, 1),
			width: innerWidth
		})
		this.count = 0
		this.time = 0
		return Option.some(feeling)
	}
}
