import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {heldAfter} from './screen.ts'

import {ItemId} from '#inventory/contract.ts'

it('holds the ranking across row switches until the open row closes', () => {
	const stash = ItemId.make('user:deslop-stash.service')
	const trips = ItemId.make('user:deslop-trips.service')
	const shown = [stash, trips]
	assert.deepStrictEqual(heldAfter([], shown, Option.none(), stash), shown)
	assert.deepStrictEqual(heldAfter(shown, [trips, stash], Option.some(stash), trips), shown)
	assert.deepStrictEqual(heldAfter(shown, shown, Option.some(stash), stash), [])
})
