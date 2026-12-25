import {Array, Context, DateTime, Duration, Effect, Layer, Option, Queue, Schema, Stream, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'
import {everySoOften} from '@deslop/runtime/server/rounds'

import {makeCatalogue, readable} from './catalogue.ts'
import {Chapter, ChapterIdentity, ChapterRepair, ChaptersError, SourceKind, SourceRest} from './contract.ts'
import {makeDiscovery} from './discovery.ts'
import {migrations, readingMigrations} from './migrations.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly chapters: never
		readonly reading: never
		// Reactivity subscribes all record keys to their common parent. Separate strings keep a repair local to its chapter.
		readonly [manifest: `${string}:${number}`]: never
	}
}

// How long each kind of source is left alone from the start of a read, which takes up to two minutes when a site hangs: the readers for an hour after it ended, and a chapter only a community lists is still found the same day.
const RESTS = {indexes: Duration.hours(6), readers: Duration.minutes(63)}

function asStorageChaptersError(cause: SqlError.SqlError | Schema.SchemaError) {
	return ChaptersError.make({cause: Option.some(cause), message: 'The chapter storage failed.'})
}

export class Chapters extends Context.Service<Chapters>()('@deslop/opm/chapters/server/Chapters', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const discovery = yield* makeDiscovery
		const repairs = yield* Queue.sliding<void>(1)
		const catalogueReads = yield* makeCatalogue

		const reportedPage = SqlSchema.findOneOption({
			Request: ChapterRepair,
			Result: ChapterIdentity,
			execute: request => sql`
				SELECT series, number FROM chapters
				WHERE series = ${request.chapter.series} AND number = ${request.chapter.number}
				AND EXISTS (SELECT 1 FROM json_each(chapters.pages) WHERE value = ${request.src})
			`
		})
		const insertChapter = SqlSchema.void({
			Request: Chapter.insert,
			execute: row => sql`INSERT INTO ${sql(Chapter.table)} ${sql.insert(row)}`
		})
		const revise = SqlSchema.void({
			Request: Chapter.update.mapFields(Struct.pick(['number', 'pages', 'series', 'source'])),
			execute: row => sql`
				UPDATE ${sql(Chapter.table)} SET ${sql.update(row, ['number', 'series'])}
				WHERE series = ${row.series} AND number = ${row.number}
			`
		})
		const saved = sql`SELECT series, number FROM chapters`.pipe(
			Effect.flatMap(readable(ChapterIdentity)),
			Effect.mapError(asStorageChaptersError)
		)

		const resting = SqlSchema.findAll({
			Request: Schema.DateTimeUtcFromMillis,
			Result: SourceRest.select.mapFields(Struct.pick(['kind'])),
			execute: now => sql`SELECT kind FROM ${sql(SourceRest.table)} WHERE until > ${now}`
		})
		const rest = SqlSchema.void({
			Request: SourceRest.insert,
			execute: row => sql`
				INSERT INTO ${sql(SourceRest.table)} ${sql.insert(row)} ON CONFLICT (kind) DO UPDATE SET until = excluded.until
			`
		})

		const sync = Effect.gen(function* () {
			const now = yield* DateTime.now
			const rested = Array.map(yield* Effect.mapError(resting(now), asStorageChaptersError), Struct.get('kind'))
			// A page that a round replaced meanwhile is no news.
			const dead = yield* Effect.mapError(
				discovery.dead(page => Effect.map(reportedPage(page), Option.isSome)),
				asStorageChaptersError
			)
			if (Array.contains(rested, 'readers') && Array.isReadonlyArrayEmpty(dead)) return false
			// A dead page has the readers read early, which counts as their hour's read. The indexes only fill what they lack, so they are read with them, never alone.
			const due = Array.difference(SourceKind.literals, Array.difference(rested, ['readers']))
			const current = yield* saved
			// Noted before a site is asked, so storage that fails asks none again. Also a site that does not answer rests, as it is asked three times.
			yield* pipe(
				due,
				Effect.forEach(kind => rest(SourceRest.make({kind, until: DateTime.addDuration(now, RESTS[kind])})), {
					concurrency: 1,
					discard: true
				}),
				Effect.mapError(asStorageChaptersError)
			)
			const round = yield* discovery.round(current, due, dead)
			const changed = Array.isReadonlyArrayNonEmpty(round.fresh) || Array.isReadonlyArrayNonEmpty(round.revisions)
			const changes = Effect.gen(function* () {
				for (const chapter of round.fresh) yield* insertChapter(chapter)
				for (const chapter of round.revisions) {
					yield* revise({number: chapter.number, pages: chapter.pages, series: chapter.series, source: chapter.source})
				}
			})
			yield* Effect.withSpan(
				Effect.gen(function* () {
					if (changed) {
						yield* pipe(
							changes,
							sql.withTransaction,
							Reactivity.mutation([
								'chapters',
								...Array.map([...round.fresh, ...round.revisions], ChapterIdentity.format)
							]),
							Effect.mapError(asStorageChaptersError)
						)
					}
					yield* Effect.annotateCurrentSpan({
						committed: changed,
						fresh: round.fresh.length,
						revised: round.revisions.length,
						rows: current.length + round.fresh.length
					})
				}),
				'Chapters.catalogue'
			)
			if (Array.isReadonlyArrayNonEmpty(round.unreadable)) {
				yield* Effect.logWarning('No readable source for chapters', round.unreadable)
			}
			if (round.readerOutage) {
				return yield* ChaptersError.make({message: 'No chapter reader could be read.'})
			}
			return changed
		})

		// A failed page names a chapter to read again, and wakes the next round now.
		const repair = Effect.fn('Chapters.repair')(function* (request: ChapterRepair) {
			if (yield* discovery.report(request)) yield* Queue.offer(repairs, undefined)
		})
		// Each minute looks whether a site is due. The pages of a broken chapter are reported one after another, and one round takes them together.
		yield* everySoOften(
			'Chapters.sync',
			{
				every: '1 minute',
				failed: 'The chapter sync failed',
				when: Stream.debounce(Stream.fromQueue(repairs), '2 seconds')
			},
			sync
		)

		return {...catalogueReads, repair}
	})
}) {
	// The reading ledger points at the chapters, so it runs after theirs.
	static readonly migrations = Layer.provide(
		layerMigrations('reading_migrations', readingMigrations),
		layerMigrations('chapters_migrations', migrations)
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
