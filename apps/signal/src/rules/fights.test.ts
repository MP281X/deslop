import {assert, describe, it} from '@effect/vitest'

import {Array, MutableRef, Number, Order, Struct, pipe} from 'effect'

import {Brain, SKILL} from './brain.ts'
import type {SkillName} from './brain.ts'
import {APART, Sim} from './sim.ts'

function runFight(who: SkillName, seed: number, options: {readonly equal?: boolean; readonly friends?: number} = {}) {
	const friends = options.friends ?? 2
	const equal = options.equal ?? false
	const sim = new Sim({equal, friends, seed: Number.increment(seed * 7)})
	const brains = Array.map(sim.people, (p, i) => new Brain(sim, p, !equal && i > 0 ? SKILL.friend : SKILL[who]))
	const t = MutableRef.make(0)
	const helpless = MutableRef.make(0)
	const lastBroken = MutableRef.make(-999)
	const minApart = MutableRef.make(999)
	const dt = 1 / 60
	while (!sim.won && !sim.lost && MutableRef.get(t) < 480) {
		sim.step(
			dt,
			Array.map(brains, b => b.think(dt))
		)
		const now = MutableRef.get(t) + dt
		MutableRef.set(t, now)
		if (sim.boss.s === 'reel') MutableRef.set(helpless, MutableRef.get(helpless) + dt)
		for (const ev of sim.ev) {
			if (ev.t === 'broken') {
				MutableRef.set(minApart, Number.min(MutableRef.get(minApart), now - MutableRef.get(lastBroken)))
				MutableRef.set(lastBroken, now)
			}
		}
		sim.ev.length = 0
		sim.notices.length = 0
		assert.isBelow(Math.abs(sim.me.x + sim.boss.x), 1e6)
	}
	const elapsed = MutableRef.get(t)
	return {
		helplessShare: elapsed > 0 ? MutableRef.get(helpless) / elapsed : 0,
		minApart: MutableRef.get(minApart),
		opens: sim.stats.opens,
		t: elapsed,
		won: sim.won
	}
}

describe('a fight with the Doorman', () => {
	// Forty fights, in parts that can run side by side.
	it.each([1, 6, 11, 16, 21, 26, 31, 36])('a masher wins almost none of five fights from %i on', first => {
		const wins = pipe(
			Array.range(first, first + 4),
			Array.map(seed => runFight('masher', seed)),
			Array.countBy(Struct.get('won'))
		)
		assert.isAtMost(wins, 1)
	})

	it('a reader with 250 ms of delay wins almost every fight in about two to three minutes, with short openings and spaced guard breaks', () => {
		const fights = Array.map(Array.range(1, 20), seed => runFight('reader', seed))
		const wins = Array.countBy(fights, Struct.get('won'))
		const times = pipe(fights, Array.map(Struct.get('t')), Array.sort(Order.Number))
		const median = times[Math.floor(times.length / 2)] ?? 0
		assert.isAtLeast(wins, 17)
		assert.isAbove(median, 90)
		assert.isBelow(median, 240)
		for (const f of fights) {
			assert.isBelow(f.helplessShare, 0.18)
			assert.isAtLeast(f.minApart, APART - 0.1)
		}
	})

	it('4 equal readers do not stun-lock the Doorman and respect the helpless budget', () => {
		const fights = Array.map(Array.range(1, 6), seed => runFight('reader', seed, {equal: true, friends: 3}))
		const wins = Array.countBy(fights, Struct.get('won'))
		assert.isAtLeast(wins, 4)
		for (const f of fights) {
			assert.isBelow(f.helplessShare, 0.18)
			assert.isAtLeast(f.minApart, APART - 0.1)
		}
	})
})
