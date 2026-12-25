import {assert, it} from '@effect/vitest'

import {Array, Duration} from 'effect'

import {trackOutage} from './outage.ts'

function at(seconds: number) {
	return Duration.toNanosUnsafe(Duration.seconds(seconds))
}

it('misses in a row are an outage once they last two seconds, and an answer starts over', () => {
	const misses = trackOutage()
	// The first one waited ten seconds on a dead connection.
	const lasts = Array.map(
		[
			[0, 10],
			[11, 11],
			[12, 12]
		] as const,
		miss => misses.missed(at(miss[0]), at(miss[1]))
	)
	assert.deepStrictEqual(lasts, [false, false, true])
	misses.answered()
	assert.isFalse(misses.missed(at(13), at(13)))
})

it('a miss before the app slept and one after it are no outage together', () => {
	const misses = trackOutage()
	assert.isFalse(misses.missed(at(0), at(0)))
	assert.isFalse(misses.missed(at(3600), at(3600)))
	assert.isTrue(misses.missed(at(3602), at(3602)))
})
