import {assert, it} from '@effect/vitest'

import {DateTime} from 'effect'

import {momentOf} from '#src/shared/board.ts'

it('names a moment on a 24-hour clock, or a date for ranges of days, whatever the device locale', () => {
	const at = DateTime.toEpochMillis(DateTime.makeUnsafe('2026-12-04T15:28:40Z'))
	assert.match(momentOf('1h', 60_000, at), /^\d\d:\d\d$/u)
	// A slot under a minute names its seconds, or neighbours would read alike.
	assert.match(momentOf('10m', 10_000, at), /^\d\d:\d\d:\d\d$/u)
	assert.match(momentOf('30d', 86_400_000, at), /^\d{1,2} [A-Z][a-z]{2}$/u)
})
