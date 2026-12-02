import {
	Array,
	Boolean,
	Effect,
	Equal,
	Function,
	HashMap,
	Option,
	Schema,
	Semaphore,
	Stream,
	SubscriptionRef,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {listEvents} from '@deslop/runtime/shared/list'

import {
	Chapter,
	ChapterEntry,
	ChapterIdentity,
	ChaptersError,
	Manifest,
	ProgressPoint,
	ReadingChapter,
	ReadingError,
	ReadingPosition,
	ReadingWrite,
	keyOf
} from './contract.ts'
import type {ReadingTurn} from './contract.ts'

const EntryRow = ChapterEntry.mapFields(fields => ({
	...fields,
	cover: Schema.OptionFromNullOr(Schema.String),
	postedAt: Chapter.select.fields.postedAt
}))

type ManifestRow = typeof ManifestRow.Type
const ManifestRow = Schema.Struct({
	...ChapterIdentity.fields,
	pages: Schema.String,
	revisedAt: Chapter.select.fields.revisedAt
})

type ManifestPages = typeof ManifestPages.Type
const ManifestPages = Schema.fromJsonString(ReadingChapter.fields.pages)

export function manifestKey(chapter: ChapterIdentity): `manifest:${string}` {
	return `manifest:${keyOf(chapter)}`
}

function readError(cause: SqlError.SqlError | Schema.SchemaError) {
	return ChaptersError.make({cause, message: 'The chapter storage failed.'})
}

export const makeCatalogue = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const listCatalogue = SqlSchema.findAll({
		Request: Schema.Void,
		Result: EntryRow,
		execute: () => sql`
			SELECT series, number, title, postedAt,
				CASE WHEN json_valid(pages) THEN
					CASE WHEN json_type(pages, '$[0]') = 'text' THEN NULLIF(json_extract(pages, '$[0]'), '') END
				END AS cover,
				CASE WHEN json_valid(pages) THEN json_array_length(pages) ELSE 0 END AS pageCount
			FROM chapters ORDER BY number DESC, series
		`
	})
	const catalogue = yield* pipe(
		sql.reactive(['chapters'], listCatalogue()),
		Stream.mapError(readError),
		Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
	)

	const readManifest = SqlSchema.findOneOption({
		Request: ChapterIdentity,
		Result: ManifestRow,
		execute: chapter => sql`
			SELECT series, number, pages, revisedAt FROM chapters
			WHERE series = ${chapter.series} AND number = ${chapter.number}
		`
	})

	const positions = yield* Effect.mapError(
		SqlSchema.findAll({
			Request: Schema.Void,
			Result: ReadingPosition,
			execute: () => sql`SELECT * FROM ${sql(ReadingPosition.table)}`
		})(),
		readError
	)
	const progress = yield* SubscriptionRef.make({
		last: Option.none<ProgressPoint>(),
		positions: HashMap.fromIterable(
			Array.map(positions, position => [keyOf(position), ProgressPoint.make({position, version: 0})] as const)
		),
		version: 0
	})
	const epoch = yield* Effect.sync(() => SecureRandom.uuidV4Unsafe())

	const permit = Semaphore.makeUnsafe(1)
	const write = SqlSchema.void({
		Request: ReadingPosition.insert,
		execute: row =>
			sql`INSERT INTO ${sql(ReadingPosition.table)} ${sql.insert(row)} ON CONFLICT (series, number) DO UPDATE SET done = excluded.done, page = excluded.page`
	})

	return {
		events: listEvents(catalogue, keyOf),
		manifest: (chapter: ChapterIdentity) => {
			const key = keyOf(chapter)
			return pipe(
				sql.reactive([manifestKey(chapter)], readManifest(chapter)),
				Stream.mapError(readError),
				Stream.mapEffect(
					Effect.fnUntraced(function* (row) {
						const saved = yield* SubscriptionRef.get(progress)
						const found = Option.getOrUndefined(row)
						if (found === undefined) return Manifest.cases.Missing.make({key})
						const pages = Option.getOrUndefined(Schema.decodeOption(ManifestPages)(found.pages))
						if (pages === undefined) return Manifest.cases.Missing.make({key})
						const point = Option.getOrUndefined(HashMap.get(saved.positions, key))
						return Manifest.cases.Selected.make({
							chapter: {
								base: {epoch, version: point?.version ?? 0},
								number: found.number,
								pages,
								reading: Option.fromUndefinedOr(point?.position),
								series: found.series
							},
							key,
							revision: found.revisedAt
						})
					})
				),
				Stream.changes
			)
		},
		progress: pipe(
			SubscriptionRef.changes(progress),
			Stream.buffer({capacity: 1, strategy: 'sliding'}),
			Stream.mapAccum(Function.constant(-1), (previous, snapshot) => {
				const reset = previous < 0 || previous + 1 !== snapshot.version
				const upserted = Boolean.match(reset, {
					onFalse: () => Option.toArray(snapshot.last),
					onTrue: () => Array.fromIterable(HashMap.values(snapshot.positions))
				})
				return [snapshot.version, [{epoch, reset, upserted, version: snapshot.version}]] as const
			})
		),
		write: Effect.fn('Chapters.write')(
			function* (turn: ReadingTurn) {
				const key = keyOf(turn.position)
				const current = yield* SubscriptionRef.get(progress)
				const before = Option.getOrUndefined(HashMap.get(current.positions, key))
				const base = {epoch, version: before?.version ?? 0}
				// Another reader's commit is not the base this turn saw, even when the new page is lower.
				if (
					!Equal.equals(turn.base, base) ||
					(before?.position.done === true && !turn.position.done && turn.mark !== true)
				) {
					return ReadingWrite.cases.Stale.make({base})
				}
				const page = yield* Boolean.match(turn.mark === true, {
					onFalse: () => Effect.succeed(turn.position.page),
					onTrue: () =>
						pipe(
							readManifest(turn.position),
							Effect.flatMap(Effect.fromOption),
							Effect.flatMap(row => Effect.fromOption(Schema.decodeOption(ManifestPages)(row.pages))),
							Effect.mapBoth({
								onFailure: cause => ReadingError.make({cause, message: 'The chapter is unavailable.'}),
								onSuccess: pages =>
									Boolean.match(turn.position.done, {onFalse: Function.constant(0), onTrue: () => pages.length - 1})
							})
						)
				})
				const position = ReadingPosition.make({...turn.position, page})
				if (Equal.equals(before?.position, position)) return ReadingWrite.cases.Saved.make({base})
				yield* Effect.mapError(write(position), cause =>
					ReadingError.make({cause, message: 'The reading position could not be saved.'})
				)
				// A saved position and its version refer to the same committed point.
				const version = current.version + 1
				yield* SubscriptionRef.set(progress, {
					last: Option.some({position, version}),
					positions: HashMap.set(current.positions, key, {position, version}),
					version
				})
				return ReadingWrite.cases.Saved.make({base: {epoch, version}})
			},
			(effect, turn) =>
				Effect.andThen(
					Effect.annotateCurrentSpan({
						chapter: turn.position.number,
						done: turn.position.done,
						page: turn.position.page,
						series: turn.position.series
					}),
					permit.withPermit(Effect.uninterruptible(effect))
				)
		)
	}
})
