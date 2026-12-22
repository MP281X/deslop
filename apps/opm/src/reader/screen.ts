import type {DateTime} from 'effect'
import {Predicate, Struct, Array, Equal, Function, HashMap, HashSet, Number, Option, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {readingOf as loadingOf} from '@deslop/components/format'

import type {ChapterKey, ReadingChapter} from '#chapters/contract.ts'
import {ChapterIdentity, Manifest, ReadingIntent, chapterTitle, keyOf} from '#chapters/contract.ts'
import type {ChaptersModel} from '#chapters/screen.ts'
import {ReadingState, emptyPositions, nextTargetOf, opened, openedOf, readingOf} from '#chapters/screen.ts'
import {
	PlaceState,
	basedTurn,
	bookOf,
	isPending,
	openedPlace,
	problemOf,
	savedPage,
	turnPage,
	turnsOf
} from '#chapters/shared.ts'
import {libraryRows, sectionOf, sectionRows} from '#library/screen.ts'

type ReadingPages = readonly {chapter: ChapterKey; count: number; page: number; src: string}[]

type Landing = Option.Option<{readonly first: number; readonly page: number}>
type Strip = {landing: Landing; pages: ReadingPages; turns: ReturnType<typeof turnsOf>}

const cachedStrips = new WeakMap<
	readonly ReadingChapter[],
	Strip & {spread: boolean; wide: ChaptersModel['widePages']}
>()

function viewOf(found: Strip, current: number) {
	const turn = pipe(
		found.turns,
		Array.findFirstIndex(pair => Array.contains(pair, current)),
		Option.getOrElse(Function.constant(-1))
	)
	return {landing: found.landing, pages: found.pages, turn, turns: found.turns}
}

function stripView(model: ChaptersModel, reader: ReadingState, page: number) {
	// Where turning on enters the chapter that arrived ahead: its kept place while it is part read, as opening it does, else its first page. None once it was turned to.
	const landing: Landing = pipe(
		Array.last(reader.strip),
		Option.filter(Function.constant(reader.ahead)),
		Option.map(next => {
			const first = pipe(
				Array.dropRight(reader.strip, 1),
				Array.map(chapter => chapter.pages.length),
				Number.sumAll
			)
			const place = openedPlace(next, model.places, AsyncResult.value(model.progress))
			return {first, page: Option.exists(place.reading, kept => !kept.done) ? first + savedPage(place) : first}
		})
	)
	const spread = bookOf(model.readerSize)
	const cached = cachedStrips.get(reader.strip)
	if (cached?.spread === spread && cached.wide === model.widePages && Equal.equals(cached.landing, landing)) {
		return viewOf(cached, page)
	}
	const entry = {
		landing,
		pages:
			cached?.pages ??
			Array.flatMap(reader.strip, chapter =>
				Array.map(chapter.pages, (src, at) => ({chapter: keyOf(chapter), count: chapter.pages.length, page: at, src}))
			),
		spread,
		// The pages before the landing join the strip once the chapter is turned to, so the page that slides in is the one that stays.
		turns: Array.filter(turnsOf(reader.strip, {spread}, model.widePages), pages => {
			const last = Array.lastNonEmpty(pages)
			return !Option.exists(landing, found => last >= found.first && last < found.page)
		}),
		wide: model.widePages
	}
	cachedStrips.set(reader.strip, entry)
	return viewOf(entry, page)
}

export function chapterView(model: ChaptersModel) {
	return Option.getOrUndefined(
		Option.flatMap(model.reader, reader => Option.map(reader.page, page => stripView(model, reader, page)))
	)
}

// Keep two turns behind for a quick reversal.
function stripesOf(reading: NonNullable<ReturnType<typeof chapterView>>, ahead = 2) {
	const start = Number.max(0, reading.turn - 2)
	return pipe(
		reading.turns,
		Array.drop(start),
		Array.take(Number.increment(reading.turn + ahead) - start),
		Array.flatten
	)
}

// The iPhone downloads further ahead than it draws, so a run of quick turns, into the next chapter too, finds each page already on the phone.
export function windowOf(model: ChaptersModel, reading: NonNullable<ReturnType<typeof chapterView>>) {
	return stripesOf(reading, model.native ? 5 : 2)
}

// Two original scans share a scale; the whole spread fits even when its pages have different proportions.
export function spreadFrame(pages: readonly {aspect: number}[], size: {height: number; width: number}) {
	const [right, left] = pages
	if (Predicate.isUndefined(left) || Predicate.isUndefined(right) || size.width <= 0 || size.height <= 0) {
		return undefined
	}
	const aspect = left.aspect + right.aspect
	const height = Number.min(size.height, size.width / aspect)
	const start = (size.width - height * aspect) / 2
	return {
		left: {height, left: start, width: height * left.aspect},
		right: {height, left: start + height * left.aspect, width: height * right.aspect}
	}
}

// Keep each local file leased to a page in the strip, not to the pane that the hinge can remount.
export function readingWindow(model: ChaptersModel) {
	const strip = chapterView(model)
	if (!model.native || Predicate.isUndefined(strip)) return []
	// A page that failed stays in the window: its download asks again by itself.
	return Array.flatMap(windowOf(model, strip), index => {
		const page = strip.pages[index]
		if (Predicate.isUndefined(page)) return []
		return [{...page, index}]
	})
}

// The web's pages in the strip that have not drawn yet, each asked for again while it failed.
export function undrawnPages(model: ChaptersModel) {
	const strip = chapterView(model)
	if (model.native || Predicate.isUndefined(strip)) return []
	return Array.flatMap(stripesOf(strip), index => {
		const page = strip.pages[index]
		if (Predicate.isUndefined(page) || HashSet.has(model.loaded, index)) return []
		return [{index, src: page.src}]
	})
}

function turnTo<Model extends ChaptersModel>(model: Model, index: number) {
	const reading = chapterView(model)
	const current = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(current) || Predicate.isUndefined(reading)) return model
	const pages = reading.turns[index]
	if (Predicate.isUndefined(pages)) return model
	const progress = AsyncResult.value(model.progress)
	const landing = Option.filter(reading.landing, found => Array.lastNonEmpty(pages) >= found.first)
	const turned = pipe(
		landing,
		// A chapter entered at its kept place keeps that very page, also as half of a spread.
		Option.filter(found => Array.contains(pages, found.page)),
		Option.match({onNone: Function.constant(pages), onSome: found => Array.of(found.page)}),
		shown => turnPage(current, {opened: current.opened.number, pages: shown}),
		Option.getOrUndefined
	)
	if (Predicate.isUndefined(turned)) return model
	// Crossing only finishes a chapter when its final turn was the one actually read.
	const before = reading.turns[reading.turn]
	const end = Predicate.isUndefined(before) ? undefined : reading.pages[Array.lastNonEmpty(before)]
	const finished =
		Predicate.isNotUndefined(before) &&
		Predicate.isNotUndefined(end) &&
		end.page === Number.decrement(end.count) &&
		Array.every(before, page => HashSet.has(model.loaded, page))
	const pending = pipe(
		turned.saves,
		Array.filter(
			(save, at) =>
				at === Number.decrement(turned.saves.length) ||
				(ReadingIntent.isAnyOf(['Finish'])(save.intent) && finished && Equal.equals(save.intent.chapter, end.chapter))
		),
		// A Read or Unread on its way decides the chapter; a turn does not overtake it.
		Array.filter(
			save =>
				!pipe(
					model.places,
					HashMap.get(save.intent.chapter),
					Option.exists(place => ReadingIntent.isAnyOf(['Mark'])(place.intent) && isPending(place))
				)
		),
		Array.flatMap(save =>
			pipe(
				current.strip,
				Array.findFirst(chapter => Equal.equals(keyOf(chapter), save.intent.chapter)),
				Option.map(chapter => basedTurn(save, chapter, progress)),
				Option.toArray
			)
		)
	)
	// A swipe back right after entering a chapter at its kept place can come before the iPhone's pager holds the pages in front of it, and shows the chapter before. That one stays, and turning on enters the kept place again.
	const from = Predicate.isUndefined(before) ? undefined : reading.pages[Array.headNonEmpty(before)]
	const left = pipe(
		current.strip,
		Array.findFirstIndex(chapter => Equal.equals(keyOf(chapter), from?.chapter)),
		Option.filter(
			() =>
				model.native &&
				index < reading.turn &&
				(from?.page ?? 0) > 0 &&
				!Equal.equals(reading.pages[turned.index]?.chapter, from?.chapter)
		)
	)
	return opened({
		...model,
		// A chapter that leaves the strip again is asked for afresh, as its art or place may have changed since.
		nextManifest: Option.isSome(left) ? AsyncResult.initial() : model.nextManifest,
		reader: Option.some(
			ReadingState.make(
				Struct.assign(current, {
					ahead: Option.isSome(left) || (current.ahead && Option.isNone(landing)),
					edge: false,
					inView: turned.next.inView,
					page: Option.some(turned.index),
					pending,
					// The web's strip is told to stay on the page shown as those before it come in. The iPhone's pager stays by itself, and a swipe on its way goes on.
					placed:
						!model.native && Option.exists(landing, found => found.page > found.first)
							? Number.increment(current.placed)
							: current.placed,
					strip: Option.match(left, {
						onNone: Function.constant(current.strip),
						onSome: at => Array.take(current.strip, Number.increment(at))
					})
				})
			)
		)
	})
}

