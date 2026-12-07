import {Order, Schema, SchemaTransformation, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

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
	cause: Schema.OptionFromOptional(Schema.Defect()),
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
	cause: Schema.OptionFromOptional(Schema.Defect()),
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

export type ProgressPoint = typeof ProgressPoint.Type
export const ProgressPoint = Schema.Struct({position: ReadingPosition.json, version: Schema.Natural})

export type ProgressEvent = typeof ProgressEvent.Type
export const ProgressEvent = Schema.Struct({
	...ProgressVersion.fields,
	reset: Schema.Boolean,
	upserted: Schema.Array(ProgressPoint)
})

export type ReadingTurn = typeof ReadingTurn.Type
export const ReadingTurn = Schema.Struct({
	base: ProgressVersion,
	mark: Schema.OptionFromOptionalKey(Schema.Literal(true)),
	position: ReadingPosition.json
})

export type ReadingWrite = typeof ReadingWrite.Type
export const ReadingWrite = Schema.TaggedUnion({Saved: {base: ProgressVersion}, Stale: {base: ProgressVersion}})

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
	Rpc.make('chapters.write', {error: ReadingError, payload: ReadingTurn, success: ReadingWrite})
)

// One row of `chapters`: catalogue and provenance. Reading progress lives in its own table.
export class Chapter extends Model.Class<Chapter>('Chapter')({
	// Set once every iPhone registered when the chapter was saved has been told, or when the chapter arrived before anyone could be.
	notified: Schema.BooleanFromBit,
	...ChapterIdentity.fields,
	pages: Model.JsonFromString(Schema.Array(Schema.String)),
	postedAt: Model.FieldOption(DateTimeUtcFromFiniteMillis),
	// When the revision that supplied the current pages was posted; only a later revision replaces them.
	revisedAt: Model.FieldOption(DateTimeUtcFromFiniteMillis),
	// The reader link the pages came from, so a revision that links it again is not read.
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
	revised: Schema.Boolean,
	series: Series
})

// A reader link that answered 404 for its chapter, and when; skipped for a while as long as the discovery posts still reference it.
export type DeadLink = typeof DeadLink.Type
export const DeadLink = Schema.Struct({at: Schema.DateTimeUtc, key: ChapterKey, link: Schema.String})
