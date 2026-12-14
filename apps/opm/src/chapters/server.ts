import {Array, Context, Effect, Layer, Metric, Option, Order, Queue, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {counted} from '@deslop/runtime/shared/metrics'
import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {makeCatalogue} from './catalogue.ts'
import {Chapter, ChapterIdentity, ChapterRepair, ChapterState, ChaptersError, Series} from './contract.ts'
import {makeDiscovery} from './discovery.ts'
import {migrations, readingMigrations} from './migrations.ts'

import {numbersOf, missingRanges, rangeLabel} from '#chapters/sources.ts'
import type {PushError} from '#push/contract.ts'
import {Push} from '#push/server.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly chapters: never
		// Reactivity subscribes all record keys to their common parent. Separate strings keep a repair local to its chapter.
		readonly [manifest: `${string}:${number}`]: never
	}
}

function asStorageChaptersError(cause: SqlError.SqlError | Schema.SchemaError | PushError) {
	return ChaptersError.make({cause: Option.some(cause), message: 'The chapter storage failed.'})
}

export class Chapters extends Context.Service<Chapters>()('@deslop/opm/chapters/server/Chapters', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const discovery = yield* makeDiscovery
		const repairs = yield* Queue.sliding<void>(1)
		const push = yield* Push
		const catalogueReads = yield* makeCatalogue
		const syncs = Metric.counter('opm.syncs', {description: 'Chapter sync rounds by outcome'})
		const newChapters = Metric.counter('opm.chapters.new', {description: 'New chapters by series'})

		const listStates = SqlSchema.findAll({
			Request: Schema.Void,
			Result: ChapterState,
			execute: () => sql`SELECT series, number, notified, postedAt, revisedAt, source FROM chapters`
		})
		const reportedPage = SqlSchema.findOneOption({
			Request: ChapterRepair,
			Result: ChapterIdentity,
			execute: request => sql`
				SELECT series, number FROM chapters
				WHERE series = ${request.chapter.series} AND number = ${request.chapter.number}
				AND EXISTS (SELECT 1 FROM json_each(chapters.pages) WHERE value = ${request.src})
			`
		})
		const listPending = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Chapter,
			execute: () => sql`SELECT * FROM chapters WHERE notified = 0 ORDER BY number, series`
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
		const states = Effect.mapError(listStates(), asStorageChaptersError)

		const sync = counted(
			syncs,
			outcome => ({outcome}),
			Effect.gen(function* () {
				const round = yield* discovery.round(states)
				const inserts = [...round.fresh, ...round.backfilled]
				yield* Effect.forEach(
					inserts,
					chapter => Metric.update(Metric.withAttributes(newChapters, {series: chapter.series}), 1),
					{concurrency: 1, discard: true}
				)
				const changed = Array.isReadonlyArrayNonEmpty(inserts) || Array.isReadonlyArrayNonEmpty(round.revisions)
				const changes = Effect.gen(function* () {
					for (const chapter of inserts) {
						yield* insertChapter(chapter)
						if (!chapter.notified) yield* push.takeRecipients(ChapterIdentity.make(chapter))
					}
					for (const chapter of round.revisions) {
						yield* revise({
							number: chapter.number,
							pages: chapter.pages,
							revisedAt: chapter.postedAt,
							series: chapter.series,
							source: chapter.source
						})
					}
				})
				const saved = yield* Effect.withSpan(
					Effect.gen(function* () {
						if (changed) {
							yield* pipe(
								changes,
								sql.withTransaction,
								Reactivity.mutation([
									'chapters',
									...Array.map([...inserts, ...round.revisions], ChapterIdentity.format)
								]),
								Effect.mapError(asStorageChaptersError)
							)
						}
						if (Array.isReadonlyArrayNonEmpty(round.backfilled)) {
							yield* Effect.logInfo(`Backfilled ${round.backfilled.length} chapters from the community indexes`)
						}
						const catalogue = yield* changed ? states : Effect.succeed(round.current)
						yield* Effect.annotateCurrentSpan({
							backfilled: round.backfilled.length,
							committed: changed,
							fresh: round.fresh.length,
							revised: round.revisions.length,
							rows: catalogue.length
						})
						for (const series of Series.literals) {
							const numbers = numbersOf(catalogue, series)
							if (Array.isReadonlyArrayNonEmpty(numbers)) {
								yield* Effect.annotateCurrentSpan({
									[`${series}.first`]: Array.min(numbers, Order.Number),
									[`${series}.last`]: Array.max(numbers, Order.Number)
								})
							}
						}
						return catalogue
					}),
					'Chapters.catalogue'
				)
				const unreadable = [
					...Array.flatMap(Series.literals, kind => Array.map(missingRanges(saved, kind), rangeLabel(kind))),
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
		)

		// Discovery has no say in what the iPhone sees, so marking a chapter announced tells no subscriber.
		const notify = Effect.ignore(
			Effect.gen(function* () {
				for (const chapter of yield* Effect.mapError(listPending(), asStorageChaptersError)) {
					yield* Effect.ignore(
						Effect.gen(function* () {
							if (!(yield* push.announce(chapter))) return
							yield* Effect.mapError(
								announce({notified: true, number: chapter.number, series: chapter.series}),
								asStorageChaptersError
							)
						}),
						{log: 'Warn', message: `Chapter ${ChapterIdentity.format(chapter)} was not announced yet`}
					)
				}
			}),
			{log: 'Warn', message: 'The new chapters were not announced'}
		)

		// A failed page names a chapter the next round must read again, and wakes that round now instead of at the hour.
		const repair = Effect.fn('Chapters.repair')(function* (request: ChapterRepair) {
			const current = yield* Effect.mapError(reportedPage(request), asStorageChaptersError)
			if (Option.isNone(current)) return
			yield* discovery.report(current.value, request.src)
			yield* Queue.offer(repairs, undefined)
		})
		const prune = Effect.ignore(
			sql`DELETE FROM deliveries WHERE EXISTS (SELECT 1 FROM chapters WHERE chapters.series = deliveries.series AND chapters.number = deliveries.number AND notified = 1)`,
			{log: 'Warn', message: 'Finished deliveries were not pruned'}
		)
		const cycle = detached(
			'Chapters.sync',
			withOutcome(
				notify.pipe(
					Effect.andThen(Effect.ignore(sync, {log: 'Warn', message: 'The chapter sync failed'})),
					Effect.andThen(notify),
					Effect.andThen(prune)
				)
			)
		)

		// Alerts left by an earlier round or a restart go out before discovery's wait; what discovery finds is announced in the same round, then an hour passes, or a reader reports a dead page, before both communities are read again.
		yield* cycle.pipe(
			Effect.andThen(
				Effect.forever(
					Effect.gen(function* () {
						yield* Effect.timeoutOrElse(Queue.take(repairs), {duration: '1 hour', orElse: () => Effect.void})
						yield* cycle
					})
				)
			),
			Effect.forkScoped
		)

		return {...catalogueReads, repair}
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
