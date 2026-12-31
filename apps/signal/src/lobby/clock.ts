// Where the server's clock stands, as the phone knows it from the answers to its pings.
import {Number} from 'effect'

import {clamp} from '#rules/math.ts'
import {BLOCK, HZ, WAIT} from '#rules/wire.ts'

// Milliseconds after which a slower answer counts too, or a line that got slower would never be learnt.
const STALE = 6000
// Milliseconds there and back until an answer has come.
const GUESS = 40

function stepsIn(ms: number) {
	return Math.ceil((ms * HZ) / 1000)
}

export class ServerClock {
	// The quickest way there and back, and how much longer the others take.
	private trip = Infinity
	private jitter = 0
	// The server was at this step at this moment.
	private at = 0
	private step = 0
	private learntAt = 0

	get told() {
		return this.trip < Infinity ? Number.round(this.trip, 0) : -1
	}

	// The step the state came with, unless a ping of this line was answered while it was unpacked: that knows better.
	begins(now: number, step: number) {
		if (this.trip < Infinity) return
		this.at = now
		this.step = step
	}

	answers(sent: number, now: number, step: number) {
		const trip = now - sent
		if (this.trip === Infinity || trip <= this.trip + 4) {
			this.trip = Number.min(this.trip, trip)
			this.at = now - trip * 0.5
			this.step = step
			this.learntAt = now
		} else if (now - this.learntAt > STALE) {
			this.trip = this.trip * 0.7 + trip * 0.3
			this.at = this.at * 0.7 + (now - trip * 0.5 - ((step - this.step) * 1000) / HZ) * 0.3
			this.learntAt = now
		}
		this.jitter = this.jitter * 0.75 + Number.max(0, trip - this.trip) * 0.25
	}

	// The step to play now. It leads the server by the way there, the jitter, a picture and one block, so inputs arrive on
	// time without missing presses or pushing enemy announcements further ahead than needed.
	aims(now: number, frameMs: number) {
		const lead =
			stepsIn((this.trip < Infinity ? this.trip : GUESS) * 0.5) +
			stepsIn(Number.min(50, this.jitter)) +
			BLOCK +
			stepsIn(frameMs)
		return this.step + clamp(lead, BLOCK, WAIT) + Math.floor(((now - this.at) * HZ) / 1000)
	}
}
