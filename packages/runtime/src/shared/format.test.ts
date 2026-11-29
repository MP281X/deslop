import {assert, it} from '@effect/vitest'

import {DateTime} from 'effect'

import {clockIn, isSameDay} from './format.ts'

it('reads a 24-hour clock in the zone given, not this device’s', () => {
	const at = DateTime.makeUnsafe('2026-11-29T23:05:00Z')
	assert.deepStrictEqual([clockIn(at, 'Asia/Tokyo'), clockIn(at, 'America/New_York')], ['08:05', '18:05'])
})

it('compares days in the first one’s zone', () => {
	const at = DateTime.makeUnsafe('2026-11-29T23:05:00Z')
	const next = DateTime.makeUnsafe('2026-11-30T05:00:00Z')
	assert.deepStrictEqual(
		[
			isSameDay(DateTime.makeZonedUnsafe(at, {timeZone: 'America/New_York'}), next),
			isSameDay(DateTime.makeZonedUnsafe(at, {timeZone: 'Asia/Tokyo'}), next),
			isSameDay(DateTime.makeUnsafe('2025-11-30T01:00:00Z'), DateTime.makeUnsafe('2026-11-30T01:00:00Z'))
		],
		[false, true, false]
	)
})
