import {
	DateTime,
	Effect,
	Array,
	Function,
	HashMap,
	Number,
	Option,
	Order,
	Result,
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

// A chapter's one name on every surface: the list, the reader, the push and the MCP view.
export function chapterTitle(number: number) {
	return `Chapter ${number}`
}

export class ReadingError extends Schema.TaggedError<ReadingError, {readonly brand: unique symbol}>()('ReadingError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export class ReadingPosition extends Model.Class<ReadingPosition>('ReadingPosition')({
	done: Schema.BooleanFromBit,
	number: StoredNumber,
	page: Schema.Natural,
	// When it was last read, none for a place kept from before that was noted.
	readAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	series: Series
}) {
	static readonly table = 'reading'
}

// What a reader asked for. The server derives the committed position from it: a turn keeps a finished chapter finished, a finish and a Read end on the last page, an Unread forgets the chapter, and a Resume is the whole place an iPhone kept while the server was out of reach.
export type ReadingIntent = typeof ReadingIntent.Type
export const ReadingIntent = Schema.TaggedUnion({
	Finish: {chapter: ChapterIdentity},
	Mark: {chapter: ChapterIdentity, read: Schema.Boolean},
	Resume: {
		chapter: ChapterIdentity,
		done: Schema.Boolean,
		page: Schema.Natural,
		// When it was read, by the iPhone's clock; none from an app that does not say.
		readAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
			Schema.withConstructorDefault(Effect.succeedNone)
		)
	},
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
		const last = Position.makeOption({done: true, page: Number.decrement(pages)})
		function turned(from: Option.Option<Position>, page: number) {
			return Option.match(Position.turn(from, page, pages), {
				onNone: () => Result.fail('missing-page' as const),
				onSome: position => Result.succeed(Option.some(position))
			})
		}
		if (Option.isNone(last)) return Result.fail('missing-page' as const)
		return ReadingIntent.match(intent, {
			Finish: () => Result.succeed<Option.Option<Position>>(last),
			Mark: mark => Result.succeed(mark.read ? last : Option.none<Position>()),
			Resume: kept => {
				const done = kept.done || Option.exists(before, position => position.done)
				return turned(Option.some(Position.make({done, page: kept.page})), kept.page)
			},
			Turn: turn => turned(before, turn.page)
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
		const done = page === Number.decrement(pages) || Option.exists(before, position => position.done)
		return Position.makeOption({done, page})
	}
}

export class ChapterEntry extends Schema.Class<ChapterEntry, {readonly brand: unique symbol}>('opm/ChapterEntry')({
	...ChapterIdentity.fields,
	cover: Schema.OptionFromOptionalKey(Schema.String),
	pageCount: Schema.Natural,
	postedAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	title: Schema.String
}) {}

export class ProgressVersion extends Schema.Class<ProgressVersion, {readonly brand: unique symbol}>(
	'opm/ProgressVersion'
)({epoch: Schema.String, version: Schema.Natural}) {}

export class ReadingChapter extends Schema.Class<ReadingChapter, {readonly brand: unique symbol}>('opm/ReadingChapter')(
	{
		...ChapterIdentity.fields,
		base: ProgressVersion,
		pages: Schema.NonEmptyArray(Schema.NonEmptyString),
		reading: Schema.OptionFromOptionalKey(Position)
	}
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
	return pipe(positions, HashMap.get(key), Option.flatMap(Struct.get('reading')))
}

// A chapter's committed point: where reading stands, none once it was never opened or marked Unread, and the version that set it.
export class ProgressPoint extends Schema.Class<ProgressPoint, {readonly brand: unique symbol}>('opm/ProgressPoint')({
	key: ChapterKey,
	// When it was last read, where that is known.
	readAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	reading: Schema.OptionFromOptionalKey(Position),
	version: Schema.Natural
}) {}

// None, where nobody noted the time, comes before every time.
export const byReadTime = Order.mapInput(Option.makeOrder(Order.Number), (readAt: ProgressPoint['readAt']) =>
	Option.map(readAt, DateTime.toEpochMillis)
)

// The chapter to pick up among those part read: the one read last. Those whose time nobody noted follow, in the order given.
export function lastRead<Chapter>(readAt: (chapter: Chapter) => ProgressPoint['readAt']) {
	const byReadAt = Order.mapInput(byReadTime, readAt)
	return (partRead: readonly Chapter[]) =>
		pipe(partRead, Option.liftPredicate(Array.isReadonlyArrayNonEmpty), Option.map(Array.max(byReadAt)))
}

export class ProgressEvent extends Schema.Class<ProgressEvent, {readonly brand: unique symbol}>('opm/ProgressEvent')({
	...ProgressVersion.fields,
	reset: Schema.Boolean,
	upserted: Schema.Array(ProgressPoint)
}) {}

// An intent and the committed version it was decided against.
export class ReadingSave extends Schema.Class<ReadingSave, {readonly brand: unique symbol}>('opm/ReadingSave')({
	base: ProgressVersion,
	intent: ReadingIntent
}) {}

export type ReadingWrite = typeof ReadingWrite.Type
// A Stale answer says where the server stands, so an iPhone can tell its own earlier save from another reader's.
export const ReadingWrite = Schema.TaggedUnion({
	Saved: {base: ProgressVersion},
	Stale: {base: ProgressVersion, reading: Schema.OptionFromOptionalKey(Position)}
})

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
	Rpc.make('chapters.progress', {
		error: ChaptersError,
		payload: {held: Schema.OptionFromOptionalKey(ProgressVersion)},
		stream: true,
		success: ProgressEvent
	}),
	Rpc.make('chapters.repair', {error: ChaptersError, payload: ChapterRepair}),
	Rpc.make('chapters.write', {error: ReadingError, payload: ReadingSave, success: ReadingWrite})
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

// A chapter as the model and the page see it: no page or cover links, only where reading stands.
export class ChapterRow extends Schema.Class<ChapterRow, {readonly brand: unique symbol}>('opm/ChapterRow')({
	number: ChapterNumber,
	page: Schema.Natural,
	pages: Schema.Natural,
	posted: Schema.OptionFromOptionalKey(Schema.String),
	reading: Reading,
	series: Series,
	title: Schema.String
}) {}

export class SeriesLatest extends Schema.Class<SeriesLatest, {readonly brand: unique symbol}>('opm/SeriesLatest')({
	latest: Schema.OptionFromOptionalKey(ChapterRow),
	name: Schema.String,
	newer: Schema.Natural,
	resume: Schema.OptionFromOptionalKey(ChapterRow),
	series: Series
}) {}