// The pager is told to come back to the turn shown, where a reflow or a stray rest moved it.
export function replaced<Model extends ChaptersModel>(model: Model): Model {
	return Option.match(model.reader, {
		onNone: () => model,
		onSome: reader => ({
			...model,
			reader: Option.some(ReadingState.make(Struct.assign(reader, {placed: Number.increment(reader.placed)})))
		})
	})
}

// Where the pager rests among the turns: a turn's place, or one past the last for the next chapter's.
function placeOf(reading: NonNullable<ReturnType<typeof chapterView>>, page: number) {
	if (page === reading.pages.length) return reading.turns.length
	// The place that waited for a chapter's first page is where that chapter is entered.
	const shown = pipe(
		reading.landing,
		Option.filter(landing => page >= landing.first),
		Option.match({onNone: Function.constant(page), onSome: landing => Number.max(page, landing.page)})
	)
	return pipe(
		reading.turns,
		Array.findFirstIndex(pair => Array.contains(pair, shown)),
		Option.getOrElse(Function.constant(-1))
	)
}

// The pager came to rest on the turn that starts at this page, or on the place of the next chapter's first page. A page turns one turn at a time, so a rest further away is the pager losing its place, never a turn. A gesture with a verified origin can land farther away.
export function rested<Model extends ChaptersModel>(
	model: Model,
	page: number,
	options: {readonly verified?: boolean} = {}
): Model {
	const reading = chapterView(model)
	const reader = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(reader) || Predicate.isUndefined(reading)) return model
	if (page === reading.pages.length) {
		if (reader.edge || Predicate.isUndefined(nextTargetOf(model))) return model
		if (options.verified !== true && reading.turn !== Number.decrement(reading.turns.length)) return replaced(model)
		return {...model, reader: Option.some(ReadingState.make(Struct.assign(reader, {edge: true})))}
	}
	const index = placeOf(reading, page)
	if (index !== reading.turn) {
		// The waiting slot becomes the new chapter's first page, even after several quick turns.
		if (options.verified !== true && !reader.edge && Math.abs(index - reading.turn) > 1) return replaced(model)
		return turnTo(model, index)
	}
	if (!reader.edge) return model
	return {...model, reader: Option.some(ReadingState.make(Struct.assign(reader, {edge: false})))}
}

