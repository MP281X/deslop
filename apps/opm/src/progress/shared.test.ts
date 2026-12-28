import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Layer, Option, Stream, Struct} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient} from 'effect/sql'

import {layerMemoryStore} from '@deslop/runtime/server/store'

import {empty, received, recorded, sent} from './shared.ts'

import {makeCatalogue} from '#chapters/catalogue.ts'
import {ChapterNumber, Position, ProgressPoint, keyOf} from '#chapters/contract.ts'
import {readingMigrations} from '#chapters/migrations.ts'
import {PlannedTurn} from '#chapters/shared.ts'

const key = keyOf({number: ChapterNumber.make(240), series: 'manga'})
const now = DateTime.makeUnsafe(100)
function turn(page: number) {
	return PlannedTurn.make({finish: false, key, page, pages: 6})
}

function point(page: number, readAt: number) {
	return ProgressPoint.make({key, readAt: DateTime.makeUnsafe(readAt), reading: Position.make({done: page >= 5, page})})
}

it('keeps only the latest turn through reconnect, a delayed reply and a turn back from the end', () => {
	const first = recorded(empty, turn(5), now)
	const last = recorded(first, turn(2), now)
	const reply = sent(received([point(4, 500)])(last), Option.getOrThrow(Array.head(first.places)))
	assert.deepStrictEqual(reply.pending, [key])
	assert.deepStrictEqual(reply.places, [
		ProgressPoint.make({key, readAt: now, reading: Position.make({done: true, page: 2})})
	])
	const kept = sent(reply, Option.getOrThrow(Array.head(reply.places)))
	assert.isEmpty(kept.pending)
	assert.deepStrictEqual(kept.places, reply.places)
})

it('leaves a chapter already finished at its last page alone when reading on', () => {
	const done = received([point(5, 10)])(empty)
	assert.strictEqual(recorded(done, PlannedTurn.make(Struct.assign(turn(5), {finish: true})), now), done)
})

it.layer(Layer.merge(Layer.provideMerge(readingMigrations, layerMemoryStore), Digest.layerWebCrypto))(test => {
	test.effect(
		'stores the last received place, even a lower page with an older date, and clamps a repaired chapter',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* sql`INSERT INTO chapters (series, number, title, pages, source) VALUES ('manga', 240, '', '["1","2","3","4","5","6"]', '')`
			const server = yield* makeCatalogue
			const places = Effect.flatMap(Stream.runHead(server.progress), Effect.fromOption)
			yield* server.write(point(7, 500))
			assert.deepStrictEqual(yield* places, [point(5, 500)])
			yield* server.write(point(1, 50))
			assert.deepStrictEqual(yield* places, [point(1, 50)])
		})
	)
})
