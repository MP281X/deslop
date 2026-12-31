// The moment of the other friends that is shown: so far behind what is over that the next pose is mostly there in time.
import {clamp, larger, smaller} from './math.ts'
import {BLOCK, HZ, WAIT} from './wire.ts'

// The most it is behind, and the least: milliseconds.
const MOST = 275
// How fast it forgets that news was late: milliseconds a second.
const FORGETS = 10
// Milliseconds in which the way is measured anew, so that a slower one counts within seconds.
const WINDOW = 4000
const LEAST = (BLOCK * 1000) / HZ + 14

// How much faster than it was one may catch up, so that it goes no more than a centimetre further in a picture.
export function catchUp(speed: number, dt: number) {
	return clamp(1 + 0.012 / larger(0.05, speed * dt), 1, 1.85)
}

export class Playback {
	tick = -Infinity
	jitter = 0
	private late = 0
	private newsAt = 0
	private pictureAt = 0
	// The quickest news of this window, and of the one before.
	private quickest = Infinity
	private quickestBefore = Infinity
	private since = 0

	get delay() {
		return clamp(LEAST + this.late, LEAST, MOST)
	}

	reset() {
		this.tick = -Infinity
		this.late = 0
		this.newsAt = 0
		this.pictureAt = 0
		this.quickest = Infinity
		this.quickestBefore = Infinity
		this.since = 0
	}

	// News of the steps up to `head` has come.
	hear(head: number, now: number) {
		const took = now - (head * 1000) / HZ
		const waited = this.newsAt > 0 ? now - this.newsAt : 0
		this.newsAt = now
		if (waited > 1000) {
			this.quickest = took
			this.quickestBefore = took
			this.since = now
			this.late = 0
			return
		}
		if (waited === 0) this.since = now
		this.late = larger(0, this.late - (larger(0, waited) / 1000) * FORGETS)
		if (now - this.since >= WINDOW) {
			this.quickestBefore = this.quickest
			this.quickest = took
			this.since = now
		}
		this.quickest = smaller(this.quickest, took)
		const late = larger(0, took - smaller(this.quickest, this.quickestBefore))
		if (late > this.late) this.late = smaller(MOST - LEAST, late)
		this.jitter = larger(this.jitter, late)
	}

	// Seconds since the picture before. After a long pause it begins anew.
	picture(head: number, now: number) {
		const waited = this.pictureAt === 0 ? 1000 / 60 : now - this.pictureAt
		this.pictureAt = now
		return {dt: clamp(waited / 1000, 0.001, 0.1), lost: waited > 500 || head - this.tick > 72}
	}

	begin(head: number, now: number) {
		this.pictureAt = now
		this.tick = head - (this.delay * HZ) / 1000
	}

	// On by one picture, a little faster or slower as it is too far behind or not far enough. `oldest` is the first step
	// there is a pose of, `speed` that of the fastest of them.
	follow(head: number, dt: number, friends: {readonly oldest: number; readonly speed: number}) {
		const off = head - this.tick - (this.delay * HZ) / 1000
		const most = catchUp(friends.speed, dt)
		const rate = off > 15 ? clamp(1 + off * 0.02, 1, most) : clamp(1 + off * 0.015, 0.85, smaller(1.25, most))
		// Never further than a wait past what is over.
		this.tick = smaller(head + WAIT, larger(friends.oldest, this.tick + dt * HZ * rate))
	}

	// How far behind it is now: milliseconds.
	behind(head: number) {
		return this.tick > -Infinity ? larger(0, ((head - this.tick) * 1000) / HZ) : this.delay
	}
}
