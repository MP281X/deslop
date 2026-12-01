import {Array, Boolean, Effect, Function, HashMap, HashSet, Number, Option, Stream, pipe} from 'effect'

import {keyOf} from './contract.ts'
import type {ChapterKey, ChapterList, ChapterNumber, Position, ReadingPosition} from './contract.ts'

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
export type ReaderState = {
	finished: HashSet.HashSet<ChapterNumber>
	inView: Option.Option<ChapterNumber>
	strip: ChapterList
}

// The chapters a reader shows: initially the opened chapter and the next one.
export function stripOf(state: ReaderState, following: ChapterList) {
	return Array.match(state.strip, {onEmpty: () => Array.take(following, 2), onNonEmpty: shown => shown})
}

// Add one chapter ahead once the reader is in the last chapter of the strip.
export function extendStrip(shown: ChapterList, following: ChapterList, current: ChapterNumber) {
	if (!Option.exists(Array.last(shown), chapter => chapter.number === current)) return shown
	return pipe(
		following,
		Array.findFirst(chapter => chapter.number > current),
		Option.match({onNone: () => shown, onSome: chapter => [...shown, chapter]})
	)
}

// The position and state after a turn, and the positions to save, in order. Passing into the next chapter finishes every page of the one before it.
export function turnPage(
	state: ReaderState,
	turn: {following: ChapterList; opened: ChapterNumber; pages: Array.NonEmptyReadonlyArray<number>}
) {
	const shown = stripOf(state, turn.following)
	const first = Array.headNonEmpty(turn.pages)
	const last = Array.lastNonEmpty(turn.pages)
	return pipe(
		Array.zip(
			shown,
			Array.scan(shown, 0, (total, chapter) => total + chapter.pages.length)
		),
		Array.findFirst(pair => first < pair[1] + pair[0].pages.length),
		Option.map(pair => {
			const chapter = pair[0]
			// The left page of a spread counts as read when it is the chapter's last page.
			const atEnd = last === pair[1] + chapter.pages.length - 1
			const index = Boolean.match(atEnd, {onFalse: () => first, onTrue: () => last})
			const page = index - pair[1]
			const previous = Option.getOrElse(state.inView, () => turn.opened)
			const before = Array.findFirst(shown, item => item.number === previous && item.number < chapter.number)
			const passed = Option.match(before, {
				onNone: () => state.finished,
				onSome: item => HashSet.add(state.finished, item.number)
			})
			// A finished chapter stays finished while it is read again; only "Unread" in the list starts it over.
			const finished = Boolean.match(atEnd || Option.exists(chapter.reading, reading => reading.done), {
				onFalse: () => passed,
				onTrue: () => HashSet.add(passed, chapter.number)
			})
			const saves: (typeof ReadingPosition.json.Type)[] = [
				...Option.toArray(
					Option.map(before, item => ({
						done: true,
						number: item.number,
						page: item.pages.length - 1,
						series: item.series
					}))
				),
				{done: HashSet.has(finished, chapter.number), number: chapter.number, page, series: chapter.series}
			]
			const next: ReaderState = {
				finished,
				inView: Option.some(chapter.number),
				strip: extendStrip(shown, turn.following, chapter.number)
			}
			return {index, next, saves}
		})
	)
}

// Places the server has not taken yet, such as pages turned offline, stand in for its own until a later save of the same chapter lands.
export function withUnsaved(chapters: ChapterList, unsaved: HashMap.HashMap<ChapterKey, Position>) {
	if (HashMap.isEmpty(unsaved)) return chapters
	return Array.map(chapters, chapter =>
		pipe(
			unsaved,
			HashMap.get(keyOf(chapter)),
			Option.match({onNone: () => chapter, onSome: reading => ({...chapter, reading: Option.some(reading)})})
		)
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
	return Number.min(
		pipe(
			chapter.reading,
			Option.filter(position => !position.done),
			Option.match({onNone: Function.constant(0), onSome: position => position.page})
		),
		Number.max(0, chapter.pages.length - 1)
	)
}

export function progressOf(chapter: ChapterList[number]) {
	if (Array.isReadonlyArrayEmpty(chapter.pages)) return undefined
	if (!Option.exists(chapter.reading, position => !position.done && position.page > 0)) return undefined
	const page = savedPage(chapter) + 1
	return {ratio: page / chapter.pages.length, text: `${page}/${chapter.pages.length}`}
}
