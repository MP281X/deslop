import {Function, HashMap, Option, Order, Result, Schema, SchemaTransformation, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {LocalCause} from '@deslop/runtime/shared/cause'
import {DateTimeUtcFromFiniteMillis, DateTimeUtcFromFiniteSeconds} from '@deslop/runtime/shared/time'

export type ChapterNumber = typeof ChapterNumber.Type
export const ChapterNumber = pipe(Schema.Finite, Schema.brand('ChapterNumber'))

export type ChapterNumberFromString = typeof ChapterNumberFromString.Type
// A chapter number as a source writes it, digits with an optional decimal part, so "NaN", "Infinity" or "1e12" names no chapter.
export const ChapterNumberFromString = pipe(
	Schema.String.check(Schema.isPattern(/^\d+(?:\.\d+)?$/u)),
	Schema.decodeTo(ChapterNumber, SchemaTransformation.numberFromString)
)

export type ChapterKey = typeof ChapterKey.Type
export const ChapterKey = pipe(Schema.String, Schema.brand('ChapterKey'))

export class ChaptersError extends Schema.TaggedError<ChaptersError, {readonly brand: unique symbol}>()(
	'ChaptersError',
	{cause: LocalCause, message: Schema.String}
) {}

export type Series = typeof Series.Type
export const Series = Schema.Literals(['manga', 'webcomic'])

export type ChapterIdentity = typeof ChapterIdentity.Type
export const ChapterIdentity = Schema.Struct({number: ChapterNumber, series: Series})

export const byChapterNumber = Order.mapInput(
	Order.Number,
	(chapter: Pick<ChapterIdentity, 'number'>) => chapter.number
)

export function keyOf(chapter: ChapterIdentity) {
	return ChapterKey.make(`${chapter.series}:${chapter.number}`)
}

export const SERIES_NAMES = {manga: 'Manga', webcomic: 'Webcomic'}

export class ReadingError extends Schema.TaggedError<ReadingError, {readonly brand: unique symbol}>()('ReadingError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export class ReadingPosition extends Model.Class<ReadingPosition>('ReadingPosition')({
	done: Schema.BooleanFromBit,
	number: ChapterNumber,
	page: Schema.Natural,
	series: Series
}) {
	static readonly table = 'reading'
}

// What a reader asked for. The server derives the committed position from it: a turn keeps a finished chapter finished, a finish and a Read end on the last page, an Unread forgets the chapter.
export type ReadingIntent = typeof ReadingIntent.Type
export const ReadingIntent = Schema.TaggedUnion({
	Finish: {chapter: ChapterIdentity},
	Mark: {chapter: ChapterIdentity, read: Schema.Boolean},
	Turn: {chapter: ChapterIdentity, page: Schema.Natural}
})

export type Reading = typeof Reading.Type
export const Reading = Schema.Literals(['unread', 'reading', 'read'])

// Where a reader stands in a chapter they opened; an unread chapter has no position.
export class Position extends Schema.Class<Position, {readonly brand: unique symbol}>('opm/Position')({
	done: Schema.Boolean,
	page: Schema.Natural
}) {
	// The position an intent commits over the one before it, none for Unread; a failure when the chapter has no such page.
	static commit(intent: ReadingIntent, pages: number, before: Option.Option<Position>) {
		const last = Position.makeOption({done: true, page: pages - 1})
		if (Option.isNone(last)) return Result.fail('missing-page' as const)
		return ReadingIntent.match(intent, {
			Finish: () => Result.succeed<Option.Option<Position>>(last),
			Mark: mark => Result.succeed(mark.read ? last : Option.none<Position>()),
			Turn: turn =>
				Option.match(Position.turn(before, turn.page, pages), {
					onNone: () => Result.fail('missing-page' as const),
					onSome: position => Result.succeed(Option.some(position))
				})
		})
	}

	// One meaning everywhere: a chapter is opened from its first page on, and read once finished.
	static reading(position: Option.Option<Position>) {
		return Option.match(position, {
			onNone: Function.constant<Reading>('unread'),
			onSome: found => (found.done ? 'read' : 'reading')
		})
	}

	// A turn to a page the chapter has; reaching the last page finishes it, and a finished chapter stays finished.
	static turn(before: Option.Option<Position>, page: number, pages: number) {
		if (page >= pages) return Option.none<Position>()
		const done = page === pages - 1 || Option.exists(before, position => position.done)
		return Position.makeOption({done, page})
	}
}

export type ChapterEntry = typeof ChapterEntry.Type
export const ChapterEntry = Schema.Struct({
	...ChapterIdentity.fields,
	cover: Schema.OptionFromOptionalKey(Schema.String),
	pageCount: Schema.Natural,
	postedAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	title: Schema.String
})

export type ProgressVersion = typeof ProgressVersion.Type
export const ProgressVersion = Schema.Struct({epoch: Schema.String, version: Schema.Natural})

export type ReadingChapter = typeof ReadingChapter.Type
export const ReadingChapter = Schema.Struct({
	...ChapterIdentity.fields,
	base: ProgressVersion,
	pages: Schema.NonEmptyArray(Schema.NonEmptyString),
	reading: Schema.OptionFromOptionalKey(Position)
})