// A new shape moves the pager only when the turn shown changes its pages. Slots are found by their first page, so a wide page that reflows the turns before or after the one shown leaves a swipe on its way landing where it was going.
export function reshaped<Model extends ChaptersModel>(before: Model, after: Model): Model {
	const was = chapterView(before)
	const now = chapterView(after)
	if (Predicate.isUndefined(was) || Predicate.isUndefined(now) || was.turn < 0) return after
	if (Equal.equals(was.turns[was.turn], now.turns[now.turn])) return after
	return replaced(after)
}

// Only a gesture that started on the turn shown commits a page. A rest from another pager, or from before the slots moved, is answered by the pager itself, which returns to the turn shown once it rests.
export function settleTurn<Model extends ChaptersModel & {renderer: number}>(
	model: Model,
	event: {from: string; page: number; placed: number; renderer: number}
) {
	const reader = Option.getOrUndefined(model.reader)
	const reading = chapterView(model)
	if (
		Predicate.isUndefined(reader) ||
		Predicate.isUndefined(reading) ||
		event.renderer !== model.renderer ||
		reader.placed !== event.placed
	) {
		return model
	}
	// The pager names a slot by its first page; a wide page that split the turn shown can leave it naming the other.
	const from = Option.getOrElse(Number.parse(event.from), Function.constant(-1))
	if (reader.edge) {
		if (from !== reading.pages.length) return replaced(model)
	} else if (!Array.contains(reading.turns[reading.turn] ?? [], from)) {
		// A swipe that began on the place waiting for a chapter names its first page, though the chapter was entered further on meanwhile.
		const origin = reading.pages[from]
		const shown = reading.pages[reading.turns[reading.turn]?.[0] ?? -1]
		if (origin?.page !== 0 || !Equal.equals(origin.chapter, shown?.chapter)) return replaced(model)
	}
	// A rapid sequence may settle only once. The starting slot and placement are verified above,
	// so take the final known slot directly, without marking intermediate pages as seen.
	const turned = rested(model, event.page, {verified: true})
	// A rest the strip does not turn to puts the pager back on the turn shown, so it never drifts into slots that hold no pages.
	return turned === model ? replaced(model) : turned
}

