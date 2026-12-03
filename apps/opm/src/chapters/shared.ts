import type {Effect} from 'effect'
import {Context, Array, Boolean, Equal, Function, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {
	ChapterEntry,
	ChapterIdentity,
	ChapterKey,
	ChapterNumber,
	Manifest,
	ProgressPoint,
	ProgressVersion,
	ReadingTurn,
	keyOf
} from './contract.ts'
import type {ChapterList, ProgressEvent, ReadingChapter} from './contract.ts'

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
			return {index, next: {finished, inView: Option.some(chapter.number), strip: state.strip}, saves}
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

export type Progress = typeof Progress.Type
export const Progress = Schema.Struct({...ProgressVersion.fields, positions: Schema.HashMap(ChapterKey, ProgressPoint)})

export type SeriesResumes = typeof SeriesResumes.Type
export const SeriesResumes = Schema.Struct({
	manga: Schema.optionalKey(ChapterNumber),
	webcomic: Schema.optionalKey(ChapterNumber)
})

export type SavedChapters = typeof SavedChapters.Type
export const SavedChapters = Schema.Struct({
	catalogue: Schema.optionalKey(Schema.Array(ChapterEntry)),
	manifests: Schema.Array(Manifest),
	progress: Schema.optionalKey(Schema.toCodecJson(Progress)),
	resume: Schema.optionalKey(ChapterIdentity),
	seriesResumes: Schema.optionalKey(SeriesResumes)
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

export function pendingPlaces(places: Places, progress?: Progress) {
	return HashMap.filter(places, place => {
		if (place.stale === true || progress === undefined) return true
		if (progress.epoch !== place.base.epoch) return false
		return !pipe(
			progress.positions,
			HashMap.get(keyOf(place.position)),
			Option.exists(point => point.version > place.base.version || Equal.equals(point.position, place.position))
		)
	})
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

export type PageAddress = {readonly chapter: ChapterKey; readonly page: number; readonly src: string}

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
