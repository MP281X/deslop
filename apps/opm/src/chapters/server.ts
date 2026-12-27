import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	HashSet,
	Layer,
	Option,
	Queue,
	Ref,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'
import {everySoOften} from '@deslop/runtime/server/rounds'

import {makeCatalogue, readable} from './catalogue.ts'
import {
	Chapter,
	ChapterIdentity,
	ChapterRepair,
	ChaptersError,
	GonePage,
	SourceKind,
	SourceRest,
	keyOf
} from './contract.ts'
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

export class Chapters extends Context.Service<Chapters>()('@deslop/opm/chapters/server/Chapters', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const discovery = yield* makeDiscovery
		const repairs = yield* Queue.sliding<void>(1)
		const confirmed = yield* Ref.make(HashSet.empty<string>())
		const catalogueReads = yield* makeCatalogue

		const reportedPage = SqlSchema.findOneOption({
			Request: ChapterRepair,
			Result: ChapterIdentity,
			execute: request => sql`
				SELECT series, number FROM chapters
				WHERE series = ${request.chapter.series} AND number = ${request.chapter.number}
				AND EXISTS (SELECT 1 FROM json_each(chapters.pages) WHERE value = ${request.src})
				AND NOT EXISTS (SELECT 1 FROM gone_pages WHERE src = ${request.src})
			`
		})
		const gonePages = Effect.flatMap(
			sql`
				SELECT series, number, src FROM chapters
				JOIN json_each(CASE WHEN json_valid(pages) THEN pages ELSE '[]' END) AS page
				JOIN gone_pages ON gone_pages.src = page.value
			`,
			readable(Schema.Struct({...ChapterIdentity.fields, ...GonePage.fields}))
		)
		const goneAddresses = SqlSchema.findAll({
			Request: Schema.Void,
			Result: GonePage.select,
			execute: () => sql`SELECT src FROM ${sql(GonePage.table)}`
		})
		// Noted for good, so its host is never asked for it again, and shown as missing.
		const markGone = SqlSchema.findOneOption({
			Request: Schema.String,
			Result: GonePage.select,
			execute: src => sql`INSERT INTO gone_pages (src) VALUES (${src}) ON CONFLICT DO NOTHING RETURNING src`
		})
		const lose = Effect.fn('Chapters.lose')(function* (src: string) {
			if (Option.isNone(yield* reactivity.mutation(['chapters'], markGone(src)))) return
			yield* Ref.update(confirmed, HashSet.add(src))
			yield* Queue.offer(repairs, undefined)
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
		const saved = Effect.flatMap(sql`SELECT series, number FROM chapters`, readable(ChapterIdentity))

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
			const rested = Array.map(yield* resting(now), Struct.get('kind'))
			// A page that a round replaced meanwhile is no news, nor is one known to be gone.
			const dead = yield* discovery.dead(page => Effect.map(reportedPage(page), Option.isSome))
			for (const page of dead) yield* lose(page.src)
			// The scan and cover routes already saw the host's 404. Include every chapter sharing the address without probing again.
			const missing = yield* Ref.get(confirmed)
			if (Array.contains(rested, 'readers') && HashSet.isEmpty(missing)) return false
			// A dead page has the readers read early, which counts as their hour's read. The indexes only fill what they lack, so they are read with them, never alone.
			const due = Array.difference(SourceKind.literals, Array.difference(rested, ['readers']))
			const current = yield* saved
			// Noted before a site is asked, so storage that fails asks none again. Also a site that does not answer rests, as it is asked three times.
			for (const kind of due) yield* rest(SourceRest.make({kind, until: DateTime.addDuration(now, RESTS[kind])}))
			// With the indexes, every page that is gone is looked for elsewhere.
			const lost = pipe(
				yield* gonePages,
				Array.filter(page => Array.contains(due, 'indexes') || HashSet.has(missing, page.src)),
				Array.map(page => ChapterRepair.make({chapter: keyOf(page), src: page.src}))
			)
			const gone = HashSet.fromIterable(Array.map(yield* goneAddresses(), Struct.get('src')))
			const round = yield* discovery.round(current, due, lost, gone)
			const changed = Array.isReadonlyArrayNonEmpty(round.fresh) || Array.isReadonlyArrayNonEmpty(round.revisions)
			const changes = Effect.gen(function* () {
				// Phones that registered while the sources were being read are owed the release too.
				const announcedAt = yield* DateTime.now
				for (const chapter of round.fresh) {
					yield* insertChapter(
						Option.isSome(chapter.announcedAt)
							? Struct.assign(chapter, {announcedAt: Option.some(announcedAt)})
							: chapter
					)
				}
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
							])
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
			yield* Ref.update(confirmed, HashSet.difference(missing))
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

		return {...catalogueReads, lose, repair}
	})
}) {
	// The reading ledger points at the chapters, so it runs after theirs.
	static readonly migrations = Layer.provide(
		layerMigrations('reading_migrations', readingMigrations),
		layerMigrations('chapters_migrations', migrations)
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
