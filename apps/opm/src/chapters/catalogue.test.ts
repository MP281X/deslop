import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, Option, Schema, Stream, Struct} from 'effect'

import {Digest} from 'effect/crypto'

import {layerMemoryStore} from '@deslop/runtime/server/store'

import {EntryRow, makeCatalogue, readable} from './catalogue.ts'
import {CatalogueEvent, ReadingPosition} from './contract.ts'
import {readingMigrations} from './migrations.ts'

// The revision that names an empty list: the SHA-256 of `[]`.
const EMPTY_REVISION = '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945'

it.effect(
	'leaves out a stored row that does not decode or whose number names no chapter',
	Effect.fnUntraced(function* () {
		const row = {done: 0, page: 1, readAt: 1000, series: 'manga'}
		const rows = Array.map([-1, 1e-7, 1e21, 0, 236.5], number => ({...row, number}))
		const read = yield* readable(ReadingPosition.select)([...rows, {...row, number: 7, page: -1}])
		assert.deepStrictEqual(Array.map(read, Struct.get('number')), [0, 236.5])
	})
)

it('gives no cover to a chapter whose first page is gone', () => {
	const covers = Array.map(
		['', '\\"b\\"', '\\"a\\"'],
		gone =>
			Schema.decodeSync(Schema.fromJsonString(EntryRow))(
				`{"cover":"a","gone":"[${gone}]","number":3,"pageCount":2,"postedAt":null,"series":"manga","title":""}`
			).cover
	)
	assert.deepStrictEqual(covers, [Option.some('a'), Option.some('a'), Option.none()])
})

it.layer(Layer.merge(Layer.provideMerge(readingMigrations, layerMemoryStore), Digest.layerWebCrypto))(test => {
	test.effect(
		'sends the whole list to a reader that holds none or an older one, and only its revision to one that holds it',
		Effect.fnUntraced(function* () {
			const catalogue = yield* makeCatalogue
			const [whole, older, same] = yield* Effect.forEach(
				[Option.none(), Option.some('older'), Option.some(EMPTY_REVISION)],
				held => Effect.flatMap(Stream.runHead(catalogue.events({held})), Effect.fromOption),
				{concurrency: 1}
			)
			assert.deepStrictEqual(whole, CatalogueEvent.make({entries: Option.some([]), revision: EMPTY_REVISION}))
			assert.deepStrictEqual(older, whole)
			assert.deepStrictEqual(same, CatalogueEvent.make({entries: Option.none(), revision: EMPTY_REVISION}))
		})
	)
})
