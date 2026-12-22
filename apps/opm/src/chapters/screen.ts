import {DateTime, Effect, Predicate, Struct, Array, Equal, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {CatalogueRead, ManifestRead, ProgressRead} from '#reads'

import type {ProgressPoint} from './contract.ts'
import {ChapterIdentity, ChapterKey, ChapterNumber, Manifest, ReadingChapter, ReadingIntent, keyOf} from './contract.ts'
import {PlannedSave, Places, basedTurn, openedPlace, savedPage} from './shared.ts'

import {targetOf, Library, emptyLibrary, indexLibrary} from '#library/screen.ts'
import type {OpmRoute} from '#library/screen.ts'
import {denied} from '#offline/screen.ts'

export const emptyPositions = HashMap.empty<ChapterKey, ProgressPoint>()

export class ReadingState extends Schema.Class<ReadingState, {readonly brand: unique symbol}>('opm/ReadingState')({
	// The strip ends with a chapter that arrived ahead and was not turned to yet.
	ahead: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// The pager rests on the place of a next chapter whose pages have not arrived.
	edge: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	expired: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// The chapters the address was moved to as reading flowed into them, until the Router answers each: such a move never opens the reader again.
	following: Schema.Array(ChapterNumber).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
	inView: Schema.Option(ChapterNumber).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// The chapter the strip starts with. The address moves on to the chapter in view while this one stays.
	opened: ChapterIdentity,
	page: Schema.OptionFromUndefinedOr(Schema.Natural).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	pending: Schema.Array(PlannedSave).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
	// How often the pager was told to come back to the turn shown: a reflow or a rest that was no turn.
	placed: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	strip: Schema.Array(ReadingChapter).pipe(Schema.withConstructorDefault(Effect.succeed([])))
}) {}

export class ReaderSize extends Schema.Class<ReaderSize, {readonly brand: unique symbol}>('opm/ReaderSize')({
	height: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	width: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
}) {}

export const chaptersFields = {
	catalogue: CatalogueRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	failed: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty<string>()))),
	library: Library.pipe(Schema.withConstructorDefault(Effect.succeed(emptyLibrary))),
	loaded: Schema.HashSet(Schema.Natural).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty<number>()))),
	manifest: ManifestRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	nextManifest: ManifestRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	places: Places.pipe(Schema.withConstructorDefault(Effect.succeed(HashMap.empty()))),
	progress: ProgressRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	reader: Schema.OptionFromUndefinedOr(ReadingState),
	// The reader's own size, measured on both hosts; landscape and wide enough, it pairs pages into spreads.
	readerSize: ReaderSize.pipe(Schema.withConstructorDefault(Effect.succeed(ReaderSize.make({})))),
	readerVisit: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	shapes: Schema.HashMap(Schema.String, Schema.Finite).pipe(
		Schema.withConstructorDefault(Effect.succeed(HashMap.empty<string, number>()))
	),
	widePages: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty<string>())))
}

export const chaptersMessages = {
	Catalogue: {catalogue: CatalogueRead},
	CoverFailed: {id: ChapterKey, src: Schema.String},
	Expired: {chapter: ChapterIdentity},
	Image: {aspect: Schema.Finite, index: Schema.Natural, src: Schema.String},
	Manifest: {key: ChapterKey, result: ManifestRead},
	Progress: {places: Places, progress: ProgressRead},
	Turned: {from: Schema.String, page: Schema.Natural, placed: Schema.Natural, renderer: Schema.Natural}
}

export type ChaptersModel = Schema.Struct.Type<typeof chaptersFields> & {
	readonly native: boolean
	readonly route: OpmRoute
}

// The chapter the reader was opened on, which its strip and its manifest belong to.
export function openedOf(model: Pick<ChaptersModel, 'reader'>) {
	return Option.getOrUndefined(Option.map(model.reader, Struct.get('opened')))
}

// The chapter being read: the one in view, else the one opened.
export function readingOf(reader: ReadingState) {
	return ChapterIdentity.make({
		number: Option.getOrElse(reader.inView, () => reader.opened.number),
		series: reader.opened.series
	})
}

export function nextTargetOf(model: ChaptersModel) {
	return Option.getOrUndefined(
		Option.flatMap(model.reader, reader => {
			const last = Array.last(reader.strip)
			const current = readingOf(reader).number
			if (!Option.exists(last, chapter => chapter.number === current)) return Option.none()
			return Option.flatMap(last, chapter => HashMap.get(model.library.adjacent, keyOf(chapter)))
		})
	)
}

