import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {inZone} from '#src/shared/format.ts'
import {freshnessOf, headLine} from '#src/shared/verdict.ts'

it('leads the head line with freshness and keeps at most three facts', () => {
	const at = DateTime.makeUnsafe('2026-12-18T07:45:00Z')
	assert.deepStrictEqual(
		[
			headLine(freshnessOf({live: true, updated: Option.some(at)}), ['16 cores', '', '64 GB', '1 TB', 'extra']),
			headLine(freshnessOf({live: false, updated: Option.some(at)}), []),
			headLine(freshnessOf({live: false, updated: Option.none()}), ['20 running']),
			headLine(freshnessOf({live: false, updated: Option.none(), waiting: true}), ['20 running']),
			headLine(freshnessOf({live: false, updated: Option.none(), waiting: true}), [])
		],
		['Live · 16 cores · 64 GB · 1 TB', `Updated ${inZone(at, 'minute')}`, 'Offline · 20 running', '20 running', '']
	)
})
