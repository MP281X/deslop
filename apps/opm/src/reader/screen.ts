import type {DateTime} from 'effect'
import {Predicate, Struct, Array, Equal, Function, HashMap, HashSet, Number, Option, Record, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {readingOf as loadingOf} from '@deslop/components/format'

import type {ChapterKey} from '#chapters/contract.ts'
import {ChapterIdentity, chapterTitle, keyOf} from '#chapters/contract.ts'
import type {Model, ReadingState} from '#chapters/screen.ts'
import {isMissing, manifestOf, nextTargetOf, opened, readingOf, withReader} from '#chapters/screen.ts'
import {PlannedTurn, bookOf, savedPage, turnsOf} from '#chapters/shared.ts'
import type {Places} from '#chapters/shared.ts'
import {pictureLost} from '#downloads/screen.ts'
import {libraryRows, sectionOf, shelfOf} from '#library/screen.ts'

type ReadingPages = readonly {chapter: ChapterKey; count: number; index: number; page: number; src: string}[]
type Landing = Option.Option<{readonly first: number; readonly page: number}>
type Strip = {
	readonly landing: Landing
	readonly pages: ReadingPages
	readonly spread: boolean
	readonly turns: ReturnType<typeof turnsOf>
	readonly wide: Model['widePages']
}

const cachedStrips = new WeakMap<ReadingState['strip'], Strip>()
const NO_PLACES: Places = HashMap.empty()

function placesIn(model: Model) {
	return Option.getOrElse(AsyncResult.value(model.progress), Function.constant(NO_PLACES))
}

function stripOf(model: Model, reader: ReadingState) {
	// Where turning on enters the chapter that arrived ahead: the page opening it would show. None once it was turned to.
	const landing: Landing = pipe(
		Array.last(reader.strip),
		Option.filter(Function.constant(reader.ahead)),
		Option.map(next => {
			const first = pipe(
				Array.dropRight(reader.strip, 1),
				Array.map(chapter => chapter.pages.length),
				Number.sumAll
			)
			return {first, page: first + savedPage(next, placesIn(model))}
		})
	)
	const spread = bookOf(model.readerSize)
	const cached = cachedStrips.get(reader.strip)
	if (cached?.spread === spread && cached.wide === model.widePages && Equal.equals(cached.landing, landing)) {
		return cached
	}
	const strip = {
		landing,
		pages:
			cached?.pages ??
			pipe(
				reader.strip,
				Array.flatMap(chapter =>
					Array.map(chapter.pages, (src, page) => ({chapter: keyOf(chapter), count: chapter.pages.length, page, src}))
				),
				Array.map((page, index) => ({...page, index}))
			),
		spread,
		// The pages before the landing join the strip once the chapter is turned to, so the page that slides in is the one that stays.
		turns: Array.filter(turnsOf(reader.strip, {spread}, model.widePages), pages => {
			const last = Array.lastNonEmpty(pages)
			return !Option.exists(landing, found => last >= found.first && last < found.page)
		}),
		wide: model.widePages
	}
	cachedStrips.set(reader.strip, strip)
	return strip
}

function turnWith(turns: Strip['turns'], page: number) {
	return pipe(
		turns,
		Array.findFirstIndex(pages => Array.contains(pages, page)),
		Option.getOrElse(Function.constant(-1))
	)
}

function pagesOf(pages: ReadingPages, indexes: readonly number[]) {
	return Array.flatMap(indexes, index => Array.fromNullishOr(pages[index]))
}

export function chapterView(model: Model) {
	const reader = Option.getOrUndefined(model.reader)
	const page = Option.getOrUndefined(reader?.page ?? Option.none())
	if (Predicate.isUndefined(reader) || Predicate.isUndefined(page)) return undefined
	const strip = stripOf(model, reader)
	const turn = turnWith(strip.turns, page)
	const current = strip.turns[turn] ?? []
	return {...strip, current, reader, shown: pagesOf(strip.pages, current), turn}
}

// The pages near the one shown: current turn first, then those ahead, then two behind for a quick reversal.
export function windowPages(model: Model, ahead = model.native ? 5 : 2) {
	const reading = chapterView(model)
	if (Predicate.isUndefined(reading)) return []
	const forward = pipe(
		reading.turns,
		Array.drop(reading.turn),
		Array.take(Number.increment(ahead)),
		Array.flatMap(turn => pagesOf(reading.pages, turn))
	)
	const behindStart = Number.max(0, reading.turn - 2)
	const behind = pipe(
		reading.turns,
		Array.drop(behindStart),
		Array.take(reading.turn - behindStart),
		Array.reverse,
		Array.flatMap(turn => pagesOf(reading.pages, turn))
	)
	return [...forward, ...behind]
}

// Whether its host no longer has it, as it told this device or the server.
export function pageGone(model: Model, page: {chapter: ChapterKey; src: string}) {
	return (
		model.lost[page.src]?.state === 'gone' ||
		Array.some(
			model.library[page.chapter.series],
			entry => entry.number === page.chapter.number && Array.contains(entry.gone, page.src)
		)
	)
}

// All non-gone pages of the chapter being read, from the current page to its end and then those before it, so the whole open chapter is kept offline without downloading whole series.
export function chapterFillPages(model: Model) {
	const reading = chapterView(model)
	if (Predicate.isUndefined(reading)) return []
	const current = readingOf(reading.reader)
	const chapter = Array.filter(reading.pages, page => Equal.equals(page.chapter, current))
	const at = reading.shown[0]?.page ?? 0
	const forward = Array.filter(chapter, page => page.page >= at)
	const backward = Array.reverse(Array.filter(chapter, page => page.page < at))
	return Array.filter([...forward, ...backward], page => !pageGone(model, page))
}

// Whether it stands as it will: drawn, or gone.
function pageStands(model: Model, page: ReadingPages[number]) {
	return HashSet.has(model.loaded, page.index) || pageGone(model, page)
}

// Whether it is to be fetched now: not while it waits to be asked for again, nor once it is given up or gone.
export function isAsked(model: Model, page: {chapter: ChapterKey; src: string}) {
	return (model.lost[page.src]?.state ?? 'asked') === 'asked' && !pageGone(model, page)
}

// Whether the turn the reader opened on can still change: a double page in it or before it, unknown until it loads, pairs the pages after it anew. Until each has loaded or failed, or is late, that turn waits, so no page is drawn where it won't stay.
function unsettled(model: Model) {
	const reading = chapterView(model)
	if (Predicate.isUndefined(reading) || !reading.spread) return false
	if (Option.exists(model.reader, Struct.get('settled'))) return false
	return Array.some(
		windowPages(model, 0),
		page =>
			!HashMap.has(model.shapes, page.src) && Predicate.isUndefined(model.lost[page.src]) && !pageGone(model, page)
	)
}

// The turn shown stays as it stands from here on.
export function settled(model: Model) {
	return Option.match(model.reader, {
		onNone: Function.constant(model),
		onSome: reader => withReader(model, Struct.assign(reader, {settled: true}))
	})
}

function keptStands(model: Model) {
	return pipe(
		model.reader,
		Option.flatMap(Struct.get('page')),
		Option.flatMapNullishOr(index => chapterView(model)?.pages[index]),
		Option.exists(page => pageStands(model, page))
	)
}

// Whether only other pages keep the kept one out of sight, which one slow download may not do for long.
export function overdue(model: Model) {
	return unsettled(model) && keptStands(model)
}

// The widths of a spread's two pages. Two original scans share a scale; the whole spread fits even when its pages have different proportions.
export function spreadColumns(pages: readonly {readonly aspect: number}[], size: Model['readerSize']) {
	const [right, left] = pages
	if (Predicate.isUndefined(left) || Predicate.isUndefined(right)) return Option.none()
	const aspect = left.aspect + right.aspect
	const available = `min(calc(100% - var(--reader-seam)), ${Number.min(size.width, size.height * aspect)}px)`
	return Option.some(`calc(${available} * ${left.aspect / aspect}) calc(${available} * ${right.aspect / aspect})`)
}

// What a turn saves, decided against the place shown at the gesture, which stays fixed while the art loads. Entering a chapter saves nothing of it, as opening it does: it is new until one of its pages is turned.
function saveOf(model: Model, before: ReadingPages, shown: ReadingPages[number]) {
	const last = Array.last(before)
	const isWithin = Option.exists(last, at => Equal.equals(at.chapter, shown.chapter))
	// Reading on into the next chapter finishes the one before it, when its final turn was the one actually read.
	const finished = Option.filter(
		last,
		at =>
			at.chapter.number < shown.chapter.number &&
			at.page === Number.decrement(at.count) &&
			Array.every(before, seen => pageStands(model, seen))
	)
	return Option.map(isWithin ? Option.some(shown) : finished, at =>
		PlannedTurn.make({finish: !isWithin, key: at.chapter, page: at.page, pages: at.count})
	)
}

function turnTo(model: Model, reading: NonNullable<ReturnType<typeof chapterView>>, index: number) {
	const reader = reading.reader
	const turn = reading.turns[index]
	if (Predicate.isUndefined(turn)) return model
	const last = Array.lastNonEmpty(turn)
	const landing = Option.filter(reading.landing, found => last >= found.first)
	const page = pipe(
		landing,
		// A chapter entered at its kept place keeps that very page, also as half of a spread.
		Option.map(Struct.get('page')),
		Option.filter(kept => Array.contains(turn, kept)),
		// A spread keeps its first page, which stays in view when a wide page splits it; one turned back to from the next chapter keeps its last.
		Option.getOrElse(() =>
			index < reading.turn && reading.pages[last]?.page === Number.decrement(reading.pages[last]?.count ?? 0)
				? last
				: Array.headNonEmpty(turn)
		)
	)
	const shown = reading.pages[page]
	if (Predicate.isUndefined(shown)) return model
	// A swipe back right after entering a chapter at its kept place can come before the iPhone's pager holds the pages in front of it, and shows the chapter before. That one stays, and turning on enters the kept place again.
	const left = Option.filter(
		Array.head(reading.shown),
		at => model.native && index < reading.turn && at.page > 0 && !Equal.equals(shown.chapter, at.chapter)
	)
	const turned = withReader(
		model,
		Struct.assign(reader, {
			ahead: Option.isSome(left) || (reader.ahead && Option.isNone(landing)),
			edge: false,
			inView: Option.some(shown.chapter.number),
			page: Option.some(page),
			pending: saveOf(model, reading.shown, shown),
			// The web's strip is told to stay on the page shown as those before it come in. The iPhone's pager stays by itself, and a swipe on its way goes on.
			placed:
				!model.native && Option.exists(landing, found => found.page > found.first)
					? Number.increment(reader.placed)
					: reader.placed,
			settled: true,
			strip: Option.match(left, {
				onNone: () => reader.strip,
				onSome: at => Array.filter(reader.strip, chapter => chapter.number <= at.chapter.number)
			})
		})
	)
	return opened(turned)
}

// The pager is told to come back to the turn shown, where a reflow or a stray rest moved it.
export function replaced(model: Model) {
	const reader = Option.getOrUndefined(model.reader)
	return Predicate.isUndefined(reader)
		? model
		: withReader(model, Struct.assign(reader, {placed: Number.increment(reader.placed)}))
}

// The pager came to rest on the turn that starts at this page, or on the place of the next chapter's first page.
export function rested(model: Model, page: number) {
	const reading = chapterView(model)
	if (Predicate.isUndefined(reading)) return model
	const edge = page === reading.pages.length
	if (edge && Predicate.isUndefined(nextTargetOf(model))) return model
	// However far a run of turns went into the next chapter, it is entered where opening it would, so none of its pages goes by unseen.
	const chapter = reading.shown[0]?.chapter.number ?? 0
	const entered = pipe(
		reading.pages,
		Array.findFirstIndex(at => at.chapter.number > chapter),
		Option.match({onNone: Function.constant(page), onSome: first => Number.min(page, first)})
	)
	const shown = pipe(
		reading.landing,
		Option.filter(found => entered >= found.first),
		Option.match({onNone: Function.constant(entered), onSome: Struct.get('page')})
	)
	const index = edge ? reading.turn : turnWith(reading.turns, shown)
	if (index !== reading.turn) return turnTo(model, reading, index)
	return reading.reader.edge === edge ? model : withReader(model, Struct.assign(reading.reader, {edge}))
}

// A new shape moves the pager only when the turn shown changes its pages. Slots are found by their first page, so a wide page that reflows the turns before or after the one shown leaves a swipe on its way landing where it was going.
export function reshaped(before: Model, after: Model) {
	const was = chapterView(before)
	const now = chapterView(after)
	if (Predicate.isUndefined(was) || Predicate.isUndefined(now) || was.turn < 0) return after
	if (Equal.equals(was.turns[was.turn], now.turns[now.turn])) return after
	return replaced(after)
}

function startedHere(reading: NonNullable<ReturnType<typeof chapterView>>, from: number) {
	if (reading.reader.edge) return from === reading.pages.length
	if (Array.contains(reading.current, from)) return true
	// A swipe that began on the place waiting for a chapter names its first page, though the chapter was entered further on meanwhile.
	const origin = reading.pages[from]
	return origin?.page === 0 && Equal.equals(origin.chapter, reading.shown[0]?.chapter)
}

// Only a gesture that started on the turn shown commits a page. A rest from another pager, or from before the slots moved, is answered by the pager itself, which returns to the turn shown once it rests.
export function settleTurn(model: Model, event: {from: string; page: number; placed: number; renderer: number}) {
	const reading = chapterView(model)
	if (Predicate.isUndefined(reading) || event.renderer !== model.renderer || reading.reader.placed !== event.placed) {
		return model
	}
	// The pager names a slot by its first page; a wide page that split the turn shown can leave it naming the other.
	if (!startedHere(reading, Option.getOrElse(Number.parse(event.from), Function.constant(-1)))) return replaced(model)
	// A rapid sequence may settle only once, so the final slot is taken directly, without marking intermediate pages as seen.
	const turned = rested(model, event.page)
	// A rest the strip does not turn to puts the pager back on the turn shown, so it never drifts into slots that hold no pages.
	const isThere = event.page === reading.pages.length || Array.contains(chapterView(turned)?.current ?? [], event.page)
	return turned !== model && isThere ? turned : replaced(turned)
}

// A turn counts once its art has drawn, not when it starts loading.
export function visibleSave(model: Model): {model: Model; turn: Option.Option<PlannedTurn>} {
	const reading = chapterView(model)
	if (Predicate.isUndefined(reading)) return {model, turn: Option.none()}
	const near = HashSet.fromIterable(Array.map(windowPages(model, 2), Struct.get('index')))
	const loaded = HashSet.intersection(model.loaded, near)
	const kept = HashSet.size(loaded) === HashSet.size(model.loaded) ? model : {...model, loaded}
	// Once drawn, a page that comes late or again, even the one beside it, may not hide it.
	if (!reading.reader.settled && keptStands(model) && !unsettled(model)) {
		return visibleSave(settled(model))
	}

	// A chapter read to its end is finished whether or not the next one has drawn.
	const pending = Option.getOrUndefined(reading.reader.pending)
	if (reading.reader.edge || Predicate.isUndefined(pending)) return {model: kept, turn: Option.none()}
	if (!pending.finish && !Array.every(reading.shown, page => pageStands(model, page))) {
		return {model: kept, turn: Option.none()}
	}
	// A spread that ends the chapter saves the last page, once both have drawn.
	const turn = pipe(
		Array.last(reading.shown),
		Option.filter(page => !pending.finish && page.page === Number.decrement(pending.pages)),
		Option.match({onNone: () => pending, onSome: page => PlannedTurn.make(Struct.assign(pending, {page: page.page}))})
	)
	return {model: withReader(kept, Struct.assign(reading.reader, {pending: Option.none()})), turn: Option.some(turn)}
}

export function imageOf(model: Model, image: {aspect: number; gone?: boolean; index: number; src: string}): Model {
	const page = Option.getOrUndefined(
		Array.findFirst(windowPages(model), at => at.index === image.index && at.src === image.src)
	)
	if (Predicate.isUndefined(page)) return model
	if (image.aspect <= 0) {
		const picture = {chapter: page.chapter, gone: image.gone === true, src: image.src}
		return {...pictureLost(model, picture), loaded: HashSet.remove(model.loaded, image.index)}
	}
	return {
		...model,
		loaded: HashSet.add(model.loaded, image.index),
		lost: Record.remove(model.lost, image.src),
		shapes: HashMap.set(model.shapes, image.src, image.aspect),
		widePages: image.aspect > 1 ? HashSet.add(model.widePages, image.src) : HashSet.remove(model.widePages, image.src)
	}
}

export function chaptersScreen(model: Model, now: DateTime.Utc) {
	const reading = chapterView(model) ?? {current: [], pages: [], shown: [], turn: -1, turns: []}
	const places = placesIn(model)
	const shelves = {
		manga: libraryRows(model.library.manga, now, places),
		webcomic: libraryRows(model.library.webcomic, now, places)
	}
	const section = sectionOf(model.route)
	const turn = reading.turn
	// Its own size decides how the pages stand, so none is drawn before it is measured.
	const ready = turn >= 0 && model.readerSize.width > 0
	// The chapter after the last one in the strip, while its pages have not come into it.
	const edge = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(nextTargetOf(model)), chapter => ({
			failed: AsyncResult.isFailure(manifestOf(model, keyOf(chapter))) || isMissing(manifestOf(model, keyOf(chapter))),
			key: `${reading.pages.length}`,
			number: chapter.number,
			selected: Option.exists(model.reader, Struct.get('edge'))
		}))
	)
	const atEdge = edge?.selected === true
	// The page shown, or the two of a spread.
	const numbers = Array.map(reading.shown, page => `${Number.increment(page.page)}`)
	return {
		edge,
		place:
			atEdge || Predicate.isUndefined(reading.shown[0])
				? ''
				: `${Array.join(numbers, '–')} / ${reading.shown[0].count}`,
		reader: Option.getOrUndefined(
			Option.map(model.reader, reader => ({
				// The turn shown can still pair up anew, so its pages load out of sight.
				held: unsettled(model),
				id: ChapterIdentity.format(reader.opened),
				page: Option.getOrElse(reader.page, Function.constant(0)),
				placed: reader.placed,
				// The chapter being read, which may be one further on than it was opened on.
				reading: ChapterIdentity.format(readingOf(reader)),
				ready,
				// The place the pager rests on: the turn's first page, or the next chapter's.
				selection: atEdge ? edge.key : `${reading.current[0] ?? 0}`,
				title: chapterTitle(readingOf(reader).number)
			}))
		),
		section,
		// The section's list, or what a search found.
		shelf: shelfOf(shelves, section, model.query, model.lost),
		// Every series' chapters, for the sections' counts of what is new.
		shelves,
		// Each turn of the strip is a slot of the pager; only the turns near the one shown hold their pages.
		turns: Array.map(reading.turns, (indexes, at) => {
			const pages = Math.abs(at - turn) > 2 ? [] : pagesOf(reading.pages, indexes)
			// A page not yet drawn takes its partner's shape, as a chapter's pages mostly share one, so the spread barely moves when it draws.
			const guess = pipe(
				pages,
				Array.findFirst(page => HashMap.get(model.shapes, page.src)),
				Option.getOrElse(Function.constant(0.71))
			)
			return {
				chapter: reading.pages[indexes[0]]?.chapter.number,
				key: `${indexes[0]}`,
				pages: Array.map(pages, (page, place) => {
					const pairSide = place === 1 ? ('left' as const) : ('right' as const)
					return {
						...page,
						asked: isAsked(model, page),
						aspect: pipe(model.shapes, HashMap.get(page.src), Option.getOrElse(Function.constant(guess))),
						drawn: HashSet.has(model.loaded, page.index),
						// Where it was downloaded to.
						file: Option.fromUndefinedOr(model.nativeFiles[page.src]),
						gone: !HashSet.has(model.loaded, page.index) && pageGone(model, page),
						// Asked for often enough, it stands aside until somebody asks again.
						missing: !HashSet.has(model.loaded, page.index) && model.lost[page.src]?.state === 'missing',
						// Where it lies in a spread.
						side: pages.length < 2 ? ('single' as const) : pairSide,
						visible: at === turn
					}
				})
			}
		})
	}
}

// What a page says while it loads, on the web and the iPhone.
export const LOADING_PAGE = loadingOf('page')

// A page as VoiceOver and the web's picture name it, there or gone.
export const PAGE_WORDS = {
	gone: (index: number) => `Page ${Number.increment(index)}, missing`,
	lost: (index: number) => `page ${Number.increment(index)}`,
	page: (index: number) => `Page ${Number.increment(index)}`
} as const
