import {assert, it} from '@effect/vitest'

import {Array} from 'effect'

import {Workshop} from './workshop.ts'

class Maker {
	readonly asked = Array.empty<string>()
	readonly fails: (now: number) => void
	stopped = false

	constructor(fails: (now: number) => void) {
		this.fails = fails
	}

	hear(work: string) {
		this.asked[this.asked.length] = work
	}

	terminate() {
		this.stopped = true
	}
}

it('asks the next worker for all a failed one still owed, after a wait that doubles', () => {
	const made = Array.empty<Maker>()
	const workshop = new Workshop(fails => {
		const maker = new Maker(fails)
		made[made.length] = maker
		return maker
	})
	function ask(now: number) {
		for (const work of ['rain', 'cut']) {
			workshop.ask(work, now, maker => {
				maker.hear(work)
			})
		}
		return Array.map(made, maker => maker.asked.length)
	}
	assert.deepStrictEqual(ask(0), [2])
	assert.deepStrictEqual(ask(1), [2])

	made[0]?.fails(0)
	assert.isTrue(made[0]?.stopped)
	assert.deepStrictEqual(ask(499), [2])
	assert.deepStrictEqual(ask(500), [2, 2])

	// A late word of the first one changes nothing.
	made[0].fails(500)
	assert.isFalse(made[1]?.stopped)
	made[1].fails(500)
	assert.deepStrictEqual(ask(1499), [2, 2])
	assert.deepStrictEqual(ask(1500), [2, 2, 2])

	// An answer ends the waits. What is made is not asked for again, and what was asked for only once is not forgotten.
	workshop.answers('cut')
	made[2]?.fails(1500)
	workshop.ask('wind', 2000, maker => {
		maker.hear('wind')
	})
	assert.deepStrictEqual(made[3]?.asked, ['rain', 'wind'])
	workshop.close()
	assert.deepStrictEqual(ask(9e9), [2, 2, 2, 2])
})