function selected(read: ChaptersModel['manifest'], key: ChapterKey) {
	const manifest = Option.getOrUndefined(AsyncResult.value(read))
	if (
		Predicate.isNotUndefined(manifest) &&
		Equal.equals(manifest.key, key) &&
		Manifest.isAnyOf(['Selected'])(manifest)
	) {
		return Option.some(manifest.chapter)
	}
	return Option.none()
}

// Opening another chapter only extends the strip. Repairs replace artwork separately.
export function opened<Model extends ChaptersModel>(model: Model) {
	return Option.match(model.reader, {
		onNone: () => model,
		onSome: reader => {
			if (Option.isSome(reader.page)) {
				const next = nextTargetOf(model)
				if (Predicate.isUndefined(next)) return model
				return Option.match(selected(model.nextManifest, keyOf(next)), {
					onNone: () => model,
					onSome: chapter => ({
						...model,
						reader: Option.some(
							ReadingState.make(
								Struct.assign(reader, {
									ahead: true,
									strip: [...reader.strip, openedPlace(chapter, model.places, AsyncResult.value(model.progress))]
								})
							)
						)
					})
				})
			}
			return Option.match(selected(model.manifest, reader.opened), {
				onNone: () => model,
				onSome: chapter => {
					const shown = openedPlace(chapter, model.places, AsyncResult.value(model.progress))
					// Preloading a neighbour must never count as opening it.
					const pending = pipe(
						Option.some(
							basedTurn(
								{base: shown.base, intent: ReadingIntent.cases.Turn.make({chapter: keyOf(shown), page: 0})},
								shown,
								AsyncResult.value(model.progress)
							)
						),
						Option.filter(
							first =>
								Option.isNone(shown.reading) &&
								Option.isNone(first.seen) &&
								// An iPhone keeps what it reads from its saved copy too.
								(model.native || AsyncResult.isSuccess(model.manifest)) &&
								!HashMap.has(model.places, keyOf(shown))
						),
						Option.toArray
					)
					return {
						...model,
						reader: Option.some(
							ReadingState.make(Struct.assign(reader, {page: Option.some(savedPage(shown)), pending, strip: [shown]}))
						)
					}
				}
			})
		}
	})
}

export function isChapter(route: OpmRoute) {
	return Predicate.isNotUndefined(targetOf(route))
}

export function readerFor(route: OpmRoute) {
	return Option.map(Option.fromUndefinedOr(targetOf(route)), chapter => ReadingState.make({opened: chapter}))
}

// The address names the chapter being read, so a reload opens it. Undefined while it already does, or a move to it is on its way.
export function chapterToFollow(model: ChaptersModel) {
	const reader = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(reader)) return undefined
	const reading = readingOf(reader)

	return Option.getOrElse(Array.last(reader.following), () => targetOf(model.route)?.number) === reading.number
		? undefined
		: reading
}

