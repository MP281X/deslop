// A phone's bad connection, one direction of one line at a time: how long a message takes, in milliseconds. TCP loses nothing and keeps the order, so a lost packet is a pause and then a burst.
// `rtt`, `jitter` and `freeze` ({every, min, max}: nothing passes for so long) are milliseconds, `loss` is a share of 1.

// Chance that can be rolled again.
export function dice(seed) {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

// Both directions of all of a phone's lines freeze together.
export class Freezes {
	#every
	#roll
	#from = Infinity
	#to = 0

	constructor(freeze, roll) {
		this.#every = freeze
		this.#roll = roll
	}

	// When something sent now passes.
	until(now) {
		if (this.#every === undefined) return now
		const {every, max, min} = this.#every
		if (this.#from === Infinity) {
			this.#from = now + this.#roll() * every
			this.#to = this.#from + min + this.#roll() * (max - min)
		}
		while (now > this.#to) {
			this.#from = this.#to + every * (0.5 + this.#roll())
			this.#to = this.#from + min + this.#roll() * (max - min)
		}
		return now >= this.#from ? this.#to : now
	}
}

export class Way {
	#freezes
	#isLosing = false
	#ready = 0
	#roll

	constructor(freezes, roll) {
		this.#freezes = freezes
		this.#roll = roll
	}

	// When a message sent now arrives.
	arrives(now, {jitter = 0, loss = 0, rtt}) {
		const open = this.#freezes.until(now)
		const oneWay = Math.max(2, rtt / 2)
		let at = open + Math.max(1, oneWay + (this.#roll() - 0.35) * jitter)
		// Behind one that waits, it comes in the same burst.
		if (this.#ready <= at) {
			const isLost = loss > 0 && this.#roll() < (this.#isLosing ? Math.min(0.65, loss * 2.5) : loss)
			this.#isLosing = isLost
			if (isLost) {
				let stall = Math.max(120, rtt * (this.#roll() < 0.55 ? 1.1 : 1.7))
				for (let tries = 0; tries < 3 && this.#roll() < loss; tries += 1) stall = Math.min(2000, stall * 2)
				at = open + stall + oneWay
			}
		}
		this.#ready = Math.max(at, this.#ready + 0.2)
		return this.#ready
	}
}