export function visibleSaves<Model extends ChaptersModel>(model: Model) {
	const reading = chapterView(model)
	const reader = Option.getOrUndefined(model.reader)
	if (Predicate.isUndefined(reader) || Predicate.isUndefined(reading)) return {model, ready: false, updates: []}
	const loaded = HashSet.intersection(model.loaded, HashSet.fromIterable(stripesOf(reading)))
	const active = reading.turns[reading.turn] ?? []
	const ready =
		!reader.edge && !Array.isReadonlyArrayEmpty(active) && Array.every(active, index => HashSet.has(loaded, index))
	if (!ready || Array.isReadonlyArrayEmpty(reader.pending)) {
		if (HashSet.size(loaded) === HashSet.size(model.loaded)) return {model, ready, updates: []}
		return {model: {...model, loaded}, ready, updates: []}
	}
	return {
		model: {...model, loaded, reader: Option.some(ReadingState.make(Struct.assign(reader, {pending: []})))},
		ready,
		updates: reader.pending
	}
}

// Whether a page is still in the window the strip keeps; the window is read once, however many pages are asked about.
export function mountedPages(model: ChaptersModel) {
	const reading = chapterView(model)
	if (Predicate.isUndefined(reading)) return Function.constFalse
	const window = HashSet.fromIterable(windowOf(model, reading))
	return (index: number, src: string) => reading.pages[index]?.src === src && HashSet.has(window, index)
}

export function imageOf<Model extends ChaptersModel>(
	model: Model,
	image: {aspect: number; index: number; src: string}
): Model {
	if (!mountedPages(model)(image.index, image.src)) return model
	if (image.aspect <= 0) {
		return {...model, failed: HashSet.add(model.failed, image.src), loaded: HashSet.remove(model.loaded, image.index)}
	}
	return {
		...model,
		failed: HashSet.remove(model.failed, image.src),
		loaded: HashSet.add(model.loaded, image.index),
		shapes: HashMap.set(model.shapes, image.src, image.aspect),
		widePages: image.aspect > 1 ? HashSet.add(model.widePages, image.src) : HashSet.remove(model.widePages, image.src)
	}
}

// The pages of a turn, each with where it lies in a spread and whether it has drawn.
function pagesOf(
	model: ChaptersModel,
	reading: ReturnType<typeof chapterView>,
	indexes: readonly number[],
	options: {readonly visible: boolean}
) {
	if (Predicate.isUndefined(reading)) return []
	// A page not yet drawn takes its partner's shape, as a chapter's pages mostly share one, so the spread barely moves when it draws.
	const guess = pipe(
		indexes,
		Array.findFirst(index =>
			Option.flatMap(Option.fromUndefinedOr(reading.pages[index]), page => HashMap.get(model.shapes, page.src))
		),
		Option.getOrElse(Function.constant(0.71))
	)
	return Array.getSomes(
		Array.map(indexes, (index, place) => {
			const pairSide = place === 1 ? ('left' as const) : ('right' as const)
			const side = indexes.length < 2 ? ('single' as const) : pairSide
			return Option.map(Option.fromUndefinedOr(reading.pages[index]), page => ({
				...page,
				aspect: pipe(model.shapes, HashMap.get(page.src), Option.getOrElse(Function.constant(guess))),
				drawn: HashSet.has(model.loaded, index),
				failed: HashSet.has(model.failed, page.src),
				index,
				side,
				visible: options.visible
			}))
		})
	)
}