// The reader once the Router answers a move it made itself, or none when the address was changed by anything else.
export function followed(model: ChaptersModel, route: OpmRoute) {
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

// The chapter being read, opened again on its own, where the address already stands.
function restarted(reader: ReadingState) {
	return ReadingState.make({following: reader.following, opened: readingOf(reader)})
}

export function forgetChapters<Model extends ChaptersModel>(model: Model): Model {
	return {
		...model,
		failed: HashSet.empty(),
		loaded: HashSet.empty(),
		reader: Option.map(model.reader, restarted),
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	}
}

// The catalogue's freshness: live while it streams or before its first answer, the time of the copy shown while it is away, else offline.
export function liveness(read: ChaptersModel['catalogue']) {
	if (AsyncResult.isInitial(read) || (AsyncResult.isSuccess(read) && !isSavedRead(read))) {
		return {live: true, updated: Option.none<DateTime.Utc>()}
	}
	return {
		live: false,
		updated: AsyncResult.isFailure(read)
			? Option.map(read.previousSuccess, success => DateTime.makeUnsafe(success.timestamp))
			: Option.none<DateTime.Utc>()
	}
}

export function catalogued<Model extends ChaptersModel>(model: Model, catalogue: ChaptersModel['catalogue']): Model {
	if (denied(catalogue)) return forgetChapters({...model, catalogue, library: emptyLibrary})
	const entries = Option.getOrUndefined(AsyncResult.value(catalogue))
	// Out of reach every picture not kept fails, and none of them is broken: back in reach, each is asked for again.
	const failed = !liveness(model.catalogue).live && liveness(catalogue).live ? HashSet.empty<string>() : model.failed
	if (Predicate.isUndefined(entries) || entries === Option.getOrUndefined(AsyncResult.value(model.catalogue))) {
		return {...model, catalogue, failed}
	}
	return opened({...model, catalogue, failed, library: indexLibrary(entries)})
}

export function revisedArt(before: ChaptersModel['manifest'], after: ChaptersModel['manifest']) {
	return Option.exists(
		AsyncResult.value(before),
		old =>
			Manifest.isAnyOf(['Selected'])(old) &&
			Option.exists(
				AsyncResult.value(after),
				next =>
					Equal.equals(old.key, next.key) &&
					(!Manifest.isAnyOf(['Selected'])(next) ||
						!Equal.equals(old.revision, next.revision) ||
						!Equal.equals(old.chapter.pages, next.chapter.pages))
			)
	)
}

export function refreshArt<Model extends ChaptersModel>(model: Model, result = model.manifest): Model {
	const revision = Option.getOrUndefined(AsyncResult.value(result))
	const reader = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(revision) || Predicate.isUndefined(reader)) return model
	const page = Option.getOrUndefined(reader.page)
	if (Predicate.isUndefined(page)) return model
	const index = Option.getOrUndefined(
		Array.findFirstIndex(reader.strip, chapter => Equal.equals(keyOf(chapter), revision.key))
	)
	if (Predicate.isUndefined(index)) return model
	const previous = reader.strip[index]
	if (Predicate.isUndefined(previous)) return model
	const reset = {
		...model,
		failed: HashSet.empty(),
		loaded: HashSet.empty(),
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	}
	if (!Manifest.isAnyOf(['Selected'])(revision)) {
		// A chapter already read past keeps the pages it has; only the one being read starts over.
		return Equal.equals(revision.key, readingOf(reader)) && index === 0
			? {...reset, reader: Option.some(restarted(reader))}
			: model
	}
	const chapter: ReadingChapter = revision.chapter
	if (result !== model.manifest && Equal.equals(previous.pages, chapter.pages)) return model
	const start = pipe(
		reader.strip,
		Array.take(index),
		Array.map(item => item.pages.length),
		Number.sumAll
	)

	const shifted =
		page - start >= previous.pages.length
			? page + chapter.pages.length - previous.pages.length
			: Number.min(page, Number.decrement(start + chapter.pages.length))
	return {
		...reset,
		reader: Option.some(
			ReadingState.make(
				Struct.assign(reader, {
					page: Option.some(shifted),
					pending: Array.filter(reader.pending, save => !Equal.equals(save.intent.chapter, revision.key)),
					strip: Array.map(reader.strip, (original, at) => (at === index ? chapter : original))
				})
			)
		)
	}
}

export function manifested<Model extends ChaptersModel>(
	model: Model,
	key: ChapterKey,
	result: ChaptersModel['manifest']
): Model {
	const target = openedOf(model)
	const next = nextTargetOf(model)
	if (Predicate.isNotUndefined(target) && Equal.equals(key, target)) {
		if (denied(result)) return forgetChapters({...model, manifest: result})
		return opened({...model, manifest: result})
	}
	if (Predicate.isNotUndefined(next) && Equal.equals(key, keyOf(next))) {
		if (denied(result)) return forgetChapters({...model, nextManifest: result})
		return opened({...model, nextManifest: result})
	}
	// A chapter that arrived ahead is entered at its place, which can still change elsewhere while it waits. Its art is refreshed on its own.
	const selection = Option.getOrUndefined(selected(result, key))
	const reader = Option.getOrUndefined(Option.filter(model.reader, Struct.get('ahead')))
	const waiting = Option.getOrUndefined(
		Option.flatMap(Option.fromUndefinedOr(reader), found => Array.last(found.strip))
	)
	if (
		Predicate.isUndefined(selection) ||
		Predicate.isUndefined(reader) ||
		Predicate.isUndefined(waiting) ||
		!Equal.equals(keyOf(waiting), key) ||
		!Equal.equals(waiting.pages, selection.pages) ||
		(Equal.equals(waiting.base, selection.base) && Equal.equals(waiting.reading, selection.reading))
	) {
		return model
	}
	return {
		...model,
		reader: Option.some(
			ReadingState.make(Struct.assign(reader, {strip: [...Array.dropRight(reader.strip, 1), selection]}))
		)
	}
}
