import {assert, it} from '@effect/vitest'

import {Array, DateTime} from 'effect'

import {Commit, commitTrails} from './shared.ts'

it('inks the newest commit strongest and reads each age in its largest unit', () => {
	const now = DateTime.makeUnsafe('2026-12-21T17:00:00Z')
	const trails = commitTrails(
		[
			Commit.make({app: 'Trips', at: DateTime.subtract(now, {days: 400})}),
			Commit.make({app: 'Deploy', at: DateTime.subtract(now, {hours: 3})}),
			Commit.make({app: 'OPM', at: DateTime.add(now, {minutes: 5})})
		],
		now
	)
	assert.deepStrictEqual(
		Array.map(trails, trail => [trail.app, trail.age, trail.strength]),
		[
			['OPM', 'now', 0.75],
			['Deploy', '3h', 0.55],
			['Trips', '400d', 0.4]
		]
	)
})
