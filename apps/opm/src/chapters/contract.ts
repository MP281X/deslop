import {
	DateTime,
	Array,
	Function,
	HashMap,
	Option,
	Order,
	Schema,
	SchemaTransformation,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {LocalCause} from '@deslop/runtime/shared/cause'
import {DateTimeUtcFromFiniteMillis, DateTimeUtcFromFiniteSeconds} from '@deslop/runtime/shared/time'

const CHAPTER_DIGITS = /^\d+(?:\.\d+)?$/u

export type ChapterNumber = typeof ChapterNumber.Type
// Digits with an optional decimal part: any other number could not be written in an address or a key.
export const ChapterNumber = pipe(
	Schema.Finite.check(Schema.makeFilter(number => CHAPTER_DIGITS.test(`${number}`))),
	Schema.brand('ChapterNumber')
)

export type StoredNumber = typeof StoredNumber.Type
// The same number as a row stores it. One that names no chapter is left out when the row is read, so storage admits what it always did.
export const StoredNumber = pipe(Schema.Finite, Schema.brand('ChapterNumber'))

export type ChapterNumberFromString = typeof ChapterNumberFromString.Type
// A chapter number as a source writes it, digits with an optional decimal part, so "NaN", "Infinity" or "1e12" names no chapter.
export const ChapterNumberFromString = pipe(
	Schema.String.check(Schema.isPattern(CHAPTER_DIGITS)),
	Schema.decodeTo(ChapterNumber, SchemaTransformation.numberFromString)
)

export class ChaptersError extends Schema.TaggedError<ChaptersError, {readonly brand: unique symbol}>()(
	'ChaptersError',
	{cause: LocalCause, message: Schema.String}
) {}

export type Series = typeof Series.Type
export const Series = Schema.Literals(['manga', 'webcomic'])

export class ChapterIdentity extends Schema.Class<ChapterIdentity, {readonly brand: unique symbol}>(
	'opm/ChapterIdentity'
)({number: ChapterNumber, series: Series}) {
	static format(this: void, chapter: Schema.Struct.Type<typeof ChapterIdentity.fields>) {
		return `${chapter.series}:${chapter.number}` as const
	}
}

// Only the serialized catalogue, menu commands and host identifiers need a string.
export type ChapterKey = typeof ChapterKey.Type
export const ChapterKey = pipe(
	Schema.TemplateLiteralParser([Series, ':', ChapterNumberFromString]),
	Schema.decodeTo(
		Schema.toType(ChapterIdentity),
		SchemaTransformation.transform({
			decode: parts => ChapterIdentity.make({number: parts[2], series: parts[0]}),
			encode: chapter => Tuple.make(chapter.series, ':', chapter.number)
		})
	)
)

export const byChapterNumber = Order.mapInput(
	Order.Number,
	(chapter: Pick<ChapterIdentity, 'number'>) => chapter.number
)

export function keyOf(chapter: Schema.Struct.Type<typeof ChapterIdentity.fields>) {
	return Schema.is(ChapterIdentity)(chapter) ? chapter : ChapterIdentity.make(chapter)
}

export const SERIES_NAMES = {manga: 'Manga', webcomic: 'Webcomic'}

// A chapter's one name on every surface: the list, the reader, and the push.
export function chapterTitle(number: number) {
	return `Chapter ${number}`
}

export class ReadingError extends Schema.TaggedError<ReadingError, {readonly brand: unique symbol}>()('ReadingError', {
	cause: LocalCause,
	message: Schema.String
}) {}

// Where reading a chapter stands, and when it was read, which names that very place.
export class ReadingPosition extends Model.Class<ReadingPosition>('ReadingPosition')({
	done: Schema.BooleanFromBit,
	number: StoredNumber,
	page: Schema.Natural,
	readAt: Schema.DateTimeUtcFromMillis,
	series: Series
}) {
	static readonly table = 'reading'
}

export type Reading = typeof Reading.Type
export const Reading = Schema.Literals(['unread', 'reading', 'read'])

// Where a reader stands in a chapter they opened; an unread chapter has no position.
export class Position extends Schema.Class<Position, {readonly brand: unique symbol}>('opm/Position')({
	done: Schema.Boolean,
	page: Schema.Natural
}) {
	// One meaning everywhere: a chapter is opened from its first page on, and read once finished.
	static reading(position: Option.Option<Position>) {
		return Option.match(position, {
			onNone: Function.constant<Reading>('unread'),
			onSome: found => (found.done ? 'read' : 'reading')
		})
	}
}

export class ChapterEntry extends Schema.Class<ChapterEntry, {readonly brand: unique symbol}>('opm/ChapterEntry')({
	...ChapterIdentity.fields,
	cover: Schema.OptionFromOptionalKey(Schema.String),
	pageCount: Schema.Natural,
	postedAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	title: Schema.String
}) {}

export class ReadingChapter extends Schema.Class<ReadingChapter, {readonly brand: unique symbol}>('opm/ReadingChapter')(
	{...ChapterIdentity.fields, pages: Schema.NonEmptyArray(Schema.NonEmptyString)}
) {}

export type ChapterList = readonly ReadingChapter[]

// What changed in the catalogue, and the revision that names the list it leads to.
export class CatalogueEvent extends Schema.Class<CatalogueEvent, {readonly brand: unique symbol}>('opm/CatalogueEvent')(
	{
		removed: Schema.Array(ChapterKey),
		reset: Schema.Boolean,
		revision: Schema.String,
		upserted: Schema.Array(ChapterEntry)
	}
) {}

// A chapter's committed position among the points, none while it is unread.
export function readingAt(positions: HashMap.HashMap<ChapterKey, ProgressPoint>, key: ChapterKey) {
	return pipe(positions, HashMap.get(key), Option.map(Struct.get('reading')))
}

// A chapter's point: where reading stands, and when that was read.
export class ProgressPoint extends Schema.Class<ProgressPoint, {readonly brand: unique symbol}>('opm/ProgressPoint')({
	key: ChapterKey,
	readAt: Schema.DateTimeUtcFromMillis,
	reading: Position
}) {}

// The chapter to pick up among those part read: the one read last.
export function lastRead<Chapter>(readAt: (chapter: Chapter) => Option.Option<DateTime.Utc>) {
	const byReadAt = Order.mapInput(Option.makeOrder(DateTime.Order), readAt)
	return (partRead: readonly Chapter[]) =>
		pipe(partRead, Option.liftPredicate(Array.isReadonlyArrayNonEmpty), Option.map(Array.max(byReadAt)))
}

// A chapter nobody read was read at this time.
export const NEVER = DateTime.makeUnsafe(0)

// A place read, and the times of the places it was read over: the server takes it only where it stands at one of them.
export class ReadingSave extends Schema.Class<ReadingSave, {readonly brand: unique symbol}>('opm/ReadingSave')({
	...ProgressPoint.fields,
	over: Schema.Array(Schema.DateTimeUtcFromMillis)
}) {}

// A chapter is new while unread and after the last one finished in its series; before any is finished, none is.
export function isNewRelease(reading: Reading, number: ChapterNumber, finished: Option.Option<ChapterNumber>) {
	return reading === 'unread' && Option.exists(finished, last => number > last)
}

// The last chapter finished in a series listed newest first, none before any is.
export function lastFinished<Chapter extends Pick<ChapterIdentity, 'number'>>(
	newestFirst: readonly Chapter[],
	readingOf: (chapter: Chapter, index: number) => Reading
) {
	return pipe(
		newestFirst,
		Array.findFirst((chapter, index) => readingOf(chapter, index) === 'read'),
		Option.map(Struct.get('number'))
	)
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

export class ChapterRepair extends Schema.Class<ChapterRepair, {readonly brand: unique symbol}>('opm/ChapterRepair')({
	chapter: ChapterIdentity,
	src: Schema.String
}) {}

export const ChaptersRpcs = RpcGroup.make(
	// Each live list opens from what its reader already holds, so an unchanged list is not sent again.
	Rpc.make('chapters.events', {
		error: ChaptersError,
		payload: {held: Schema.OptionFromOptionalKey(Schema.String)},
		stream: true,
		success: CatalogueEvent
	}),
	Rpc.make('chapters.manifest', {error: ChaptersError, payload: ChapterIdentity, stream: true, success: Manifest}),
	Rpc.make('chapters.progress', {error: ChaptersError, stream: true, success: Schema.Array(ProgressPoint)}),
	Rpc.make('chapters.repair', {error: ChaptersError, payload: ChapterRepair}),
	Rpc.make('chapters.write', {error: ReadingError, payload: ReadingSave, success: Schema.Boolean})
)

// One row of `chapters`: catalogue and provenance. Reading progress lives in its own table.
export class Chapter extends Model.Class<Chapter>('Chapter')({
	// When it was found as a new release, which every phone registered by then is told of; none for one that arrived as history.
	announcedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	...ChapterIdentity.fields,
	number: StoredNumber,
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

// What discovery compares a source against: which chapters are saved and where each was read.
export class ChapterState extends Schema.Class<ChapterState, {readonly brand: unique symbol}>('opm/ChapterState')(
	Chapter.select.mapFields(Struct.pick(['number', 'series', 'source']))
) {}

// A cubari series answer: imgur pages are objects, every other source's pages are links.
export class CubariSeries extends Schema.Class<CubariSeries, {readonly brand: unique symbol}>('opm/CubariSeries')({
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
}) {}

export class Post extends Schema.Class<Post, {readonly brand: unique symbol}>('opm/Post')({
	links: Schema.NonEmptyArray(Schema.String),
	number: ChapterNumber,
	postedAt: DateTimeUtcFromFiniteMillis,
	series: Series
}) {}

// A reader link that answered 404 or 410 for its chapter, and when; skipped for a while as long as the discovery posts still reference it.
export class DeadLink extends Schema.Class<DeadLink, {readonly brand: unique symbol}>('opm/DeadLink')({
	at: Schema.DateTimeUtc,
	key: ChapterKey,
	link: Schema.String
}) {}
