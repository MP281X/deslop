// How much a phone that cannot hold sixty pictures a second is spared: 0 draws all of it, 1 the least. Judged twice a second and moved in steps too small to see.
import {Number} from 'effect'

import {clamp} from '#rules/math.ts'

// So many spells in a row have to be good before it tries to draw more.
const SURE = 4
// How much more it then draws.
const STEP = 0.04
// A picture every sixtieth of a second, in milliseconds.
const FRAME = 1000 / 60
// A phone that saves power shows one picture where there could be two.
const HALF = FRAME * 2

function isHalf(middle: number) {
	return Number.between(middle, {maximum: HALF * 1.05, minimum: HALF * 0.95})
}

export class Ease {
	// What the phone is spared.
	share = 0

	private count = 0
	private time = 0
	// Good spells in a row, how many it takes, and whether the last change drew more.
	private good = 0
	private patience = SURE
	private isTrying = false
	// Whether something else holds it at every other picture, as a phone does to save power: sparing it gained nothing.
	private isHeld = false
	// How often in a row it was slower still while it drew all of it again: twice, and it is no such phone.
	private slower = 0

	private spare(middle: number) {
		if (this.isHeld && middle > HALF) this.slower += 1
		this.isHeld = false
		this.good = 0
		if (this.isTrying) {
			// It drew more a moment ago, and that was too much: back, and longer until the next try, two minutes at most.
			this.isTrying = false
			this.patience = Number.min(200, this.patience * 2)
			this.share = Number.min(1, this.share + STEP)
		} else if (this.share < 1) {
			this.share = Number.min(1, this.share + clamp(((middle - FRAME) / FRAME) * 0.3, STEP, 0.15))
		} else {
			this.isHeld = this.slower < 2 && isHalf(middle)
		}
	}

	private restore() {
		this.isHeld = false
		this.good += 1
		// It holds sixty: whatever slows it later has another cause.
		if (this.good >= SURE) this.slower = 0
		// So long after a try, whatever comes is not its fault.
		if (this.isTrying && this.good >= SURE) {
			this.isTrying = false
			this.patience = Number.max(SURE, this.patience / 2)
		}
		if (this.share === 0 || this.good < this.patience) return
		this.good = 0
		this.isTrying = true
		this.share = Number.max(0, this.share - STEP)
	}

	// Held, and drawing more costs nothing. Once it has drawn all of it for a while, that is sure.
	private hold() {
		this.share = Number.max(0, this.share - STEP)
		if (this.share > 0) return
		this.good += 1
		if (this.good >= SURE) this.slower = 0
	}

	// One picture, and how many milliseconds after the one before it came.
	beat(frame: number) {
		this.count += 1
		// A single long pause says nothing about what it can draw.
		this.time += Number.min(frame, HALF * 1.25)
		if (this.time < 600) return
		const middle = this.time / this.count
		this.count = 0
		this.time = 0
		// Two late ones in a spell are bad luck.
		if (middle < FRAME * 1.06) this.restore()
		else if (this.isHeld && isHalf(middle)) this.hold()
		else this.spare(middle)
	}
}
