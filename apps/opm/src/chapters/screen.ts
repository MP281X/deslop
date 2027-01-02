import {
	Effect,
	Function,
	Predicate,
	Struct,
	Array,
	Equal,
	HashMap,
	HashSet,
	Number,
	Option,
	Record,
	Schema,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isLive} from '@deslop/runtime/client/live-stream'
import {placeFields} from '@deslop/runtime/client/workspace'

import {CatalogueRead, ManifestRead, ProgressRead} from '#reads.ts'

import {ChapterIdentity, ChapterKey, ChapterNumber, Manifest, ReadingChapter, keyOf} from './contract.ts'
import {PlannedTurn, savedPage} from './shared.ts'

import {Lost, askAgain} from '#downloads/screen.ts'
import {Library, OpmRoute, emptyLibrary, indexLibrary, libraryOf, targetOf} from '#library/screen.ts'

export class ReadingState extends Schema.Class<ReadingState, {readonly brand: unique symbol}>('opm/ReadingState')({
	// The strip ends with a chapter that arrived ahead and was not turned to yet.
	ahead: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// The pager rests on the place of a next chapter whose pages have not arrived.
	edge: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// The chapters the address was moved to as reading flowed into them, until the Router answers each: such a move never opens the reader again.
	following: Schema.Array(ChapterNumber).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
	inView: Schema.Option(ChapterNumber).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// The chapter the reader was opened on. The address moves on to the chapter in view while this one stays.
	opened: ChapterIdentity,
	page: Schema.OptionFromUndefinedOr(Schema.Natural).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	pending: Schema.Option(PlannedTurn).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// How often the pager was told to come back to the turn shown: a reflow or a rest that was no turn.
	placed: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	// Its first turn stood with every page it holds, so nothing before it can still move it.
	settled: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	strip: Schema.Array(ReadingChapter).pipe(Schema.withConstructorDefault(Effect.succeed([])))
}) {}

export class ReaderSize extends Schema.Class<ReaderSize, {readonly brand: unique symbol}>('opm/ReaderSize')({
	height: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	width: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
}) {}

// The screen's model. The shell owns the clock and the session.
export type Model = typeof Model.Type
export const Model = Schema.Struct({
	...placeFields(OpmRoute),
	catalogue: CatalogueRead,
	library: Library,
	loaded: Schema.HashSet(Schema.Natural),
	// The pictures that did not come, by their address.
	lost: Schema.Record(Schema.String, Lost),
	// What the server said of the chapters the reader holds and of the next one.
	manifests: Schema.HashMap(ChapterKey, ManifestRead),
	// Whether this device keeps each page as a file.
	native: Schema.Boolean,
	// Where the pages read so far were downloaded to, by their address, so a chapter opened again stands at once.
	nativeFiles: Schema.Record(Schema.String, Schema.String),
	progress: ProgressRead,
	// What the search looks for among both series' chapters, by number, name or series.
	query: Schema.String,
	reader: Schema.Option(ReadingState),
	// The reader's own size, measured on both hosts; landscape and wide enough, it pairs pages into spreads.
	readerSize: ReaderSize,
	renderer: Schema.Natural,
	shapes: Schema.HashMap(Schema.String, Schema.Finite),
	widePages: Schema.HashSet(Schema.String)
})

export function readerFor(route: OpmRoute) {
	return Option.map(Option.fromUndefinedOr(targetOf(route)), chapter => ReadingState.make({opened: chapter}))
}

export function initialModel(route: OpmRoute): Model {
	return {
		behind: [],
		catalogue: AsyncResult.initial(),
		library: emptyLibrary,
		loaded: HashSet.empty(),
		lost: {},
		manifests: HashMap.empty(),
		native: false,
		nativeFiles: {},
		progress: AsyncResult.initial(),
		query: Option.getOrElse(libraryOf(route).search.query, Function.constant('')),
		reader: readerFor(route),
		readerSize: ReaderSize.make({}),
		renderer: 0,
		route,
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	}
}

export function withReader(model: Model, reader: Schema.Struct.Type<typeof ReadingState.fields>): Model {
	return {...model, reader: Option.some(ReadingState.make(reader))}
}

// What the server said of a chapter so far.
export function manifestOf(model: Model, key: ChapterKey): ManifestRead {
	return pipe(
		model.manifests,
		HashMap.get(key),
		Option.getOrElse(() => AsyncResult.initial())
	)
}

export function isMissing(read: ManifestRead) {
	return Option.exists(AsyncResult.value(read), Manifest.isAnyOf(['Missing']))
}

// The chapter being read: the one in view, else the one opened.
export function readingOf(reader: ReadingState) {
	return ChapterIdentity.make({
		number: Option.getOrElse(reader.inView, () => reader.opened.number),
		series: reader.opened.series
	})
}

// The chapter after the last one of the strip, once that one is being read.
export function nextTargetOf(model: Model) {
	const reader = Option.getOrUndefined(model.reader)
	const last = Option.getOrUndefined(Array.last(reader?.strip ?? []))
	if (Predicate.isUndefined(reader) || last?.number !== readingOf(reader).number) return undefined
	return Option.getOrUndefined(Array.findLast(model.library[last.series], chapter => chapter.number > last.number))
}

