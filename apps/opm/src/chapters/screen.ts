import {Array, Equal, Function, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {CatalogueRead, ManifestRead, ProgressRead} from '#reads'

import type {ProgressPoint} from './contract.ts'
import {ChapterIdentity, ChapterKey, ChapterNumber, Manifest, ReadingChapter, ReadingTurn, keyOf} from './contract.ts'
import {Places, openedPlace, savedPage} from './shared.ts'

import {OpmRoute, targetOf, Library, emptyLibrary, indexLibrary, markTurn} from '#library/screen.ts'
import {denied} from '#offline/screen.ts'

export const emptyPositions = HashMap.empty<ChapterKey, ProgressPoint>()

export type Direction = typeof Direction.Type
const Direction = Schema.Literals([-1, 1])

type ReadingState = typeof ReadingState.Type
const ReadingState = Schema.Struct({
	bars: Schema.Boolean,
	// The pager rests on the place of a next chapter whose pages have not arrived.
	edge: Schema.Boolean,
	expired: Schema.Boolean,
	finished: Schema.HashSet(ChapterNumber),
	// The pages of the last turn that was drawn whole, kept on screen where a turn's pages have not decoded yet.
	held: Schema.Array(Schema.Natural),
	inView: Schema.Option(ChapterNumber),
	page: Schema.OptionFromUndefinedOr(Schema.Natural),
	pending: Schema.Array(ReadingTurn),
	// How often the pager was told to come back to the turn shown: a reflow or a rest that was no turn.
	placed: Schema.Natural,
	strip: Schema.Array(ReadingChapter)
})

export const chaptersFields = {
	catalogue: CatalogueRead,
	coverWindow: Schema.OptionFromUndefinedOr(Schema.Struct({id: Schema.String, visible: Schema.Array(ChapterKey)})),
	covers: Schema.HashMap(ChapterKey, Schema.String),
	failed: Schema.HashSet(Schema.String),
	library: Library,
	loaded: Schema.HashSet(Schema.Natural),
	manifest: ManifestRead,
	nextManifest: ManifestRead,
	places: Places,
	progress: ProgressRead,
	reader: Schema.OptionFromUndefinedOr(ReadingState),
	readerVisit: Schema.Natural,
	shapes: Schema.HashMap(Schema.String, Schema.Finite),
	spread: Schema.Boolean,
	widePages: Schema.HashSet(Schema.String)
}

export const chaptersMessages = {
	Catalogue: {catalogue: CatalogueRead},
	CoverFailed: {id: ChapterKey, src: Schema.String},
	CoverSettled: {id: ChapterKey, src: Schema.String},
	CoversVisible: {id: Schema.String, visible: Schema.Array(ChapterKey)},
	Expired: {chapter: ChapterIdentity},
	Image: {aspect: Schema.Finite, index: Schema.Natural, src: Schema.String},
	Manifest: {key: ChapterKey, result: ManifestRead},
	Progress: {places: Places, progress: ProgressRead},
	RetryCatalogue: {},
	RetryChapter: {next: Schema.Boolean},
	RetryPage: {src: Schema.String},
	Tapped: {},
	Turned: {page: Schema.Natural}
}

export type ChaptersModel = typeof ChaptersModel.Type
const ChaptersModel = Schema.Struct({
	...chaptersFields,
	height: Schema.Finite,
	listHidden: Schema.Boolean,
	native: Schema.Boolean,
	route: OpmRoute,
	width: Schema.Finite
})

export function markedChapter<Model extends ChaptersModel>(model: Model, id: string) {
	if (!AsyncResult.isSuccess(model.progress)) return undefined
	const progress = Option.getOrUndefined(AsyncResult.value(model.progress))
	if (progress === undefined) return undefined
	const turn = markTurn(model.library, model.places, progress, id)
	if (turn === undefined) return undefined
	const key = keyOf(turn.position)
	return Option.match(model.reader, {
		onNone: () => ({model, turn}),
		onSome: reader => ({
			model: {
				...model,
				reader: Option.some({...reader, pending: Array.filter(reader.pending, save => keyOf(save.position) !== key)})
			},
			turn
		})
	})
}

const initialReader = ReadingState.make({
	bars: false,
	edge: false,
	expired: false,
	finished: HashSet.empty(),
	held: [],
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

// A late revision never replaces art already in the strip. Only its end can grow.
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
							strip: [
								...reader.strip,
								openedPlace(chapter, model.places, Option.getOrUndefined(AsyncResult.value(model.progress)))
							]
						})
					})
				})
			}
			return Option.match(selected(model.manifest, keyOf(target)), {
				onNone: () => model,
				onSome: chapter => {
					const shown = openedPlace(chapter, model.places, Option.getOrUndefined(AsyncResult.value(model.progress)))
					return {...model, reader: Option.some({...reader, page: Option.some(savedPage(shown)), strip: [shown]})}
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
		covers: HashMap.empty(),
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

export function refreshArt<Model extends ChaptersModel>(model: Model) {
	return pipe(
		model.reader,
		Option.flatMap(reader =>
			Option.map(Option.all({first: Array.head(reader.strip), page: reader.page}), found => ({...found, reader}))
		),
		Option.match({
			onNone: () => model,
			onSome: found => {
				const key = keyOf(found.first)
				const chapter = Option.getOrUndefined(selected(model.manifest, key))
				const reset = {
					...model,
					failed: HashSet.empty(),
					loaded: HashSet.empty(),
					shapes: HashMap.empty(),
					widePages: HashSet.empty()
				}
				if (chapter === undefined) return {...reset, reader: Option.some({...initialReader, bars: found.reader.bars})}
				// Preserve the page within its chapter, even when the chapter before it changed length.
				const page =
					found.page < found.first.pages.length
						? Number.min(found.page, chapter.pages.length - 1)
						: found.page + chapter.pages.length - found.first.pages.length
				return {
					...reset,
					reader: Option.some({
						...found.reader,
						held: [],
						page: Option.some(page),
						pending: Array.filter(found.reader.pending, turn => keyOf(turn.position) !== key),
						strip: [chapter, ...Array.drop(found.reader.strip, 1)]
					})
				}
			}
		})
	)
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
