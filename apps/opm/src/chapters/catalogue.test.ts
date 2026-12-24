import {assert, it} from '@effect/vitest'

import {Array, Effect, Option, Struct} from 'effect'

import {catalogueEvent, readable} from './catalogue.ts'
import {ChapterEntry, ChapterNumber, ReadingPosition} from './contract.ts'
import {Catalogue, catalogueWith} from './shared.ts'

function entry(number: number) {
	return ChapterEntry.make({
		cover: Option.none(),
		number: ChapterNumber.make(number),
		pageCount: 2,
		postedAt: Option.none(),
		series: 'manga',
		title: ''
	}) satisfies ChapterEntry
}

const current = {
	change: {removed: [], reset: false, upserted: [entry(3)]},
	entries: [entry(3), entry(2), entry(1)],
	previous: 'two chapters',
	revision: 'three chapters'
}

it('brings any reader to the same chapters, sending only what its revision lacks', () => {
	const older = Catalogue.make({entries: [entry(2), entry(1)], revision: 'two chapters'})
	const change = catalogueEvent(Option.some(older.revision), current)
	assert.deepStrictEqual(Array.map(change.upserted, Struct.get('number')), [3])
	const updated = catalogueWith(older, change)
	assert.deepStrictEqual(updated, Catalogue.make({entries: current.entries, revision: 'three chapters'}))

	const same = catalogueEvent(Option.some(updated.revision), current)
	assert.deepStrictEqual(same.upserted, [])
	assert.strictEqual(catalogueWith(updated, same), updated)

	for (const held of [Option.none<string>(), Option.some('another list')]) {
		const whole = catalogueEvent(held, current)
		assert.isTrue(whole.reset)
		assert.deepStrictEqual(
			catalogueWith(Catalogue.make({entries: [entry(9)], revision: 'another list'}), whole),
			updated
		)
	}
})

it.effect(
	'leaves out a stored row that does not decode or whose number names no chapter',
	Effect.fnUntraced(function* () {
		const row = {done: 0, page: 1, readAt: 1000, series: 'manga'}
		const rows = Array.map([-1, 1e-7, 1e21, 0, 236.5], number => ({...row, number}))
		const read = yield* readable(ReadingPosition.select)([...rows, {...row, number: 7, page: -1}])
		assert.deepStrictEqual(Array.map(read, Struct.get('number')), [0, 236.5])
	})
)
