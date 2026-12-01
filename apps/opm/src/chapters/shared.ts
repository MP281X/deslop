import {Command, Component, Mount} from '@effect/ui'

import type {DateTime} from 'effect'
import {
	Array,
	Boolean,
	Context,
	Effect,
	Equal,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Random,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import type {ToolbarMenuItem} from '@deslop/components/model'
import {dayOf, isSameDay} from '@deslop/runtime/shared/format'

import {
	ChapterEntry,
	ChapterIdentity,
	ChapterKey,
	Manifest,
	ProgressPoint,
	ProgressVersion,
	ReadingTurn,
	keyOf
} from './contract.ts'
import type {ChapterList, ChapterNumber, Position, ProgressEvent, ReadingChapter, Series} from './contract.ts'

type PageAction = typeof PageAction.Type
export const PageAction = Schema.Literals(['copy', 'share'])

type PageAddress = typeof PageAddress.Type
const PageAddress = Schema.Struct({chapter: ChapterKey, page: Schema.Natural, src: Schema.String})

export class PageDevice extends Context.Service<
	PageDevice,
	{
		readonly stage: (id: number) => {
			readonly open: (page: PageAddress) => Effect.Effect<string, PageDeviceError>
			readonly remove: () => void
		}
		readonly decoded: (uri: string, success: boolean) => Effect.Effect<void, PageDeviceError>
		readonly manifest: (manifest: Manifest) => Effect.Effect<void, PageDeviceError>
		readonly read: (uri: string) => PromiseLike<string>
		readonly copy: (base64: string) => PromiseLike<void>
		readonly share: (uri: string) => PromiseLike<unknown>
		readonly reopenDefault: Effect.Effect<boolean>
	}
>()('@deslop/opm/chapters/shared/PageDevice') {}

export class PageDeviceError extends Schema.TaggedError<PageDeviceError>()('PageDeviceError', {
	cause: Schema.Defect(),
	network: Schema.Boolean
}) {}

function pageError(cause: unknown) {
	if (Schema.is(PageDeviceError)(cause)) return cause
	return PageDeviceError.make({cause, network: false})
}

// Keep the bytes rendered by this page until its view leaves the strip.
const downloadPageFile = Effect.fnUntraced(function* (device: PageDevice['Service'], page: PageAddress) {
	const id = yield* Random.nextInt
	const directory = yield* Effect.acquireRelease(Effect.try({catch: pageError, try: () => device.stage(id)}), staged =>
		Effect.ignore(Effect.try({catch: pageError, try: staged.remove}), {log: 'Warn'})
	)
	return yield* Effect.timeoutOrElse(directory.open(page), {
		duration: '20 seconds',
		orElse: () => Effect.fail(PageDeviceError.make({cause: 'The page timed out.', network: true}))
	})
})

const usePageFile = Effect.fnUntraced(function* (device: PageDevice['Service'], action: PageAction, uri: string) {
	if (action === 'copy') {
		const image = yield* Effect.tryPromise({catch: pageError, try: () => device.read(uri)})
		yield* Effect.tryPromise({catch: pageError, try: () => device.copy(image)})
	} else {
		yield* Effect.tryPromise({catch: pageError, try: () => device.share(uri)})
	}
})

export const PageLocation = {index: Schema.Natural, renderer: Schema.Natural, src: Schema.String}

export const DownloadPage = Mount.makeStream(
	'Opm/DownloadPage',
	{args: {...PageAddress.fields, ...PageLocation}},
	(_node, page) =>
		Stream.unwrap(
			Effect.flatMap(
				Effect.serviceOption(PageDevice),
				Option.match({
					onNone: () => Effect.succeed(Stream.empty),
					onSome: Effect.fnUntraced(function* (device) {
						const found = yield* Effect.match(downloadPageFile(device, page), {
							onFailure: error => ({...page, network: error.network, uri: undefined}),
							onSuccess: uri => ({...page, network: false, uri})
						})
						return Stream.concat(Stream.make(found), Stream.never)
					})
				})
			)
		)
)

export const UsePage = Command.make('Opm/UsePage', {args: {action: PageAction, uri: Schema.String}}, request =>
	pipe(
		Effect.serviceOption(PageDevice),
		Effect.flatMap(device =>
			Option.match(device, {
				onNone: () => Effect.void,
				onSome: found => Effect.ignore(usePageFile(found, request.action, request.uri), {log: 'Warn'})
			})
		),
		Effect.as(Component.noop)
	)
)

export const DecodedPage = Command.make(
	'Opm/DecodedPage',
	{args: {success: Schema.Boolean, uri: Schema.String}},
	request =>
		pipe(
			Effect.serviceOption(PageDevice),
			Effect.flatMap(
				Option.match({onNone: () => Effect.void, onSome: device => device.decoded(request.uri, request.success)})
			),
			Effect.ignore({log: 'Warn'}),
			Effect.as(Component.noop)
		)
)

type NativeArt = typeof NativeArt.Type
export const NativeArt = Schema.Struct({
	native: Schema.Boolean,
	nativeFiles: Schema.HashMap(
		Schema.Natural,
		Schema.Struct({network: Schema.Boolean, src: Schema.String, uri: Schema.UndefinedOr(Schema.String)})
	),
	nativeLoaded: Schema.HashSet(Schema.Natural),
	renderer: Schema.Natural
})

export function newRenderer<Model extends NativeArt>(model: Model) {
	return {...model, nativeFiles: HashMap.empty(), nativeLoaded: HashSet.empty(), renderer: model.renderer + 1}
}

export function nativeFile(model: NativeArt, index: number, src: string) {
	return pipe(
		HashMap.get(model.nativeFiles, index),
		Option.filter(file => file.src === src),
		Option.getOrUndefined
	)
}

export function pageAspect(width: number, height: number) {
	if (height <= 0) return 0
	return width / height
}

// A response that starts but never finishes won't give the reader a load or error event.
export function pageImage(aspects: Stream.Stream<number>) {
	return pipe(
		aspects,
		Stream.runHead,
		Effect.timeoutOrElse({duration: '20 seconds', orElse: Function.constant(Effect.succeedNone)}),
		Effect.map(Option.getOrElse(Function.constant(0)))
	)
}

// The chapters the reader shows, the chapter in view and those it finished. Once opened, the strip only grows at its end, so revisions and filled gaps cannot move existing pages.
export function bookOf(size: {height: number; width: number}) {
	return size.width >= 700 && size.height > 0 && size.width > size.height
}

export type ReaderState = {
	finished: HashSet.HashSet<ChapterNumber>
	inView: Option.Option<ChapterNumber>
	strip: ChapterList
}

// The position and state after a turn, and the positions to save, in order. Passing into the next chapter finishes every page of the one before it.
export function turnPage(
	state: ReaderState,
	turn: {opened: ChapterNumber; pages: Array.NonEmptyReadonlyArray<number>}
) {
	const first = Array.headNonEmpty(turn.pages)
	const last = Array.lastNonEmpty(turn.pages)
	return pipe(
		Array.zip(
			state.strip,
			Array.scan(state.strip, 0, (total, chapter) => total + chapter.pages.length)
		),
		Array.findFirst(pair => first < pair[1] + pair[0].pages.length),
		Option.map(pair => {
			const chapter = pair[0]
			// The left page of a spread counts as read when it is the chapter's last page.
			const atEnd = last === pair[1] + chapter.pages.length - 1
			const index = Boolean.match(atEnd, {onFalse: () => first, onTrue: () => last})
			const page = index - pair[1]
			const previous = Option.getOrElse(state.inView, () => turn.opened)
			const before = Array.findFirst(state.strip, item => item.number === previous && item.number < chapter.number)
			const passed = Option.match(before, {
				onNone: () => state.finished,
				onSome: item => HashSet.add(state.finished, item.number)
			})
			// A finished chapter stays finished while it is read again; only "Unread" in the list starts it over.
			const finished = Boolean.match(atEnd || Option.exists(chapter.reading, reading => reading.done), {
				onFalse: () => passed,
				onTrue: () => HashSet.add(passed, chapter.number)
			})
			const saves: ReadingTurn[] = [
				...Option.toArray(
					Option.map(before, item => ({
						base: item.base,
						position: {done: true, number: item.number, page: item.pages.length - 1, series: item.series}
					}))
				),
				{
					base: chapter.base,
					position: {done: HashSet.has(finished, chapter.number), number: chapter.number, page, series: chapter.series}
				}
			]
			const next: ReaderState = {finished, inView: Option.some(chapter.number), strip: state.strip}
			return {index, next, saves}
		})
	)
}

// A cover or a wide page stands alone. Every other turn pairs the right page with the following left page.
export function turnsOf(chapters: ChapterList, spread: boolean, wide: HashSet.HashSet<string>) {
	const [, groups] = Array.mapAccum(chapters, 0, (offset, chapter) => {
		const [, turns] = Array.mapAccum(chapter.pages, false, (paired, right, page) => {
			const index = offset + page
			if (paired) return [false, Array.empty<number>()]
			const left = chapter.pages[page + 1]
			if (spread && page > 0 && left !== undefined && !HashSet.has(wide, right) && !HashSet.has(wide, left)) {
				return [true, [index, index + 1]]
			}
			return [false, [index]]
		})
		return [offset + chapter.pages.length, Array.filter(turns, Array.isArrayNonEmpty)]
	})
	return Array.flatten(groups)
}

export function savedPage(chapter?: ChapterList[number]) {
	if (chapter === undefined) return 0
	return pipe(
		chapter.reading,
		Option.map(position => position.page),
		Option.getOrElse(Function.constant(0)),
		Number.min(Number.max(0, chapter.pages.length - 1))
	)
}

function progressOf(pageCount: number, reading: Option.Option<Position>) {
	if (pageCount === 0) return undefined
	return pipe(
		reading,
		Option.filter(position => !position.done && position.page > 0),
		Option.map(position => {
			const page = Number.min(position.page + 1, pageCount)
			return {ratio: page / pageCount, text: `${page}/${pageCount}`}
		}),
		Option.getOrUndefined
	)
}

export type Progress = typeof Progress.Type
export const Progress = Schema.Struct({...ProgressVersion.fields, positions: Schema.HashMap(ChapterKey, ProgressPoint)})

export type SavedChapters = typeof SavedChapters.Type
export const SavedChapters = Schema.Struct({
	catalogue: Schema.optionalKey(Schema.Array(ChapterEntry)),
	manifests: Schema.Array(Manifest),
	progress: Schema.optionalKey(Schema.toCodecJson(Progress)),
	resume: Schema.optionalKey(ChapterIdentity)
})

type Place = typeof Place.Type
const Place = Schema.Struct({
	...ReadingTurn.fields,
	problem: Schema.optionalKey(Schema.String),
	readerVisit: Schema.Natural,
	sequence: Schema.Natural,
	stale: Schema.optionalKey(Schema.Boolean)
})

export type Places = typeof Places.Type
export const Places = Schema.HashMap(ChapterKey, Place)

export function progressWith(previous: Progress, event: ProgressEvent): Progress {
	return {
		epoch: event.epoch,
		positions: Array.reduce(
			event.upserted,
			Boolean.match(event.reset, {onFalse: () => previous.positions, onTrue: () => HashMap.empty()}),
			(positions, point) => HashMap.set(positions, keyOf(point.position), point)
		),
		version: event.version
	}
}

// Even when a write's answer is lost, a newer commit to its chapter supersedes the pending turn.
function settled(place: Place, progress?: Progress) {
	if (progress === undefined) return false
	if (progress.epoch !== place.base.epoch) return true
	return pipe(
		progress.positions,
		HashMap.get(keyOf(place.position)),
		Option.exists(point => point.version > place.base.version || Equal.equals(point.position, place.position))
	)
}

export function pendingPlaces(places: Places, progress?: Progress) {
	return HashMap.filter(places, place => place.stale === true || !settled(place, progress))
}

export function amendPlace(places: Places, key: ChapterKey, sequence: number, problem: string, stale = false) {
	return HashMap.modifyAt(places, key, current =>
		Option.flatMap(current, place => {
			if (place.sequence !== sequence) return current
			if (place.mark === true) return Option.none()
			return Option.some({...place, problem, stale})
		})
	)
}

// A committed reset updates the witness for the next turn, not the page already on screen.
export function readerAfterReset<Reader extends ReaderState>(reader: Reader, places: Places, progress?: Progress) {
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

// A fresh gesture sees the latest saved place. Its witness then stays fixed while art loads and the write waits.
export function basedTurn(turn: ReadingTurn, progress?: Progress): ReadingTurn {
	if (progress === undefined) return turn
	const point = Option.getOrUndefined(HashMap.get(progress.positions, keyOf(turn.position)))
	const version = point?.version ?? 0
	if (progress.epoch === turn.base.epoch && version <= turn.base.version) return turn
	return {
		base: {epoch: progress.epoch, version},
		position: {...turn.position, done: turn.position.done || point?.position.done === true}
	}
}

// A late manifest can carry older progress, but nothing can move art that is already open.
export function openedPlace(chapter: ReadingChapter, places: Places, progress?: Progress) {
	const key = keyOf(chapter)
	const epoch = chapter.base.epoch
	const canonical = Option.getOrUndefined(HashMap.get(progress?.positions ?? HashMap.empty(), key))
	const shown = Boolean.match(
		progress?.epoch === epoch && canonical !== undefined && canonical.version > chapter.base.version,
		{
			onFalse: Function.constant(chapter),
			onTrue: () => {
				if (canonical === undefined) return chapter
				return {...chapter, base: {epoch, version: canonical.version}, reading: Option.some(canonical.position)}
			}
		}
	)

	return pipe(
		HashMap.get(places, key),
		Option.filter(
			place =>
				place.mark !== true &&
				place.stale !== true &&
				place.base.epoch === epoch &&
				place.base.version >= shown.base.version
		),
		Option.match({
			onNone: Function.constant(shown),
			onSome: place => ({...shown, reading: Option.some(place.position)})
		})
	)
}

export type Library = typeof Library.Type
export const Library = Schema.Struct({
	adjacent: Schema.HashMap(ChapterKey, ChapterEntry),
	entries: Schema.HashMap(ChapterKey, ChapterEntry),
	manga: Schema.Array(ChapterEntry),
	webcomic: Schema.Array(ChapterEntry)
})

export function coverOf(model: {library: Library}, id: ChapterKey) {
	return pipe(
		model.library.entries,
		HashMap.get(id),
		Option.flatMap(row => row.cover)
	)
}

export const emptyLibrary = Library.make({adjacent: HashMap.empty(), entries: HashMap.empty(), manga: [], webcomic: []})

function neighbours(items: readonly ChapterEntry[]) {
	return pipe(items, Array.drop(1), Array.zip(items))
}

export function indexLibrary(entries: readonly ChapterEntry[]): Library {
	const manga = Array.filter(entries, chapter => chapter.series === 'manga')
	const webcomic = Array.filter(entries, chapter => chapter.series === 'webcomic')
	return {
		adjacent: HashMap.fromIterable(
			Array.map([...neighbours(manga), ...neighbours(webcomic)], pair => [keyOf(pair[0]), pair[1]] as const)
		),
		entries: HashMap.fromIterable(Array.map(entries, chapter => [keyOf(chapter), chapter] as const)),
		manga,
		webcomic
	}
}

function dateOf(postedAt: ChapterEntry['postedAt'], now: DateTime.Utc) {
	return Option.match(postedAt, {
		onNone: Function.constant(''),
		onSome: at => Boolean.match(isSameDay(at, now), {onFalse: () => dayOf(at, now), onTrue: Function.constant('Today')})
	})
}

function markAction(key: ChapterKey, done: boolean) {
	if (done) return {id: `read:${key}`, label: 'Read', symbol: 'checkmark'} satisfies ToolbarMenuItem
	return {id: `unread:${key}`, label: 'Unread', symbol: 'xmark'} satisfies ToolbarMenuItem
}

function rowOf(
	entry: ChapterEntry,
	now: DateTime.Utc,
	reading: Option.Option<Position>,
	active: boolean,
	mark: boolean
) {
	const done = Option.exists(reading, position => position.done)
	const pages = `${entry.pageCount} p`
	const progress = progressOf(entry.pageCount, reading)
	const date = dateOf(entry.postedAt, now)
	return {
		active,
		arc: entry.title,
		cover: Option.getOrUndefined(entry.cover),
		data: {
			id: keyOf(entry),
			line: pipe([entry.title, date], Array.filter(String.isNonEmpty), Array.join(' · ')),
			title: `Chapter ${entry.number}`,
			trailing: progress?.text ?? pages
		},
		mark: Boolean.match(mark, {onFalse: Function.constUndefined, onTrue: () => markAction(keyOf(entry), !done)}),
		muted: done,
		note: pipe([date, progress?.text ?? pages], Array.filter(String.isNonEmpty), Array.join(' · ')),
		progress
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

const foundChapters = new WeakMap<readonly ChapterRow[], {query: string; rows: readonly ChapterRow[]}>()

export function findChapters(chapters: readonly ChapterRow[], query: string) {
	if (String.isEmpty(query)) return chapters
	const previous = foundChapters.get(chapters)
	if (previous?.query === query) return previous.rows
	const rows = Array.filter(
		chapters,
		row =>
			String.includes(query)(String.toLowerCase(row.data.title)) || String.includes(query)(String.toLowerCase(row.arc))
	)
	foundChapters.set(chapters, {query, rows})
	return rows
}

export type Selection = {
	readonly current?: ChapterNumber
	readonly canMark?: boolean
	readonly places: Places
	readonly positions: Progress['positions']
}
function positionOf(chapter: ChapterEntry, state: Selection) {
	const key = keyOf(chapter)
	return Option.orElse(
		pipe(
			state.places,
			HashMap.get(key),
			Option.filter(place => place.stale !== true),
			Option.map(place => place.position)
		),
		() =>
			pipe(
				state.positions,
				HashMap.get(key),
				Option.map(point => point.position)
			)
	)
}

function canMark(chapter: ChapterEntry, state: Selection) {
	return (
		state.canMark === true &&
		chapter.pageCount > 0 &&
		!pipe(
			state.places,
			HashMap.get(keyOf(chapter)),
			Option.exists(place => place.mark === true)
		)
	)
}

export function markTurn(library: Library, places: Places, progress: Progress, id: string) {
	const prefix = Boolean.match(String.startsWith('unread:')(id), {
		onFalse: Function.constant('read:'),
		onTrue: Function.constant('unread:')
	})
	if (!String.startsWith(prefix)(id)) return undefined
	const key = ChapterKey.make(String.slice(prefix.length)(id))
	const chapter = Option.getOrUndefined(HashMap.get(library.entries, key))
	const state = {canMark: true, places, positions: progress.positions}
	if (chapter === undefined || !canMark(chapter, state)) return undefined
	const done = prefix === 'read:'
	const point = Option.getOrUndefined(HashMap.get(progress.positions, key))
	if (Option.exists(positionOf(chapter, state), position => position.done) === done) return undefined
	return {
		base: {epoch: progress.epoch, version: point?.version ?? 0},
		mark: true,
		position: {
			done,
			number: chapter.number,
			page: Boolean.match(done, {onFalse: Function.constant(0), onTrue: () => chapter.pageCount - 1}),
			series: chapter.series
		}
	} satisfies ReadingTurn
}

type Rows = Selection & {now: DateTime.Utc; rows: readonly ChapterRow[]}
const cachedRows = new WeakMap<readonly ChapterEntry[], Rows>()

// Image, gesture and layout messages don't derive the catalogue again. Progress only reshapes rows whose position changed.
export function libraryRows(library: Library, series: Series, now: DateTime.Utc, saved: Selection) {
	const entries = library[series]
	const previous = cachedRows.get(entries)
	if (
		previous?.now === now &&
		previous.current === saved.current &&
		previous.canMark === saved.canMark &&
		previous.places === saved.places &&
		previous.positions === saved.positions
	) {
		return previous.rows
	}
	const rows = Array.map(entries, (chapter, index) => {
		const progress = positionOf(chapter, saved)
		const active = chapter.number === saved.current
		const cached = previous?.rows[index]
		const mark = canMark(chapter, saved)
		if (
			cached !== undefined &&
			previous?.now === now &&
			cached.active === active &&
			(cached.mark !== undefined) === mark
		) {
			if (Option.getOrUndefined(positionOf(chapter, previous)) === Option.getOrUndefined(progress)) return cached
		}
		return rowOf(chapter, now, progress, active, mark)
	})
	cachedRows.set(entries, {...saved, now, rows})
	return rows
}