export type ChapterList = readonly ReadingChapter[]

export const CatalogueEvent = Schema.Struct({
	removed: Schema.Array(ChapterKey),
	reset: Schema.Boolean,
	upserted: Schema.Array(ChapterEntry)
})

// A chapter's committed position among the points, none while it is unread.
export function readingAt(positions: HashMap.HashMap<ChapterKey, ProgressPoint>, key: ChapterKey) {
	return pipe(
		positions,
		HashMap.get(key),
		Option.flatMap(point => point.reading)
	)
}

// A chapter's committed point: where reading stands, none once it was never opened or marked Unread, and the version that set it.
export type ProgressPoint = typeof ProgressPoint.Type
export const ProgressPoint = Schema.Struct({
	key: ChapterKey,
	reading: Schema.OptionFromOptionalKey(Position),
	version: Schema.Natural
})

export type ProgressEvent = typeof ProgressEvent.Type
export const ProgressEvent = Schema.Struct({
	...ProgressVersion.fields,
	reset: Schema.Boolean,
	upserted: Schema.Array(ProgressPoint)
})

// An intent and the committed version it was decided against.
export type ReadingSave = typeof ReadingSave.Type
export const ReadingSave = Schema.Struct({base: ProgressVersion, intent: ReadingIntent})

export type ReadingWrite = typeof ReadingWrite.Type
export const ReadingWrite = Schema.TaggedUnion({Saved: {base: ProgressVersion}, Stale: {base: ProgressVersion}})

// A release is new while unread and newer than the newest chapter opened; before any is opened, none is.
export function isNewRelease(reading: Reading, number: ChapterNumber, newestOpened: Option.Option<ChapterNumber>) {
	return reading === 'unread' && Option.exists(newestOpened, opened => number > opened)
}

export type Manifest = typeof Manifest.Type
export const Manifest = Schema.TaggedUnion({
	Missing: {key: ChapterKey},
	Selected: {
		chapter: ReadingChapter,
		key: ChapterKey,
		revision: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis)
	}
})

export class ChapterRepair extends Schema.Opaque<ChapterRepair, {readonly brand: unique symbol}>()(
	Schema.Struct({chapter: ChapterIdentity, src: Schema.String})
) {}

export const ChaptersRpcs = RpcGroup.make(
	Rpc.make('chapters.events', {error: ChaptersError, stream: true, success: CatalogueEvent}),
	Rpc.make('chapters.manifest', {error: ChaptersError, payload: ChapterIdentity, stream: true, success: Manifest}),
	Rpc.make('chapters.progress', {error: ChaptersError, stream: true, success: ProgressEvent}),
	Rpc.make('chapters.repair', {error: ChaptersError, payload: ChapterRepair}),
	Rpc.make('chapters.write', {error: ReadingError, payload: ReadingSave, success: ReadingWrite})
)

// One row of `chapters`: catalogue and provenance. Reading progress lives in its own table.
export class Chapter extends Model.Class<Chapter>('Chapter')({
	// Set once every iPhone registered when the chapter was saved has been told, or when the chapter arrived before anyone could be.
	notified: Schema.BooleanFromBit,
	...ChapterIdentity.fields,
	pages: Model.JsonFromString(Schema.Array(Schema.String)),
	postedAt: Model.FieldOption(DateTimeUtcFromFiniteMillis),
	// Publication date of the source used for the last repair.
	revisedAt: Model.FieldOption(DateTimeUtcFromFiniteMillis),
	// A repair prefers another reader before rechecking this one.
	source: Schema.String,
	title: Schema.String
}) {
	static readonly table = 'chapters'
}

// What discovery compares a source against: a chapter without its pages, so a round does not read every page list.
export type ChapterState = typeof ChapterState.Type
export const ChapterState = Chapter.select.mapFields(
	Struct.pick(['notified', 'number', 'postedAt', 'revisedAt', 'series', 'source'])
)

// A cubari series answer: imgur pages are objects, every other source's pages are links.
export class CubariSeries extends Schema.Opaque<CubariSeries, {readonly brand: unique symbol}>()(
	Schema.Struct({
		chapters: Schema.Record(
			Schema.String,
			Schema.Struct({
				groups: Schema.Record(
					Schema.String,
					Schema.Array(Schema.Union([Schema.String, Schema.Struct({src: Schema.String})]))
				),
				release_date: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, DateTimeUtcFromFiniteSeconds)),
				// imgchest albums without a name answer null.
				title: Schema.OptionFromOptionalKey(Schema.OptionFromNullOr(Schema.String))
			})
		)
	})
) {}

export class Post extends Schema.Opaque<Post, {readonly brand: unique symbol}>()(
	Schema.Struct({
		links: Schema.NonEmptyArray(Schema.String),
		number: ChapterNumber,
		postedAt: DateTimeUtcFromFiniteMillis,
		series: Series
	})
) {}

// A reader link that answered 404 or 410 for its chapter, and when; skipped for a while as long as the discovery posts still reference it.
export class DeadLink extends Schema.Opaque<DeadLink, {readonly brand: unique symbol}>()(
	Schema.Struct({at: Schema.DateTimeUtc, key: ChapterKey, link: Schema.String})
) {}
