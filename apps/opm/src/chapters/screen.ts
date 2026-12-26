import {Effect, Predicate, Struct, Array, Equal, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isLive} from '@deslop/runtime/client/live-stream'
import {AccountRead} from '@deslop/runtime/client/shell'

import {CatalogueRead, ManifestRead, ProgressRead} from '#reads.ts'

import type {ChapterKey} from './contract.ts'
import {ChapterIdentity, ChapterNumber, Manifest, ReadingChapter, keyOf} from './contract.ts'
import {PlannedTurn, savedPage} from './shared.ts'

import {Library, OpmRoute, emptyLibrary, indexLibrary, targetOf} from '#library/screen.ts'
import {denied} from '#offline/screen.ts'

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
	pending: Schema.Array(PlannedTurn).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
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

// The screen's model. The shell owns the clock and the sign-in.
export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- UiStruct.evolve rebuilds changed models as plain objects without a prototype
export const Model = Schema.Struct({
	account: AccountRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	// How often each page's file failed to decode, so its next download waits longer.
	attempts: Schema.HashMap(Schema.Natural, Schema.Natural).pipe(
		Schema.withConstructorDefault(Effect.succeed(HashMap.empty()))
	),
	catalogue: CatalogueRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	// How often each cover failed, so it is asked for again later each time.
	coverRetries: Schema.HashMap(Schema.String, Schema.Finite).pipe(
		Schema.withConstructorDefault(Effect.succeed(HashMap.empty()))
	),
	failed: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty()))),
	generation: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	// The pictures whose host said it does not have them, which are not asked for again.
	gone: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty()))),
	hasListBehind: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	library: Library.pipe(Schema.withConstructorDefault(Effect.succeed(emptyLibrary))),
	loaded: Schema.HashSet(Schema.Natural).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty()))),
	manifest: ManifestRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	native: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	nativeFiles: Schema.HashMap(
		Schema.Natural,
		Schema.Struct({src: Schema.String, uri: Schema.OptionFromUndefinedOr(Schema.String)})
	).pipe(Schema.withConstructorDefault(Effect.succeed(HashMap.empty()))),
	nextManifest: ManifestRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	offline: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	progress: ProgressRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	// What the search looks for among both series' chapters, by number, name or series.
	query: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(''))),
	reader: Schema.OptionFromUndefinedOr(ReadingState),
	// The reader's own size, measured on both hosts; landscape and wide enough, it pairs pages into spreads.
	readerSize: ReaderSize.pipe(Schema.withConstructorDefault(Effect.succeed(ReaderSize.make({})))),
	renderer: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	reported: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty()))),
	route: OpmRoute,
	shapes: Schema.HashMap(Schema.String, Schema.Finite).pipe(
		Schema.withConstructorDefault(Effect.succeed(HashMap.empty()))
	),
	widePages: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty())))
})

export function withReader(model: Model, reader: Schema.Struct.Type<typeof ReadingState.fields>): Model {
	return {...model, reader: Option.some(ReadingState.make(reader))}
}

// The chapter the reader was opened on, which `model.manifest` belongs to.
export function openedOf(model: Pick<Model, 'reader'>) {
	return Option.getOrUndefined(Option.map(model.reader, Struct.get('opened')))
}

