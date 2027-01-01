// How busy the graphics chip and the processor are: it holds pictures back and scales them.
import {Number} from 'effect'

import {larger} from '#rules/math.ts'

// The graphics chip works on one picture while the next one waits. Safari would line up ten, and the finger is that far behind.
const LINED = 2
// A chip that says nothing for this long gets every picture again until it answers.
const MUTE = 1000
// The same small sum once a second, about 0.3 ms: when it takes longer, the machine got slower and not the game.
const SUM = 200_000

// A picture handed to the graphics chip, and the first touch it answers: 0 is none.
export type Handed = {readonly at: number; readonly finger: number; readonly nth: number}

// The pictures under way. They end in the order they were handed over.
export class ChipLoad {
	// What a picture costs by the wall clock, evened out. Under 0 while nobody knows.
	graphics = -1
	// What the last pictures cost by the chip's own clock. Under 0 where it has none.
	chipCost = -1
	// A picture ended since the last one was begun. Two that end between two refreshes are one for the eye.
	shown = false
	// Of the picture that ended last: how long the chip had it, and how long after the one before it.
	cost = 0
	gap = 0
	finished = 0
	private fresh = false
	private handed = 0
	private done = 0
	private quiet = 0

	get waiting() {
		return this.handed - this.done
	}

	// The chip has enough to do: a picture made now would only wait and be old when it is seen.
	get full() {
		// Even a fast chip may report completions one refresh late. Allow one such
		// report to be pending, but never extend the queue on wall-clock guesses.
		const late = this.chipCost >= 0 && this.chipCost < 1000 / 120 ? 1 : 0
		return this.waiting >= LINED + late && performance.now() - this.quiet < MUTE
	}

	begin() {
		this.shown = this.fresh
		this.fresh = false
	}

	hands(finger: number) {
		this.handed += 1
		const at = performance.now()
		if (this.waiting === 1) this.quiet = at
		return {at, finger, nth: this.handed} satisfies Handed
	}

	// Whether there was one before it to measure from. One whose end was never told holds nobody up.
	ends(picture: Handed) {
		if (picture.nth <= this.done) return false
		const now = performance.now()
		const before = this.finished
		// Pictures that end together share one time: only their mean is true.
		this.cost = now - larger(picture.at, before)
		this.gap = now - before
		this.done = picture.nth
		this.quiet = now
		this.finished = now
		this.fresh = true
		return before > 0
	}

	weigh() {
		this.graphics = this.graphics < 0 ? this.cost : this.graphics + (this.cost - this.graphics) * 0.05
	}

	// Those still under way count no more.
	forget() {
		this.finished = 0
		this.done = this.handed
	}
}

// How much slower the processor got since the play began, as a phone does that runs hot.
export class Yardstick {
	// 1 is as fast as at first.
	drift = 1
	private base = -1
	private peak = 0
	private at = 0
	private sum = 1
	private total = 0
	private times = 0

	step(now: number) {
		if (now - this.at < 1000) return
		this.at = now
		const from = performance.now()
		const run = {i: 0, sum: this.sum}
		while (run.i < SUM) {
			run.sum = run.sum * 0.999 + run.i
			run.i += 1
		}
		this.sum = run.sum
		const ms = performance.now() - from
		this.total += ms
		this.times += 1
		this.peak = larger(this.peak, ms)
		if (this.base < 0 && ms > 0.05) this.base = ms
		if (this.base > 0) this.drift = Number.round(this.total / this.times / this.base, 2)
	}

	clear() {
		this.total = 0
		this.times = 0
	}

	get attributes() {
		return {
			yardstick: Number.round(this.total / larger(1, this.times), 2),
			'yardstick.base': this.base > 0 ? Number.round(this.base, 2) : -1,
			'yardstick.drift': this.drift,
			'yardstick.peak': Number.round(this.peak, 2)
		}
	}
}
