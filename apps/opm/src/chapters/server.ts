import {Array, Context, Effect, Layer, Option, Stream, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {Owner} from '@deslop/runtime/server/owner'

import {makeCatalogue, readable} from './catalogue.ts'
import {ChapterIdentity} from './contract.ts'
import {Crawl} from './crawl.ts'
import {readingMigrations} from './migrations.ts'

// How many rows one statement writes.
const BATCH = 500

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly chapters: never
		readonly reading: never
		// Reactivity subscribes all record keys to their common parent. Separate strings keep a repair local to its chapter.
		readonly [manifest: `${string}:${number}`]: never
	}
}

// Brings a person's chapters up to the shared crawl's. They are theirs, so where they read points at rows of their own file, and it holds whatever the crawl does.
const follow = Effect.gen(function* () {
	const crawl = yield* Crawl
	const sql = yield* SqlClient.SqlClient
	const reactivity = yield* Reactivity.Reactivity
	const takeOver = Effect.fnUntraced(function* (crawled: Effect.Success<typeof crawl.crawled>) {
		const rows = yield* pipe(
			crawled.chapters,
			Array.chunksOf(BATCH),
			Effect.forEach(
				chapters => sql`
					INSERT INTO chapters ${sql.insert(chapters)} ON CONFLICT (series, number) DO UPDATE SET
						title = excluded.title, pages = excluded.pages, source = excluded.source,
						postedAt = excluded.postedAt, announcedAt = excluded.announcedAt
					WHERE (title, pages, source, postedAt, announcedAt)
						IS NOT (excluded.title, excluded.pages, excluded.source, excluded.postedAt, excluded.announcedAt)
					RETURNING series, number
				`,
				{concurrency: 1}
			)
		)
		const gone = yield* pipe(
			crawled.gone,
			Array.chunksOf(BATCH),
			Effect.forEach(pages => sql`INSERT INTO gone_pages ${sql.insert(pages)} ON CONFLICT DO NOTHING RETURNING src`, {
				concurrency: 1
			})
		)
		return {chapters: yield* readable(ChapterIdentity)(Array.flatten(rows)), gone: Array.flatten(gone)}
	}, sql.withTransaction)
	const catchUp = Effect.gen(function* () {
		const changed = yield* takeOver(yield* crawl.crawled)
		if (Array.isReadonlyArrayEmpty(changed.chapters) && Array.isReadonlyArrayEmpty(changed.gone)) return
		reactivity.invalidateUnsafe(['chapters', ...Array.map(changed.chapters, ChapterIdentity.format)])
	})
	yield* catchUp
	yield* crawl.news.pipe(
		Stream.runForEach(() => Effect.ignore(catchUp, {log: 'Warn', message: 'A copy of the chapters could not follow'})),
		Effect.forkScoped
	)
})

// One owner's shelf: the chapters, and where they are in each.
export class Chapters extends Context.Service<Chapters>()('@deslop/opm/chapters/server/Chapters', {
	make: Effect.gen(function* () {
		const crawl = yield* Crawl
		// The admin's file is the one the crawl writes.
		if (Option.isSome((yield* Owner).person)) yield* follow
		return {...(yield* makeCatalogue), ...Struct.pick(crawl, ['lose', 'repair'])}
	})
}) {
	static readonly migrations = readingMigrations

	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(Digest.layerWebCrypto),
		Layer.provide(this.migrations)
	)
}