function shelvesOf(model: ChaptersModel, now: DateTime.Utc) {
	const saved = {
		places: model.places,
		positions: Option.getOrUndefined(AsyncResult.value(model.progress))?.positions ?? emptyPositions
	}
	return {
		manga: libraryRows(model.library, 'manga', now, saved),
		webcomic: libraryRows(model.library, 'webcomic', now, saved)
	}
}

export function chaptersScreen(model: ChaptersModel, now: DateTime.Utc, options: {readonly viewer: boolean}) {
	const start = openedOf(model)
	// The list waits for the reading places too: they decide what is pinned and what is new, so rows never regroup once drawn.
	const waiting =
		!options.viewer ||
		Option.isNone(AsyncResult.value(model.catalogue)) ||
		(Option.isNone(AsyncResult.value(model.progress)) && !AsyncResult.isFailure(model.progress))
	const reading = options.viewer ? chapterView(model) : undefined
	const current = Option.map(model.reader, readingOf)
	const shelves = shelvesOf(model, now)
	const section = sectionOf(model.route)
	const turn = reading?.turn ?? -1
	// The chapter after the last one in the strip, while its pages have not come into it.
	const edge = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(nextTargetOf(model)), chapter => ({
			failed:
				AsyncResult.isFailure(model.nextManifest) ||
				Option.exists(
					AsyncResult.value(model.nextManifest),
					result => Equal.equals(result.key, keyOf(chapter)) && Manifest.isAnyOf(['Missing'])(result)
				),
			key: `${reading?.pages.length ?? 0}`,
			number: chapter.number,
			selected: Option.exists(model.reader, Struct.get('edge'))
		}))
	)
	const atEdge = edge?.selected === true
	const visible = reading?.pages[reading.turns[turn]?.[0] ?? -1]
	// A spread shows two pages: the place runs to the turn's last one.
	const through = reading?.pages[Option.getOrElse(Array.last(reading.turns[turn] ?? []), Function.constant(-1))]
	const last =
		Predicate.isNotUndefined(visible) && Predicate.isNotUndefined(through) && through.page > visible.page
			? `–${Number.increment(through.page)}`
			: ''
	return {
		edge,
		// Whether the section has no chapters at all.
		empty: Array.isReadonlyArrayEmpty(sectionRows(shelves, section)),
		place:
			Predicate.isUndefined(visible) || atEdge ? '' : `${Number.increment(visible.page)}${last} / ${visible.count}`,
		reader: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(start), chapter => ({
				id: ChapterIdentity.format(chapter),
				placed: Option.match(model.reader, {onNone: Function.constant(0), onSome: reader => reader.placed}),
				ready: turn >= 0,
				// The place the pager rests on: the turn's first page, or the next chapter's.
				selection: atEdge ? edge.key : `${reading?.turns[turn]?.[0] ?? 0}`,
				title: chapterTitle(Option.getOrElse(current, Function.constant(chapter)).number),
				waiting:
					turn < 0 &&
					(!options.viewer ||
						(!AsyncResult.isFailure(model.manifest) && Option.exists(model.reader, reader => !reader.expired)))
			}))
		),
		saveProblem: pipe(
			current,
			Option.flatMap(chapter => HashMap.get(model.places, chapter)),
			Option.filter(place => !PlaceState.isAnyOf(['Stale'])(place.state) || place.readerVisit === model.readerVisit),
			Option.flatMap(problemOf),
			Option.getOrUndefined
		),
		section,
		// Every series' chapters, for the sections' counts of what is new.
		shelves,
		// Each turn of the strip is a slot of the pager; only the turns near the one shown hold their pages.
		turns: Array.map(reading?.turns ?? [], (indexes, at) => ({
			key: `${indexes[0]}`,
			pages: Number.between(at, {maximum: turn + 2, minimum: turn - 2})
				? pagesOf(model, reading, indexes, {visible: at === turn})
				: Array.empty()
		})),
		waiting
	}
}

// What a page says while it loads, on the web and the iPhone.
export const LOADING_PAGE = loadingOf('page')

// A page as VoiceOver and the web's picture name it, and its slot while it is fetched again.
export const PAGE_WORDS = {
	page: (index: number) => `Page ${Number.increment(index)}`,
	retrying: (index: number) => `Retrying page ${Number.increment(index)}`
} as const
