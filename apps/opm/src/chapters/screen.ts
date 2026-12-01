import {
	Array,
	Boolean,
	DateTime,
	Effect,
	Equal,
	Filter,
	Function,
	HashMap,
	HashSet,
	Layer,
	Number,
	Option,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isWide} from '@deslop/components/model'
import type {CompletedFileError, CompletedFiles} from '@deslop/runtime/iphone/completed-files'

import {CatalogueRead, ManifestRead, OpmRoute, ProgressRead, denied, seriesOf, targetOf} from '#reads'

import type {ProgressPoint} from './contract.ts'
import {
	ChapterIdentity,
	ChapterKey,
	ChapterNumber,
	Manifest,
	ReadingChapter,
	ReadingTurn,
	SERIES_NAMES,
	Series,
	keyOf
} from './contract.ts'
import {
	Library,
	PageDevice,
	PageDeviceError,
	Places,
	basedTurn,
	bookOf,
	coverOf,
	emptyLibrary,
	findChapters,
	indexLibrary,
	libraryRows,
	markTurn,
	openedPlace,
	readerAfterReset,
	savedPage,
	turnPage,
	turnsOf
} from './shared.ts'

const MIME_EXTENSIONS = HashMap.fromIterable([
	['image/gif', 'gif'],
	['image/jpeg', 'jpg'],
	['image/png', 'png'],
	['image/webp', 'webp']
])

function pageName(src: string, index: number, type: string) {
	return pipe(
		String.split(new URL(src).pathname, '/'),
		Array.last,
		Option.filter(name =>
			Option.isSome(String.match(/^[a-z0-9._-]{1,120}\.(?:avif|gif|heic|jpe?g|png|webp)$/iu)(name))
		),
		Option.getOrElse(
			() => `Page ${index + 1}.${pipe(MIME_EXTENSIONS, HashMap.get(type), Option.getOrElse(Function.constant('img')))}`
		)
	)
}

type Marker = typeof Marker.Type
const Marker = Schema.fromJsonString(Schema.Tuple([Schema.Option(Schema.Finite), Schema.Array(Schema.String)]))

const asPageFileError = Effect.mapError((error: CompletedFileError) =>
	PageDeviceError.make({cause: error.cause, network: error.network})
)

export function layerPageFiles(
	files: CompletedFiles,
	actions: {
		copy: PageDevice['Service']['copy']
		reopenDefault: PageDevice['Service']['reopenDefault']
		share: PageDevice['Service']['share']
	}
) {
	const device: PageDevice['Service'] = {
		...actions,
		decoded: (uri, success) => asPageFileError(files.decoded(uri, success)),
		manifest: Effect.fnUntraced(function* (manifest) {
			if (!Manifest.isAnyOf(['Selected'])(manifest)) return yield* asPageFileError(files.revise(manifest.key))
			const stamp = yield* Effect.mapError(
				Schema.encodeEffect(Marker)([Option.map(manifest.revision, DateTime.toEpochMillis), manifest.chapter.pages]),
				cause => PageDeviceError.make({cause, network: false})
			)
			yield* asPageFileError(
				files.revise(manifest.key, {accepts: (slot, src) => manifest.chapter.pages[slot] === src, stamp})
			)
		}),
		read: files.read,
		stage: id => {
			const stage = files.stage(id)
			return {
				open: page =>
					asPageFileError(
						stage.open({
							group: page.chapter,
							name: type => pageName(page.src, page.page, type),
							slot: page.page,
							src: page.src
						})
					),
				remove: stage.remove
			}
		}
	}
	return Layer.effect(PageDevice, Effect.as(files.prepare, device))
}

const Press = {pointerId: Schema.Int, x: Schema.Finite, y: Schema.Finite}

// A native or web pointer reports its button, position and identity.
type Pointer = typeof Pointer.Type
export const Pointer = Schema.Struct({...Press, button: Schema.optional(Schema.Finite)})

const emptyPositions = HashMap.empty<ChapterKey, ProgressPoint>()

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

type CoverWindow = typeof CoverWindow.Type
const CoverWindow = Schema.Struct({id: Schema.String, visible: Schema.Array(ChapterKey)})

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
	widePages: Schema.HashSet(Schema.String)
}

