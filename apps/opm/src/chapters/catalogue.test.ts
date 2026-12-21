import {assert, it} from '@effect/vitest'

import {Array, Effect, HashMap, Option, Struct, Tuple} from 'effect'

import {catalogueEvent, progressEvent, readable} from './catalogue.ts'
import {
	ChapterEntry,
	ChapterNumber,
	Position,
	ProgressPoint,
	ProgressVersion,
	ReadingPosition,
	keyOf
} from './contract.ts'
import {Catalogue, Progress, catalogueWith, progressWith} from './shared.ts'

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

function progressAt(points: readonly (readonly [number: number, version: number])[], version: number) {
	return Progress.make({
		epoch: 'server',
		positions: HashMap.fromIterable(
			Array.map(points, point => {
				const key = keyOf({number: ChapterNumber.make(point[0]), series: 'manga'})
				const reading = Option.some(Position.make({done: true, page: 1}))
				return Tuple.make(key, ProgressPoint.make({key, reading, version: point[1]}))
			})
		),
		version
	}) satisfies Progress
}

it('sends the places set after the version a reader holds, and every place after a restart', () => {
	const now = progressAt(
		[
			[1, 0],
			[2, 1],
			[3, 2]
		],
		2
	)
	const held = progressAt(
		[
			[1, 0],
			[2, 1]
		],
		1
	)
	const change = progressEvent(Option.some(ProgressVersion.make(held)), now)
	assert.deepStrictEqual([change.reset, Array.map(change.upserted, point => point.key.number)], [false, [3]])
	assert.deepStrictEqual(progressWith(held, change), now)
	assert.strictEqual(progressWith(now, progressEvent(Option.some(ProgressVersion.make(now)), now)), now)

	const restarted = progressEvent(Option.some(ProgressVersion.make({epoch: 'before', version: 9})), now)
	assert.deepStrictEqual([restarted.reset, restarted.upserted.length], [true, 3])
	assert.deepStrictEqual(progressWith(held, restarted), now)
})

it.effect(
	'leaves out a stored row that does not decode or whose number names no chapter',
	Effect.fnUntraced(function* () {
		const row = {done: 0, page: 1, series: 'manga'}
		const rows = Array.map([-1, 1e-7, 1e21, 0, 236.5], number => ({...row, number}))
		const read = yield* readable(ReadingPosition.select)([...rows, {...row, number: 7, page: -1}])
		assert.deepStrictEqual(Array.map(read, Struct.get('number')), [0, 236.5])
	})
)
