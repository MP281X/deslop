import type {DateTime} from 'effect'
import {
	Array,
	Boolean,
	Cause,
	Context,
	Effect,
	Filter,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Random,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {isWide} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'

import {OpmRoute, seriesOf, targetOf} from '#reads'

import type {ProgressPoint} from './contract.ts'
import {
	ChapterEntry,
	ChapterIdentity,
	ChapterKey,
	ChapterNumber,
	ChaptersError,
	Manifest,
	ReadingChapter,
	ReadingTurn,
	SERIES_NAMES,
	Series,
	keyOf
} from './contract.ts'
import {
	Library,
	Places,
	Progress,
	basedTurn,
	emptyLibrary,
	findChapters,
	indexLibrary,
	libraryRows,
	markTurn,
	openedPlace,
	savedPage,
	turnPage,
	turnsOf
} from './shared.ts'

export type ReadError = typeof ReadError.Type
const ReadError = Schema.Union([
	AuthError,
	ChaptersError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
const CatalogueRead = AsyncResult.Schema({error: ReadError, success: Schema.Array(ChapterEntry)})
const ManifestRead = AsyncResult.Schema({error: ReadError, success: Manifest})
const ProgressRead = AsyncResult.Schema({error: ReadError, success: Progress})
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

type PageAction = typeof PageAction.Type
export const PageAction = Schema.Literals(['copy', 'share'])

type PageDirectory = {
	readonly download: (src: string, signal: AbortSignal) => PromiseLike<{uri: string}>
	readonly remove: () => void
}

export class PageDevice extends Context.Service<
	PageDevice,
	{
		readonly stage: (id: number) => PageDirectory
		readonly read: (uri: string) => PromiseLike<string>
		readonly copy: (base64: string) => PromiseLike<void>
		readonly share: (uri: string) => PromiseLike<unknown>
	}
>()('@deslop/opm/chapters/screen/PageDevice') {}

class PageDeviceError extends Schema.TaggedError<PageDeviceError>()('PageDeviceError', {cause: Schema.Defect()}) {}

function pageError(cause: unknown) {
	return PageDeviceError.make({cause})
}

// Keep the bytes rendered by this page until its view leaves the strip.
export const downloadPageFile = Effect.fnUntraced(function* (device: PageDevice['Service'], src: string) {
	const id = yield* Random.nextInt
	const directory = yield* Effect.acquireRelease(Effect.try({catch: pageError, try: () => device.stage(id)}), staged =>
		Effect.ignore(Effect.try({catch: pageError, try: staged.remove}), {log: 'Warn'})
	)
	return (yield* Effect.tryPromise({catch: pageError, try: signal => directory.download(src, signal)})).uri
})

export const usePageFile = Effect.fnUntraced(function* (
	device: PageDevice['Service'],
	action: PageAction,
	uri: string
) {
	if (action === 'copy') {
		const image = yield* Effect.tryPromise({catch: pageError, try: () => device.read(uri)})
		yield* Effect.tryPromise({catch: pageError, try: () => device.copy(image)})
	} else {
		yield* Effect.tryPromise({catch: pageError, try: () => device.share(uri)})
	}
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

export function bookOf(size: {height: number; width: number}) {
	return size.width >= 700 && size.height > 0 && size.width > size.height
}

export function chapterOf(model: ChaptersModel, id: string) {
	return HashMap.get(model.library.entries, ChapterKey.make(id))
}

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
	return pipe(
		AsyncResult.value(read),
		Option.filter(Manifest.isAnyOf(['Selected'])),
		Option.filter(manifest => manifest.key === key),
		Option.map(manifest => manifest.chapter)
	)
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

export function denied(read: AsyncResult.AsyncResult<unknown, ReadError>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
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
	{pages: readonly string[]; turns: ReturnType<typeof turnsOf>; spread: boolean; wide: ChaptersModel['widePages']}
>()

function turnsInStrip(strip: readonly ReadingChapter[], spread: boolean, wide: ChaptersModel['widePages']) {
	const cached = cachedStrips.get(strip)
	if (cached?.spread === spread && cached.wide === wide) return cached
	const found = {
		pages: cached?.pages ?? Array.flatMap(strip, chapter => chapter.pages),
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

// A committed reset updates the witness for the next turn, not the page already on screen.
function readerAfterReset(reader: ReadingState, places: Places, progress?: Progress) {
	if (progress === undefined) return reader
	const [result, strip] = Array.mapAccum(
		reader.strip,
		{changed: false, finished: reader.finished},
		(state, chapter) => {
			const key = keyOf(chapter)
			const point = Option.getOrUndefined(HashMap.get(progress.positions, key))
			if (
				point?.position.done !== false ||
				(!HashSet.has(reader.finished, chapter.number) && !Option.exists(chapter.reading, position => position.done)) ||
				(progress.epoch === chapter.base.epoch && point.version <= chapter.base.version) ||
				pipe(
					places,
					HashMap.get(key),
					Option.exists(place => place.stale !== true && place.position.done)
				)
			) {
				return [state, chapter]
			}
			return [
				{changed: true, finished: HashSet.remove(state.finished, chapter.number)},
				{...chapter, base: {epoch: progress.epoch, version: point.version}, reading: Option.some(point.position)}
			]
		}
	)
	if (!result.changed) return reader
	return {...reader, finished: result.finished, strip}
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
	if (model.reader === undefined || reading === undefined) return {model, updates: []}
	const loaded = HashSet.intersection(model.loaded, HashSet.fromIterable(stripesOf(reading)))
	const active = reading.turns[reading.turn] ?? []
	if (
		Array.isReadonlyArrayEmpty(active) ||
		!Array.every(active, index => HashSet.has(loaded, index)) ||
		Array.isReadonlyArrayEmpty(model.reader.pending)
	) {
		if (HashSet.size(loaded) === HashSet.size(model.loaded)) return {model, updates: []}
		return {model: {...model, loaded}, updates: []}
	}
	const finished = Array.reduce(model.reader.pending, model.reader.finished, (done, update) =>
		Boolean.match(update.position.done, {
			onFalse: Function.constant(done),
			onTrue: () => HashSet.add(done, update.position.number)
		})
	)
	return {model: {...model, loaded, reader: {...model.reader, finished, pending: []}}, updates: model.reader.pending}
}

export function mountedPage(model: ChaptersModel, index: number, src: string, visible = false) {
	const reading = chapterView(model)
	if (reading?.pages[index] !== src) return false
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

export function coverOf(model: ChaptersModel, id: ChapterKey) {
	return pipe(
		model.library.entries,
		HashMap.get(id),
		Option.flatMap(row => row.cover)
	)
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
			Option.map(Option.fromUndefinedOr(reading.pages[index]), src => ({
				aspect: pipe(model.shapes, HashMap.get(src), Option.getOrElse(Function.constant(0.71))),
				failed: HashSet.has(model.failed, src),
				index,
				side: sideOf(index),
				src,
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
