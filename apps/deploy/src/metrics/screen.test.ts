import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {cpuPercentOf, summary} from './screen.ts'

it('uses the chart window for the note and preserves a nonzero CPU reading under a tenth of a percent', () => {
	assert.strictEqual(cpuPercentOf(0), '0%')
	assert.strictEqual(cpuPercentOf(0.014), '0.014%')
	assert.strictEqual(
		summary(
			[
				{from: DateTime.makeUnsafe(0), time: DateTime.makeUnsafe(1000), value: Option.some(99)},
				{from: DateTime.makeUnsafe(1000), time: DateTime.makeUnsafe(3000), value: Option.some(0.014)},
				{from: DateTime.makeUnsafe(3000), time: DateTime.makeUnsafe(4000), value: Option.none()}
			],
			DateTime.makeUnsafe(3_602_000)
		),
		'peak 0.014% · mean 0.014%'
	)
})
