import {assert, it} from '@effect/vitest'

import {Array, Effect, Struct} from 'effect'

import {readable} from './catalogue.ts'
import {ReadingPosition} from './contract.ts'

it.effect(
	'leaves out a stored row that does not decode or whose number names no chapter',
	Effect.fnUntraced(function* () {
		const row = {done: 0, page: 1, readAt: 1000, series: 'manga'}
		const rows = Array.map([-1, 1e-7, 1e21, 0, 236.5], number => ({...row, number}))
		const read = yield* readable(ReadingPosition.select)([...rows, {...row, number: 7, page: -1}])
		assert.deepStrictEqual(Array.map(read, Struct.get('number')), [0, 236.5])
	})
)
