import {Array, Boolean, Context, Effect, HashMap, Layer, Order, Schedule, Schema, Stream, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {listEvents} from '@deslop/runtime/shared/list'

import {
	CatalogueRow,
	Chapter,
	ChapterState,
	ChaptersError,
	ReadingError,
	ReadingPosition,
	Series,
	keyOf
} from './contract.ts'
import {makeDiscovery, missingRanges} from './discovery.ts'
import {migrations, readingMigrations} from './migrations.ts'

import type {ChapterPushError} from '#push/contract.ts'
import {Push} from '#push/server.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly chapters: never
		readonly reading: never
	}
}

function asStorageChaptersError(cause: SqlError.SqlError | Schema.SchemaError | ChapterPushError) {
	return ChaptersError.make({cause, message: 'The chapter storage failed.'})
}

export class Chapters extends Context.Service<Chapters>()('@deslop/opm/chapters/server/Chapters', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const discover = yield* makeDiscovery
		const push = yield* Push
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)

		const listStates = SqlSchema.findAll({
			Request: Schema.Void,
			Result: ChapterState,
			execute: () => sql`SELECT series, number, notified, postedAt, revisedAt, source FROM chapters`
		})
		const listPending = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Chapter,
			execute: () => sql`SELECT * FROM chapters WHERE notified = 0 ORDER BY number, series`
		})
		const listCatalogue = SqlSchema.findAll({
			Request: Schema.Void,
			Result: CatalogueRow,
			// Newest first, as the iPhone lists them.
			execute: () => sql`SELECT series, number, title, pages, postedAt FROM chapters ORDER BY number DESC, series`
		})
		const listReading = SqlSchema.findAll({
			Request: Schema.Void,
			Result: ReadingPosition,
			execute: () => sql`SELECT * FROM ${sql(ReadingPosition.table)}`
		})
		const insertChapter = SqlSchema.void({
			Request: Chapter.insert,
			execute: row => sql`INSERT INTO ${sql(Chapter.table)} ${sql.insert(row)}`
		})
		const revise = SqlSchema.void({
			Request: Chapter.update.mapFields(Struct.pick(['number', 'pages', 'revisedAt', 'series', 'source'])),
			execute: row => sql`
				UPDATE ${sql(Chapter.table)} SET ${sql.update(row, ['number', 'series'])}
				WHERE series = ${row.series} AND number = ${row.number}
			`
		})
		const announce = SqlSchema.void({
			Request: Chapter.update.mapFields(Struct.pick(['notified', 'number', 'series'])),
			execute: row => sql`
				UPDATE ${sql(Chapter.table)} SET ${sql.update(row, ['number', 'series'])}
				WHERE series = ${row.series} AND number = ${row.number}
			`
		})
		// Community imports and chapter revisions must not overwrite the reader's place.
		const write = SqlSchema.void({
			Request: ReadingPosition.insert,
			execute: row =>
				sql`INSERT INTO ${sql(ReadingPosition.table)} ${sql.insert(row)} ON CONFLICT (series, number) DO UPDATE SET done = excluded.done, page = excluded.page`
		})

		const states = Effect.mapError(listStates(), asStorageChaptersError)

		const sync = Effect.gen(function* () {
			const round = yield* discover(states)
			const inserts = [...round.fresh, ...round.backfilled]
			const changed = Array.isReadonlyArrayNonEmpty(inserts) || Array.isReadonlyArrayNonEmpty(round.revisions)
			const saved = yield* Effect.withSpan(
				Effect.gen(function* () {
					if (changed) {
						yield* pipe(
							// A chapter still to be announced is for the devices registered as it is saved.
							Effect.forEach(
								inserts,
								chapter =>
									Effect.andThen(
										insertChapter(chapter),
										Boolean.match(chapter.notified, {
											onFalse: () => push.takeRecipients(chapter),
											onTrue: () => Effect.void
										})
									),
								{concurrency: 1, discard: true}
							),
							Effect.andThen(
								Effect.forEach(
									round.revisions,
									chapter =>
										revise({
											number: chapter.number,
											pages: chapter.pages,
											revisedAt: chapter.postedAt,
											series: chapter.series,
											source: chapter.source
										}),
									{concurrency: 1, discard: true}
								)
							),
							Reactivity.mutation(['chapters']),
							sql.withTransaction,
							Effect.mapError(asStorageChaptersError)
						)
					}
					if (Array.isReadonlyArrayNonEmpty(round.backfilled)) {
						yield* Effect.logInfo(`Backfilled ${round.backfilled.length} chapters from the community indexes`)
					}
					const catalogue = yield* Boolean.match(changed, {
						onFalse: () => Effect.succeed(round.current),
						onTrue: () => states
					})
					yield* Effect.annotateCurrentSpan({
						backfilled: round.backfilled.length,
						committed: changed,
						fresh: round.fresh.length,
						revised: round.revisions.length,
						rows: catalogue.length
					})
					yield* Effect.forEach(
						Series.literals,
						series => {
							const numbers = pipe(
								catalogue,
								Array.filter(chapter => chapter.series === series),
								Array.map(chapter => chapter.number)
							)
							if (!Array.isReadonlyArrayNonEmpty(numbers)) return Effect.void
							return Effect.annotateCurrentSpan({
								[`${series}.first`]: Array.min(numbers, Order.Number),
								[`${series}.last`]: Array.max(numbers, Order.Number)
							})
						},
						{concurrency: 1, discard: true}
					)
					return catalogue
				}),
				'Chapters.catalogue'
			)
			const unreadable = [
				...Array.flatMap(Series.literals, kind =>
					Array.map(missingRanges(saved, kind), range =>
						Boolean.match(range.from === range.to, {
							onFalse: () => `${kind}:${range.from}-${range.to}`,
							onTrue: () => `${kind}:${range.from}`
						})
					)
				),
				...round.unreadable
			]
			if (Array.isReadonlyArrayNonEmpty(unreadable)) {
				yield* Effect.logWarning('No readable source for chapters', unreadable)
			}
			// The archive and the indexes were still read; the round reports the outage.
			if (round.readerOutage) {
				return yield* ChaptersError.make({message: 'Neither chapter reader could be read.'})
			}
		})

		// Discovery has no say in what the iPhone sees, so marking a chapter announced tells no subscriber.
		const notify = Effect.ignore(
			Effect.gen(function* () {
				yield* Effect.forEach(
					yield* Effect.mapError(listPending(), asStorageChaptersError),
					chapter =>
						Effect.ignore(
							Effect.gen(function* () {
								if (!(yield* push.announce(chapter))) return
								yield* Effect.mapError(
									announce({notified: true, number: chapter.number, series: chapter.series}),
									asStorageChaptersError
								)
							}),
							{log: 'Warn', message: `Chapter ${keyOf(chapter)} was not announced yet`}
						),
					{concurrency: 1, discard: true}
				)
			}),
			{log: 'Warn', message: 'The new chapters were not announced'}
		)

		// Alerts left by an earlier round or a restart go out before discovery's wait; what discovery finds is announced in the same round, then an hour passes before both communities are read again.
		yield* pipe(
			notify,
			Effect.andThen(Effect.ignore(sync, {log: 'Warn', message: 'The chapter sync failed'})),
			Effect.andThen(notify),
			Effect.andThen(
				Effect.ignore(
					sql`DELETE FROM deliveries WHERE EXISTS (SELECT 1 FROM chapters WHERE chapters.series = deliveries.series AND chapters.number = deliveries.number AND notified = 1)`,
					{log: 'Warn', message: 'Finished deliveries were not pruned'}
				)
			),
			Effect.withSpan('Chapters.sync'),
			Effect.repeat(Schedule.spaced('1 hour')),
			Effect.forkScoped
		)

		return {
			// What the iPhone watches: the whole list, then the chapters each commit changed; a page turn rereads saved places, not page lists.
			events: pipe(
				listEvents(
					pipe(
						Stream.zipLatest(sql.reactive(['chapters'], listCatalogue()), sql.reactive(['reading'], listReading())),
						Stream.mapError(asStorageChaptersError),
						Stream.map(pair => {
							const saved = HashMap.fromIterable(
								Array.map(pair[1], position => [keyOf(position), {done: position.done, page: position.page}] as const)
							)
							return Array.map(pair[0], row => ({...row, reading: HashMap.get(saved, keyOf(row))}))
						})
					),
					keyOf
				),
				Stream.map(Struct.pick(['reset', 'upserted'])),
				Stream.withSpan('Chapters.events', {attributes: {'rpc.stream': true}})
			),
			write: Effect.fn('Chapters.write')(function* (update: typeof ReadingPosition.insert.Type) {
				yield* Effect.annotateCurrentSpan({
					chapter: update.number,
					done: update.done,
					page: update.page,
					series: update.series
				})
				yield* pipe(
					write(update),
					Reactivity.mutation(['reading']),
					Effect.mapError(cause => ReadingError.make({cause, message: 'The reading position could not be saved.'}))
				)
			}, withReactivity)
		}
	})
}) {
	// The historical chapters ledger also creates devices and deliveries; the reading ledger runs after it.
	static readonly migrations = Layer.provide(
		Layer.effectDiscard(
			Migrator.make({})({loader: Migrator.fromRecord(readingMigrations), table: 'reading_migrations'})
		),
		Layer.effectDiscard(Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'chapters_migrations'}))
	)

	static readonly layer = Layer.effect(this, this.make)
}
