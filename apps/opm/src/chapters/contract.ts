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

export class ChaptersError extends Schema.TaggedError<ChaptersError>()('ChaptersError', {
	cause: LocalCause,
	message: Schema.String
}) {}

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

export class ReadingError extends Schema.TaggedError<ReadingError>()('ReadingError', {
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

export type Position = typeof Position.Type
export const Position = Schema.Struct({done: Schema.Boolean, page: Schema.Natural})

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

export type CatalogueEvent = typeof CatalogueEvent.Type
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

// What a reader asked for. The server derives the committed position from it: a turn keeps a finished chapter finished, a finish and a Read end on the last page, an Unread forgets the chapter.
export type ReadingIntent = typeof ReadingIntent.Type
export const ReadingIntent = Schema.TaggedUnion({
	Finish: {chapter: ChapterIdentity},
	Mark: {chapter: ChapterIdentity, read: Schema.Boolean},
	Turn: {chapter: ChapterIdentity, page: Schema.Natural}
})

// An intent and the committed version it was decided against.
export type ReadingSave = typeof ReadingSave.Type
export const ReadingSave = Schema.Struct({base: ProgressVersion, intent: ReadingIntent})

export type ReadingWrite = typeof ReadingWrite.Type
export const ReadingWrite = Schema.TaggedUnion({Saved: {base: ProgressVersion}, Stale: {base: ProgressVersion}})

export type Reading = typeof Reading.Type
export const Reading = Schema.Literals(['unread', 'reading', 'read'])

// One meaning everywhere: a chapter is opened from its first page on, and read once finished.
export function readingOf(position: Option.Option<Position>): Reading {
	return Option.match(position, {
		onNone: Function.constant<Reading>('unread'),
		onSome: found => (found.done ? 'read' : 'reading')
	})
}

// A release is new while unread and newer than the newest chapter opened; before any is opened, none is.
export function isNewRelease(reading: Reading, number: ChapterNumber, newestOpened: Option.Option<ChapterNumber>) {
	return reading === 'unread' && Option.exists(newestOpened, opened => number > opened)
}

// The position an intent commits over the one before it, none for Unread; a failure when the chapter has no such page.
export function committedReading(
	intent: ReadingIntent,
	pages: number,
	before: Option.Option<Position>
): Result.Result<Option.Option<Position>, 'missing-page'> {
	const last = pages - 1
	if (last < 0) return Result.fail('missing-page' as const)
	return ReadingIntent.match(intent, {
		Finish: () => Result.succeed(Option.some({done: true, page: last})),
		Mark: mark => Result.succeed(mark.read ? Option.some({done: true, page: last}) : Option.none()),
		Turn: turn => {
			if (turn.page > last) return Result.fail('missing-page' as const)
			return Result.succeed(
				Option.some({done: turn.page === last || Option.exists(before, position => position.done), page: turn.page})
			)
		}
	})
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

export type ChapterRepair = typeof ChapterRepair.Type
export const ChapterRepair = Schema.Struct({chapter: ChapterIdentity, src: Schema.String})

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
export type CubariSeries = typeof CubariSeries.Type
export const CubariSeries = Schema.Struct({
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

export type Post = typeof Post.Type
export const Post = Schema.Struct({
	links: Schema.NonEmptyArray(Schema.String),
	number: ChapterNumber,
	postedAt: DateTimeUtcFromFiniteMillis,
	series: Series
})

// A reader link that answered 404 or 410 for its chapter, and when; skipped for a while as long as the discovery posts still reference it.
export type DeadLink = typeof DeadLink.Type
export const DeadLink = Schema.Struct({at: Schema.DateTimeUtc, key: ChapterKey, link: Schema.String})
