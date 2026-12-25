import {assert, describe, it} from '@effect/vitest'

import {Array, Number} from 'effect'

import {LONG, SIZE, Wake} from './wake.ts'

function ridden(seconds: number, rate: number) {
	const wake = new Wake()
	for (const n of Array.range(1, seconds * rate)) wake.note({s: (n / rate) * 80, x: 0, y: 0}, n / rate)
	return wake
}

function times(wake: Wake) {
	return Array.filter(Array.fromIterable(wake.places), (_, n) => n % SIZE === 3)
}

describe('wake', () => {
	it('goes back all its seconds, however many pictures a second there are', () => {
		for (const rate of [30, 60, 120]) {
			const kept = times(ridden(8, rate))
			assert.isAbove((kept[0] ?? 0) - Array.reduce(kept, 8, Number.min), LONG, `${rate}`)
		}
	})

	it('starts anew after a jump to the side', () => {
		const wake = ridden(8, 60)
		wake.note({s: 640, x: 15, y: 0}, 8.02)
		assert.deepStrictEqual(Array.dedupe(times(wake)), [8.02])
	})
})