export const chaptersMessages = {
	Catalogue: {catalogue: CatalogueRead},
	CoverSettled: {id: ChapterKey, src: Schema.String},
	CoversVisible: CoverWindow.fields,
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
function opened<Model extends ChaptersModel>(model: Model) {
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

const cachedStrips = new WeakMap<
	readonly ReadingChapter[],
	{
		pages: readonly {chapter: ChapterKey; page: number; src: string}[]
		turns: ReturnType<typeof turnsOf>
		spread: boolean
		wide: ChaptersModel['widePages']
	}
>()

function turnsInStrip(strip: readonly ReadingChapter[], spread: boolean, wide: ChaptersModel['widePages']) {
	const cached = cachedStrips.get(strip)
	if (cached?.spread === spread && cached.wide === wide) return cached
	const found = {
		pages:
			cached?.pages ??
			Array.flatMap(strip, chapter => Array.map(chapter.pages, (src, page) => ({chapter: keyOf(chapter), page, src}))),
		spread,
		turns: turnsOf(strip, spread, wide),
		wide
	}
	cachedStrips.set(strip, found)
	return found
}

function chapterView(model: ChaptersModel) {
	if (model.reader?.page === undefined) return undefined
	const page = model.reader.page
	const found = turnsInStrip(model.reader.strip, bookOf(model) && model.listHidden, model.widePages)
	const turn = pipe(
		found.turns,
		Array.findFirstIndex(pair => Array.contains(pair, page)),
		Option.getOrElse(Function.constant(-1))
	)
	return {pages: found.pages, turn, turns: found.turns}
}

function stripesOf(reading: NonNullable<ReturnType<typeof chapterView>>) {
	const start = Number.max(0, reading.turn - 1)
	return pipe(reading.turns, Array.drop(start), Array.take(reading.turn + 3 - start), Array.flatten)
}

export function moved<Model extends ChaptersModel>(model: Model, direction: Direction): Model {
	const target = targetOf(model.route)
	const reading = chapterView(model)
	if (target === undefined || model.reader === undefined || reading === undefined) return model
	const pages = reading.turns[reading.turn + direction]
	if (pages === undefined) return model
	const progress = Option.getOrUndefined(AsyncResult.value(model.progress))
	const reader = readerAfterReset(model.reader, model.places, progress)
	const turned = Option.getOrUndefined(turnPage(reader, {opened: target.number, pages}))
	if (turned === undefined) return model
	// Crossing away from broken art must not mark that chapter's closing page read.
	const before = reading.turns[reading.turn] ?? []
	const pending = pipe(
		turned.saves,
		Array.filter(
			(save, index) =>
				index === turned.saves.length - 1 ||
				(save.position.done && Array.every(before, page => HashSet.has(model.loaded, page)))
		),
		Array.filter(
			save =>
				!pipe(
					model.places,
					HashMap.get(keyOf(save.position)),
					Option.exists(place => place.mark === true)
				)
		),
		Array.map(save => basedTurn(save, progress))
	)
	return opened({...model, reader: {...reader, bars: false, inView: turned.next.inView, page: turned.index, pending}})
}

export function visibleSaves<Model extends ChaptersModel>(model: Model) {
	const reading = chapterView(model)
	if (model.reader === undefined || reading === undefined) return {model, ready: false, updates: []}
	const loaded = HashSet.intersection(model.loaded, HashSet.fromIterable(stripesOf(reading)))
	const active = reading.turns[reading.turn] ?? []
	const ready = !Array.isReadonlyArrayEmpty(active) && Array.every(active, index => HashSet.has(loaded, index))
	if (!ready || Array.isReadonlyArrayEmpty(model.reader.pending)) {
		if (HashSet.size(loaded) === HashSet.size(model.loaded)) return {model, ready, updates: []}
		return {model: {...model, loaded}, ready, updates: []}
	}
	const finished = Array.reduce(model.reader.pending, model.reader.finished, (done, update) =>
		Boolean.match(update.position.done, {
			onFalse: Function.constant(done),
			onTrue: () => HashSet.add(done, update.position.number)
		})
	)
	return {
		model: {...model, loaded, reader: {...model.reader, finished, pending: []}},
		ready,
		updates: model.reader.pending
	}
}

export function mountedPage(model: ChaptersModel, index: number, src: string, visible = false) {
	const reading = chapterView(model)
	if (reading?.pages[index]?.src !== src) return false
	if (visible) return Array.contains(reading.turns[reading.turn] ?? [], index)
	return Array.contains(stripesOf(reading), index)
}

export function imageOf<Model extends ChaptersModel>(
	model: Model,
	image: {aspect: number; index: number; src: string}
): Model {
	if (!mountedPage(model, image.index, image.src)) return model
	if (image.aspect <= 0) {
		return {...model, failed: HashSet.add(model.failed, image.src), loaded: HashSet.remove(model.loaded, image.index)}
	}
	return {
		...model,
		failed: HashSet.remove(model.failed, image.src),
		loaded: HashSet.add(model.loaded, image.index),
		shapes: HashMap.set(model.shapes, image.src, image.aspect),
		widePages: Boolean.match(image.aspect > 1, {
			onFalse: () => HashSet.remove(model.widePages, image.src),
			onTrue: () => HashSet.add(model.widePages, image.src)
		})
	}
}

function coverLoads(model: ChaptersModel, series: Series, open: boolean, wide: boolean) {
	const id: CoverWindow['id'] = Boolean.match(open, {
		onFalse: () => `${series}:library`,
		onTrue: () => `${series}:beside`
	})
	if (model.coverWindow?.id !== id || (open && (!wide || model.listHidden))) return HashSet.empty<ChapterKey>()
	const [settled, pending] = pipe(
		model.coverWindow.visible,
		Array.filter(key => Option.isSome(coverOf(model, key))),
		Array.partition(
			Filter.fromPredicate(
				key => Option.getOrUndefined(coverOf(model, key)) === Option.getOrUndefined(HashMap.get(model.covers, key))
			)
		)
	)
	return HashSet.fromIterable([...settled, ...Array.take(pending, 4)])
}

function listWidth(model: ChaptersModel) {
	if (bookOf(model)) return model.width / 2
	if (model.width >= 1000) return 380
	return 270
}

function artOf(model: ChaptersModel, reading?: ReturnType<typeof chapterView>) {
	if (reading === undefined) return []
	const active = reading.turns[reading.turn] ?? []
	const visible = HashSet.fromIterable(active)
	function sideOf(index: number) {
		if (active.length < 2) return 'single' as const
		if (index === active[1]) return 'left' as const
		return 'right' as const
	}
	return pipe(
		stripesOf(reading),
		Array.map(index =>
			Option.map(Option.fromUndefinedOr(reading.pages[index]), page => ({
				...page,
				aspect: pipe(model.shapes, HashMap.get(page.src), Option.getOrElse(Function.constant(0.71))),
				failed: HashSet.has(model.failed, page.src),
				index,
				side: sideOf(index),
				visible: HashSet.has(visible, index)
			}))
		),
		Array.getSomes
	)
}

function saveProblem(model: ChaptersModel, series: Series, current?: ChapterNumber) {
	if (current === undefined) return undefined
	return pipe(
		model.places,
		HashMap.get(keyOf({number: current, series})),
		Option.filter(place => place.stale !== true || place.readerVisit === model.readerVisit),
		Option.flatMap(place => Option.fromUndefinedOr(place.problem)),
		Option.getOrUndefined
	)
}

export function chaptersScreen(model: ChaptersModel, now: DateTime.Utc, viewer: boolean) {
	const target = targetOf(model.route)
	const series = seriesOf(model.route)
	const waiting = !viewer || Option.isNone(AsyncResult.value(model.catalogue))
	const reading = Boolean.match(viewer, {onFalse: Function.constUndefined, onTrue: () => chapterView(model)})
	const current = Option.getOrUndefined(model.reader?.inView ?? Option.none()) ?? target?.number
	const wide = isWide(model)
	const progress = AsyncResult.value(model.progress)
	const chapters = libraryRows(model.library, series, now, {
		...(wide && !model.listHidden && current !== undefined && {current}),
		canMark: viewer && AsyncResult.isSuccess(model.progress),
		places: model.places,
		positions: Option.getOrUndefined(progress)?.positions ?? emptyPositions
	})
	const query = String.toLowerCase(String.trim(model.searchText))
	const rows = findChapters(chapters, query)
	const turn = reading?.turn ?? -1
	return {
		bars: model.reader?.bars === true,
		chapters: {empty: Array.isReadonlyArrayEmpty(rows), query, rows},
		listHidden: model.listHidden,
		listWidth: listWidth(model),
		loadCovers: coverLoads(model, series, target !== undefined, wide),
		next: turn >= 0 && turn < (reading?.turns.length ?? 0) - 1,
		pages: artOf(model, reading),
		previous: turn > 0,
		reader: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(target), chapter => ({
				id: keyOf(chapter),
				ready: turn >= 0,
				title: `Chapter ${current ?? chapter.number}`,
				waiting: turn < 0 && (!viewer || (!AsyncResult.isFailure(model.manifest) && model.reader?.expired === false))
			}))
		),
		saveProblem: saveProblem(model, series, current),
		series,
		seriesChoices: Array.map(Series.literals, choice => ({
			checked: choice === series,
			series: choice,
			title: SERIES_NAMES[choice]
		})),
		stale: AsyncResult.isFailure(model.catalogue),
		waiting,
		wide,
		width: model.width
	}
}