function selected(model: Model, key: ChapterKey) {
	return pipe(
		AsyncResult.value(manifestOf(model, key)),
		Option.filter(Manifest.isAnyOf(['Selected'])),
		Option.map(Struct.get('chapter')),
		Option.getOrUndefined
	)
}

// Opening another chapter only extends the strip. Repairs replace artwork separately.
export function opened(model: Model): Model {
	const reader = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(reader)) return model
	if (Option.isSome(reader.page)) {
		const next = nextTargetOf(model)
		const chapter = Predicate.isUndefined(next) ? undefined : selected(model, keyOf(next))
		if (Predicate.isUndefined(chapter)) return model
		return withReader(model, Struct.assign(reader, {ahead: true, strip: [...reader.strip, chapter]}))
	}
	// Open as soon as both the chapter and the local ledger are available.
	const places = Option.getOrUndefined(AsyncResult.value(model.progress))
	const chapter = selected(model, reader.opened)
	if (Predicate.isUndefined(chapter) || Predicate.isUndefined(places)) return model
	// Opening saves nothing: a chapter counts as begun once a page of it is turned.
	return withReader(model, Struct.assign(reader, {page: Option.some(savedPage(chapter, places)), strip: [chapter]}))
}

export function isChapter(route: OpmRoute) {
	return Predicate.isNotUndefined(targetOf(route))
}

// The address names the chapter being read, so a reload opens it. Undefined while it already does, or a move to it is on its way.
export function chapterToFollow(model: Model) {
	const reader = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(reader)) return undefined
	const reading = readingOf(reader)

	return Option.getOrElse(Array.last(reader.following), () => targetOf(model.route)?.number) === reading.number
		? undefined
		: reading
}

// The reader once the Router answers a move it made itself, or none when the address was changed by anything else.
export function followed(model: Model, route: OpmRoute) {
	const target = targetOf(route)
	return Option.flatMap(model.reader, reader =>
		pipe(
			reader.following,
			Array.findFirstIndex(number => target?.series === reader.opened.series && target.number === number),
			Option.map(at =>
				ReadingState.make(Struct.assign(reader, {following: Array.drop(reader.following, Number.increment(at))}))
			)
		)
	)
}

// A pager built afresh, for other pages.
export function newRenderer(model: Model): Model {
	return {...model, loaded: HashSet.empty(), renderer: Number.increment(model.renderer)}
}

export function catalogued(model: Model, catalogue: Model['catalogue']): Model {
	// Out of reach every picture not kept fails, and none of them is broken: back in reach, each is asked for again.
	const next = !isLive(model.catalogue) && isLive(catalogue) ? askAgain(model, Function.constTrue) : model
	const entries = Option.getOrUndefined(AsyncResult.value(catalogue))
	if (Predicate.isUndefined(entries) || entries === Option.getOrUndefined(AsyncResult.value(model.catalogue))) {
		return {...next, catalogue}
	}
	return opened({...next, catalogue, library: indexLibrary(entries)})
}

// A chapter whose pages were repaired starts the strip again at the chapter being read, on the page it was on.
export function repaired(model: Model, result: ManifestRead): Model {
	const reader = Option.getOrUndefined(model.reader)
	const revision = Option.getOrUndefined(AsyncResult.value(result))
	if (Predicate.isUndefined(reader) || Predicate.isUndefined(revision)) return model
	if (!Manifest.isAnyOf(['Selected'])(revision)) return model
	const revised = Array.map(reader.strip, old => (Equal.equals(keyOf(old), revision.key) ? revision.chapter : old))
	if (Array.every(revised, (now, at) => Equal.equals(now.pages, reader.strip[at]?.pages))) return model
	const reading = readingOf(reader)
	const [read, strip] = Array.span(revised, item => !Equal.equals(keyOf(item), reading))
	const start = pipe(
		reader.strip,
		Array.take(read.length),
		Array.map(item => item.pages.length),
		Number.sumAll
	)
	const last = Number.decrement(strip[0]?.pages.length ?? 1)
	return withReader(
		{
			...newRenderer(model),
			lost: Record.filter(model.lost, lost => lost.state === 'gone'),
			shapes: HashMap.empty(),
			widePages: HashSet.empty()
		},
		Struct.assign(reader, {
			page: Option.map(reader.page, page => Number.min(page - start, last)),
			// The turn that waits for its art waits for the new one.
			pending: Option.map(reader.pending, turn => {
				if (!Equal.equals(turn.key, revision.key)) return turn
				const end = Number.decrement(revision.chapter.pages.length)
				const page = turn.finish ? end : Number.min(turn.page, end)
				return PlannedTurn.make(Struct.assign(turn, {page, pages: Number.increment(end)}))
			}),
			settled: false,
			strip
		})
	)
}

export function manifested(model: Model, key: ChapterKey, result: ManifestRead) {
	return opened({...model, manifests: HashMap.set(model.manifests, key, result)})
}