// Whether the server has no pages for the chapter opened, such as a number that does not exist. It keeps answering, so one that arrives opens by itself.
export function isUnknown(model: Model) {
	return (
		Option.exists(model.reader, reader => Option.isNone(reader.page)) &&
		Option.exists(AsyncResult.value(model.manifest), Manifest.isAnyOf(['Missing']))
	)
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

function selected(read: Model['manifest'], key: ChapterKey) {
	const manifest = Option.getOrUndefined(AsyncResult.value(read))
	if (Predicate.isUndefined(manifest) || !Manifest.isAnyOf(['Selected'])(manifest)) return undefined
	return Equal.equals(manifest.key, key) ? manifest.chapter : undefined
}

// Opening another chapter only extends the strip. Repairs replace artwork separately.
export function opened(model: Model): Model {
	const reader = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(reader)) return model
	if (Option.isSome(reader.page)) {
		const next = nextTargetOf(model)
		const chapter = Predicate.isUndefined(next) ? undefined : selected(model.nextManifest, keyOf(next))
		if (Predicate.isUndefined(chapter)) return model
		return withReader(model, Struct.assign(reader, {ahead: true, strip: [...reader.strip, chapter]}))
	}
	// The reader opens at the place the progress holds, so it waits for both. A saved copy's place can be outdated by another device, so it counts only once the server is late or out of reach.
	const places = Option.getOrUndefined(AsyncResult.value(model.progress))
	const chapter = selected(model.manifest, reader.opened)
	const early = !AsyncResult.isSuccess(model.progress) && model.progress.waiting
	if (Predicate.isUndefined(chapter) || Predicate.isUndefined(places) || early) return model
	// Opening saves nothing: a chapter counts as begun once a page of it is turned.
	return withReader(model, Struct.assign(reader, {page: Option.some(savedPage(chapter, places)), strip: [chapter]}))
}

export function isChapter(route: OpmRoute) {
	return Predicate.isNotUndefined(targetOf(route))
}

export function readerFor(route: OpmRoute) {
	return Option.map(Option.fromUndefinedOr(targetOf(route)), chapter => ReadingState.make({opened: chapter}))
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
	return {
		...model,
		attempts: HashMap.empty(),
		loaded: HashSet.empty(),
		nativeFiles: HashMap.empty(),
		renderer: Number.increment(model.renderer)
	}
}

// The chapter being read, opened again on its own, where the address already stands.
export function forgetChapters(model: Model): Model {
	return {
		...newRenderer(model),
		failed: HashSet.empty(),
		reader: Option.map(model.reader, reader =>
			ReadingState.make({following: reader.following, opened: readingOf(reader)})
		),
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	}
}

// Whether the catalogue streams, or its first answer is still on its way.
export function live(read: Model['catalogue']) {
	return AsyncResult.isInitial(read) || isLive(read)
}

export function catalogued(model: Model, catalogue: Model['catalogue']): Model {
	if (denied(catalogue)) return forgetChapters({...model, catalogue, library: emptyLibrary})
	const entries = Option.getOrUndefined(AsyncResult.value(catalogue))
	// Out of reach every picture not kept fails, and none of them is broken: back in reach, each is asked for again.
	const failed = !live(model.catalogue) && live(catalogue) ? HashSet.empty<string>() : model.failed
	if (Predicate.isUndefined(entries) || entries === Option.getOrUndefined(AsyncResult.value(model.catalogue))) {
		return {...model, catalogue, failed}
	}
	return opened({...model, catalogue, failed, library: indexLibrary(entries)})
}

// A chapter whose pages were repaired starts the strip again at the chapter being read, on the page it was on.
export function repaired(model: Model, result: Model['manifest']): Model {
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
		forgetChapters(model),
		Struct.assign(reader, {
			page: Option.map(reader.page, page => Number.min(page - start, last)),
			// The turn that waits for its art waits for the new one.
			pending: Array.map(reader.pending, turn => {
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

export function manifested(model: Model, key: ChapterKey, result: Model['manifest']): Model {
	const next = nextTargetOf(model)
	const follows = Predicate.isNotUndefined(next) && Equal.equals(key, keyOf(next))
	const opens = Equal.equals(key, openedOf(model))
	// Another chapter of the strip only waits for a repair.
	if (!opens && !follows && !denied(result)) return model
	const read = {
		...model,
		manifest: opens ? result : model.manifest,
		nextManifest: follows ? result : model.nextManifest
	}
	return denied(result) ? forgetChapters(read) : opened(read)
}
