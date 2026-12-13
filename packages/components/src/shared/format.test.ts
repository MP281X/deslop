import {assert, it} from '@effect/vitest'

import {Array, DateTime} from 'effect'

import {clockIn, compactCountFormat, isSameDay, shortHash} from '#src/shared/format.ts'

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

it('writes a large count in its step, rounding up into the next', () => {
	assert.deepStrictEqual(
		Array.map([980, 1234, 7_103_058, 999_990, 2_500_000_000], value => compactCountFormat.format(value)),
		['980', '1.2K', '7.1M', '1M', '2.5B']
	)
})

it('shortens hashes to seven characters and leaves other text whole', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				'4bf92f3577b34da6a3ce929d0e0e4736',
				'00f067aa0ba902b7',
				'21aba6ae0c4f3e1b2a9d8c7f6e5d4c3b2a190807',
				'sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
				'123e4567-e89b-12d3-a456-426614174000',
				'GET /notes',
				'deadbeef',
				'1734085200000000000'
			],
			shortHash
		),
		['4bf92f3', '00f067a', '21aba6a', 'sha256:9f86d08', '123e456', 'GET /notes', 'deadbeef', '1734085200000000000']
	)
})
