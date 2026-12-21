import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option} from 'effect'

import {inZone} from '#src/shared/format.ts'
import {EVERYTHING_OK, freshnessOf, headLine, verdictOf} from '#src/shared/verdict.ts'

it('says everything is ok when nothing needs a look, and keeps its line empty', () => {
	const verdict = verdictOf([])
	assert.deepStrictEqual([verdict.ok, verdict.title, verdict.line], [true, EVERYTHING_OK, ''])
})

it('counts what needs a look and names up to three', () => {
	assert.deepStrictEqual(
		Array.map([verdictOf(['api']), verdictOf(['api', 'worker']), verdictOf(['a', 'b', 'c', 'd', 'e'])], verdict => [
			verdict.title,
			verdict.line
		]),
		[
			['1 needs a look', 'api'],
			['2 need a look', 'api and worker'],
			['5 need a look', 'a, b, c and 2 more']
		]
	)
})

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
