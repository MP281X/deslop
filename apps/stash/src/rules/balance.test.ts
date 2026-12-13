import {assert, expectTypeOf, it} from '@effect/vitest'

import {DateTime, Duration, Option} from 'effect'

import {Balance, TagRow, balanceOf} from './balance.ts'

import {TagName} from '#notes/contract.ts'
import type {Organizer} from '#tags/server.ts'

const NOW = DateTime.addDuration(DateTime.makeUnsafe(0), Duration.days(30))

function tag(name: string, count: number) {
	return TagRow.make({
		count,
		createdAt: DateTime.makeUnsafe(0),
		definition: Option.none(),
		name: TagName.make(name),
		newest: Option.none(),
		symbol: Option.none(),
		writtenAt: Option.none()
	})
}

it('leaves a lone small tag alone, with no other tag to fold into', () => {
	const lone = tag('rust', 2)
	assert.deepStrictEqual(balanceOf(lone, [lone], NOW), Option.none())
})

it('folds a small tag only into the tags still in use', () => {
	const small = tag('rust', 2)
	const kept = tag('systems', 20)
	assert.deepStrictEqual(
		balanceOf(small, [kept, small], NOW),
		Option.some(Balance.cases.Fold.make({others: [kept], tag: small}))
	)
})

it('gives the organizer no fold without another tag to name', () => {
	expectTypeOf<readonly []>().not.toExtend<Parameters<Organizer['Service']['fold']>[1]['others']>()
})
