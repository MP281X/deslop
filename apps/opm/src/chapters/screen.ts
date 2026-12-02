import {Array, Boolean, Equal, Function, HashMap, HashSet, Number, Option, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {CatalogueRead, ManifestRead, ProgressRead} from '#reads'

import type {ProgressPoint} from './contract.ts'
import {
	ChapterIdentity,
	ChapterKey,
	ChapterNumber,
	Manifest,
	ReadingChapter,
	ReadingTurn,
	Series,
	keyOf
} from './contract.ts'
import {Places, openedPlace, savedPage} from './shared.ts'

import {OpmRoute, targetOf, Library, emptyLibrary, indexLibrary, markTurn} from '#library/screen.ts'
import {denied} from '#offline/screen.ts'

const Press = {pointerId: Schema.Int, x: Schema.Finite, y: Schema.Finite}

// A native or web pointer reports its button, position and identity.
type Pointer = typeof Pointer.Type
export const Pointer = Schema.Struct({...Press, button: Schema.optional(Schema.Finite)})

export const emptyPositions = HashMap.empty<ChapterKey, ProgressPoint>()

export type Direction = typeof Direction.Type
const Direction = Schema.Literals([-1, 1])

type ReadingState = typeof ReadingState.Type
const ReadingState = Schema.Struct({
	bars: Schema.Boolean,
	expired: Schema.Boolean,
	finished: Schema.HashSet(ChapterNumber),
	inView: Schema.Option(ChapterNumber),
	page: Schema.UndefinedOr(Schema.Natural),
	pending: Schema.Array(ReadingTurn),
	press: Schema.UndefinedOr(Schema.Struct(Press)),
	strip: Schema.Array(ReadingChapter)
})

export type CoverHalf = typeof CoverHalf.Type
const CoverHalf = Schema.Literals(['primary', 'secondary'])

export type CoverWindow = typeof CoverWindow.Type
const CoverWindow = Schema.Struct({
	halves: Schema.optionalKey(Schema.Struct({primary: Schema.Array(ChapterKey), secondary: Schema.Array(ChapterKey)})),
	id: Schema.String,
	visible: Schema.Array(ChapterKey)
})

export const chaptersFields = {
	catalogue: CatalogueRead,
	coverWindow: Schema.UndefinedOr(CoverWindow),
	covers: Schema.HashMap(ChapterKey, Schema.String),
	failed: Schema.HashSet(Schema.String),
	library: Library,
	loaded: Schema.HashSet(Schema.Natural),
	manifest: ManifestRead,
	nextManifest: ManifestRead,
	places: Places,
	progress: ProgressRead,
	reader: Schema.UndefinedOr(ReadingState),
	readerVisit: Schema.Natural,
	searchText: Schema.String,
	shapes: Schema.HashMap(Schema.String, Schema.Finite),
	spread: Schema.Boolean,
	widePages: Schema.HashSet(Schema.String)
}

export const chaptersMessages = {
	Catalogue: {catalogue: CatalogueRead},
	CoverSettled: {id: ChapterKey, src: Schema.String},
	CoversVisible: {half: Schema.optionalKey(CoverHalf), id: Schema.String, visible: Schema.Array(ChapterKey)},
	Expired: {chapter: ChapterIdentity},
	Gesture: {dx: Schema.Finite, dy: Schema.Finite},
	Image: {aspect: Schema.Finite, index: Schema.Natural, src: Schema.String},
	Manifest: {key: ChapterKey, result: ManifestRead},
	PointerCancel: {pointerId: Press.pointerId},
	PointerDown: Press,
	PointerUp: Press,
	Progress: {places: Places, progress: ProgressRead},
	RetryCatalogue: {},
	RetryPage: {src: Schema.String},
	SearchText: {series: Series, text: Schema.String}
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
	if (model.reader === undefined) return {model, turn}
	return {
		model: {
			...model,
			reader: {...model.reader, pending: Array.filter(model.reader.pending, save => keyOf(save.position) !== key)}
		},
		turn
	}
}

const initialReader = ReadingState.make({
	bars: false,
	expired: false,
	finished: HashSet.empty(),
	inView: Option.none(),
	page: undefined,
	pending: [],
	press: undefined,
	strip: []
})

export function nextTargetOf(model: ChaptersModel) {
	if (model.reader === undefined) return undefined
	const last = Array.last(model.reader.strip)
	const current = Option.orElse(model.reader.inView, () =>
		Option.map(Option.fromUndefinedOr(targetOf(model.route)), chapter => chapter.number)
	)
	if (!Option.exists(last, chapter => Option.contains(current, chapter.number))) return undefined
	return Option.getOrUndefined(Option.flatMap(last, chapter => HashMap.get(model.library.adjacent, keyOf(chapter))))
}

function selected(read: ChaptersModel['manifest'], key: ChapterKey) {
	const manifest = Option.getOrUndefined(AsyncResult.value(read))
	if (manifest?.key === key && Manifest.isAnyOf(['Selected'])(manifest)) return Option.some(manifest.chapter)
	return Option.none()
}

// A late revision never replaces art already in the strip. Only its end can grow.
export function opened<Model extends ChaptersModel>(model: Model) {
	const target = targetOf(model.route)
	if (target === undefined || model.reader === undefined) return model
	const reader: ReadingState = model.reader
	if (reader.page !== undefined) {
		const next = nextTargetOf(model)
		if (next === undefined) return model
		return Option.match(selected(model.nextManifest, keyOf(next)), {
			onNone: () => model,
			onSome: chapter => ({
				...model,
				reader: {
					...reader,
					strip: [
						...reader.strip,
						openedPlace(chapter, model.places, Option.getOrUndefined(AsyncResult.value(model.progress)))
					]
				}
			})
		})
	}
	return Option.match(selected(model.manifest, keyOf(target)), {
		onNone: () => model,
		onSome: chapter => {
			const shown = openedPlace(chapter, model.places, Option.getOrUndefined(AsyncResult.value(model.progress)))
			return {...model, reader: {...reader, page: savedPage(shown), strip: [shown]}}
		}
	})
}

export function isChapter(route: OpmRoute) {
	return targetOf(route) !== undefined
}

export function readerFor(route: OpmRoute) {
	return Boolean.match(isChapter(route), {onFalse: Function.constUndefined, onTrue: Function.constant(initialReader)})
}

export function forgetChapters<Model extends ChaptersModel>(model: Model): Model {
	return {
		...model,
		covers: HashMap.empty(),
		failed: HashSet.empty(),
		loaded: HashSet.empty(),
		reader: Boolean.match(model.reader === undefined, {
			onFalse: Function.constant(initialReader),
			onTrue: Function.constUndefined
		}),
		searchText: '',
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
	const reader = model.reader
	const first = reader?.strip[0]
	if (reader?.page === undefined || first === undefined) return model
	const key = keyOf(first)
	const chapter = Option.getOrUndefined(selected(model.manifest, key))
	const reset = {
		...model,
		failed: HashSet.empty(),
		loaded: HashSet.empty(),
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	}
	if (chapter === undefined) return {...reset, reader: {...initialReader, bars: reader.bars}}
	// Preserve the page within its chapter, even when the chapter before it changed length.
	const page = Boolean.match(reader.page < first.pages.length, {
		onFalse: () => (reader.page ?? 0) + chapter.pages.length - first.pages.length,
		onTrue: () => Number.min(reader.page ?? 0, chapter.pages.length - 1)
	})
	return {
		...reset,
		reader: {
			...reader,
			page,
			pending: Array.filter(reader.pending, turn => keyOf(turn.position) !== key),
			strip: [chapter, ...Array.drop(reader.strip, 1)]
		}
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
