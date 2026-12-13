import {Array, Equal, Function, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {CatalogueRead, ManifestRead, ProgressRead} from '#reads'

import type {ProgressPoint} from './contract.ts'
import {ChapterIdentity, ChapterKey, ChapterNumber, Manifest, ReadingChapter, ReadingIntent, keyOf} from './contract.ts'
import {PlannedSave, Places, openedPlace, savedPage} from './shared.ts'

import {OpmRoute, targetOf, Library, emptyLibrary, indexLibrary, markTurn} from '#library/screen.ts'
import type {MarkChoice} from '#library/screen.ts'
import {denied} from '#offline/screen.ts'

export const emptyPositions = HashMap.empty<ChapterKey, ProgressPoint>()

type ReadingState = typeof ReadingState.Type
const ReadingState = Schema.Struct({
	// The pager rests on the place of a next chapter whose pages have not arrived.
	edge: Schema.Boolean,
	expired: Schema.Boolean,
	inView: Schema.Option(ChapterNumber),
	page: Schema.OptionFromUndefinedOr(Schema.Natural),
	pending: Schema.Array(PlannedSave),
	// How often the pager was told to come back to the turn shown: a reflow or a rest that was no turn.
	placed: Schema.Natural,
	strip: Schema.Array(ReadingChapter)
})

export type ReaderSize = typeof ReaderSize.Type
export const ReaderSize = Schema.Struct({height: Schema.Finite, width: Schema.Finite})

export const chaptersFields = {
	catalogue: CatalogueRead,
	failed: Schema.HashSet(Schema.String),
	library: Library,
	loaded: Schema.HashSet(Schema.Natural),
	manifest: ManifestRead,
	nextManifest: ManifestRead,
	places: Places,
	progress: ProgressRead,
	reader: Schema.OptionFromUndefinedOr(ReadingState),
	// The reader's own size, measured on both hosts; landscape and wide enough, it pairs pages into spreads.
	readerSize: ReaderSize,
	readerVisit: Schema.Natural,
	shapes: Schema.HashMap(Schema.String, Schema.Finite),
	widePages: Schema.HashSet(Schema.String)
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

export type ChaptersModel = typeof ChaptersModel.Type
const ChaptersModel = Schema.Struct({...chaptersFields, native: Schema.Boolean, route: OpmRoute})

export function markedChapter<Model extends ChaptersModel>(model: Model, mark: MarkChoice) {
	if (!AsyncResult.isSuccess(model.progress)) return undefined
	const turn = markTurn(model.library, model.places, model.progress.value, mark)
	if (turn === undefined) return undefined
	const key = keyOf(turn.intent.chapter)
	return Option.match(model.reader, {
		onNone: () => ({model, turn}),
		onSome: reader => ({
			model: {
				...model,
				reader: Option.some({
					...reader,
					pending: Array.filter(reader.pending, save => keyOf(save.intent.chapter) !== key)
				})
			},
			turn
		})
	})
}

const initialReader = ReadingState.make({
	edge: false,
	expired: false,
	inView: Option.none(),
	page: Option.none(),
	pending: [],
	placed: 0,
	strip: []
})

export function nextTargetOf(model: ChaptersModel) {
	return Option.getOrUndefined(
		Option.flatMap(model.reader, reader => {
			const last = Array.last(reader.strip)
			const current = Option.orElse(reader.inView, () =>
				Option.map(Option.fromUndefinedOr(targetOf(model.route)), chapter => chapter.number)
			)
			if (!Option.exists(last, chapter => Option.contains(current, chapter.number))) return Option.none()
			return Option.flatMap(last, chapter => HashMap.get(model.library.adjacent, keyOf(chapter)))
		})
	)
}

function selected(read: ChaptersModel['manifest'], key: ChapterKey) {
	const manifest = Option.getOrUndefined(AsyncResult.value(read))
	if (manifest?.key === key && Manifest.isAnyOf(['Selected'])(manifest)) return Option.some(manifest.chapter)
	return Option.none()
}

// Opening another chapter only extends the strip. Repairs replace artwork separately.
export function opened<Model extends ChaptersModel>(model: Model) {
	const target = targetOf(model.route)
	if (target === undefined) return model
	return Option.match(model.reader, {
		onNone: () => model,
		onSome: reader => {
			if (Option.isSome(reader.page)) {
				const next = nextTargetOf(model)
				if (next === undefined) return model
				return Option.match(selected(model.nextManifest, keyOf(next)), {
					onNone: () => model,
					onSome: chapter => ({
						...model,
						reader: Option.some({
							...reader,
							strip: [...reader.strip, openedPlace(chapter, model.places, AsyncResult.value(model.progress))]
						})
					})
				})
			}
			return Option.match(selected(model.manifest, keyOf(target)), {
				onNone: () => model,
				onSome: chapter => {
					const shown = openedPlace(chapter, model.places, AsyncResult.value(model.progress))
					// Preloading a neighbour must never count as opening it.
					const pending: readonly PlannedSave[] =
						Option.isNone(shown.reading) &&
						AsyncResult.isSuccess(model.manifest) &&
						!HashMap.has(model.places, keyOf(shown))
							? [
									{
										base: shown.base,
										intent: ReadingIntent.cases.Turn.make({
											chapter: {number: shown.number, series: shown.series},
											page: 0
										}),
										pages: shown.pages.length
									}
								]
							: []
					return {
						...model,
						reader: Option.some({...reader, page: Option.some(savedPage(shown)), pending, strip: [shown]})
					}
				}
			})
		}
	})
}

export function isChapter(route: OpmRoute) {
	return targetOf(route) !== undefined
}

export function readerFor(route: OpmRoute) {
	return isChapter(route) ? Option.some(initialReader) : Option.none()
}

export function forgetChapters<Model extends ChaptersModel>(model: Model): Model {
	return {
		...model,
		failed: HashSet.empty(),
		loaded: HashSet.empty(),
		reader: Option.map(model.reader, Function.constant(initialReader)),
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	}
}

export function catalogued<Model extends ChaptersModel>(model: Model, catalogue: ChaptersModel['catalogue']): Model {
	if (denied(catalogue)) return forgetChapters({...model, catalogue, library: emptyLibrary})
	const entries = Option.getOrUndefined(AsyncResult.value(catalogue))
	if (entries === undefined || entries === Option.getOrUndefined(AsyncResult.value(model.catalogue))) {
		return {...model, catalogue}
	}
	return opened({...model, catalogue, library: indexLibrary(entries)})
}

export function revisedArt(before: ChaptersModel['manifest'], after: ChaptersModel['manifest']) {
	return Option.exists(
		AsyncResult.value(before),
		old =>
			Manifest.isAnyOf(['Selected'])(old) &&
			Option.exists(
				AsyncResult.value(after),
				next =>
					old.key === next.key &&
					(!Manifest.isAnyOf(['Selected'])(next) ||
						!Equal.equals(old.revision, next.revision) ||
						!Equal.equals(old.chapter.pages, next.chapter.pages))
			)
	)
}

export function refreshArt<Model extends ChaptersModel>(model: Model, result = model.manifest): Model {
	const revision = Option.getOrUndefined(AsyncResult.value(result))
	const reader = Option.getOrUndefined(model.reader)
	if (revision === undefined || reader === undefined) return model
	const page = Option.getOrUndefined(reader.page)
	if (page === undefined) return model
	const index = Option.getOrUndefined(Array.findFirstIndex(reader.strip, chapter => keyOf(chapter) === revision.key))
	if (index === undefined) return model
	const previous = reader.strip[index]
	if (previous === undefined) return model
	const reset = {
		...model,
		failed: HashSet.empty(),
		loaded: HashSet.empty(),
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	}
	if (!Manifest.isAnyOf(['Selected'])(revision)) {
		return index === 0 ? {...reset, reader: Option.some(initialReader)} : model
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
			: Number.min(page, start + chapter.pages.length - 1)
	return {
		...reset,
		reader: Option.some({
			...reader,
			page: Option.some(shifted),
			pending: Array.filter(reader.pending, save => keyOf(save.intent.chapter) !== revision.key),
			strip: Array.map(reader.strip, (original, at) => (at === index ? chapter : original))
		})
	}
}

export function manifested<Model extends ChaptersModel>(
	model: Model,
	key: ChapterKey,
	result: ChaptersModel['manifest']
): Model {
	const target = targetOf(model.route)
	const next = nextTargetOf(model)
	if (target !== undefined && key === keyOf(target)) {
		if (denied(result)) return forgetChapters({...model, manifest: result})
		return opened({...model, manifest: result})
	}
	if (next !== undefined && key === keyOf(next)) {
		if (denied(result)) return forgetChapters({...model, nextManifest: result})
		return opened({...model, nextManifest: result})
	}
	return model
}
