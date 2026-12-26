import {assert, it} from '@effect/vitest'

import {Predicate, Struct, Array, Cause, DateTime, HashSet, Number, Option, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError} from '@deslop/runtime/shared/auth'

import {
	ChapterEntry,
	ProgressPoint,
	ReadingChapter,
	ChapterIdentity,
	ChapterNumber,
	ChaptersError,
	Manifest,
	Position,
	keyOf
} from './contract.ts'
import {
	Model,
	ReaderSize,
	ReadingState,
	catalogued,
	chapterToFollow,
	followed,
	forgetChapters,
	manifested,
	opened,
	readerFor,
	repaired
} from './screen.ts'
import {PlannedTurn, placesOf} from './shared.ts'

import {OpmRoute, indexLibrary} from '#library/screen.ts'
import {
	chaptersScreen,
	imageOf,
	overdue,
	replaced,
	reshaped,
	rested,
	settleTurn,
	settled,
	visibleSaves
} from '#reader/screen.ts'

const TARGET = ChapterIdentity.make({number: ChapterNumber.make(253), series: 'manga'})

function manga(number: number, pages: Array.NonEmptyReadonlyArray<string>) {
	return ReadingChapter.make({number: ChapterNumber.make(number), pages, series: 'manga'}) satisfies ReadingChapter
}

const TARGET_ID = keyOf(TARGET)

function turnSave(over: number, page: number, key = TARGET_ID, pages = 3) {
	return PlannedTurn.make({finish: false, key, over: DateTime.makeUnsafe(over), page, pages})
}

function progressAt(reading: Option.Option<Position>, readAt: number, key = TARGET_ID) {
	return pipe(
		Option.toArray(reading),
		Array.map(at => ProgressPoint.make({key, readAt: DateTime.makeUnsafe(readAt), reading: at})),
		placesOf,
		AsyncResult.success
	)
}

function entry(chapter: ReadingChapter) {
	return ChapterEntry.make(
		Struct.assign(chapter, {
			cover: Option.some(chapter.pages[0]),
			gone: [],
			pageCount: chapter.pages.length,
			postedAt: Option.none(),
			title: ''
		})
	) satisfies ChapterEntry
}

function answer(chapter: ReadingChapter) {
	return AsyncResult.success(Manifest.cases.Selected.make({chapter, key: keyOf(chapter)}))
}

function empty() {
	const route = OpmRoute.Library({params: {}, search: {chapter: Option.some(TARGET.number)}})
	return Model.make({
		offline: true,
		progress: AsyncResult.success(placesOf([])),
		reader: readerFor(route),
		readerSize: ReaderSize.make({height: 951, width: 669}),
		route
	})
}

function open(chapter: ReadingChapter, progress: Model['progress'] = empty().progress) {
	return manifested({...empty(), progress}, keyOf(chapter), answer(chapter))
}

function artIn(model: Model) {
	return pipe(
		model.reader,
		Option.match({onNone: () => [], onSome: reader => reader.strip}),
		Array.flatMap(Struct.get('pages'))
	)
}

function pageOf(model: Model) {
	return Option.getOrUndefined(Option.flatMap(model.reader, Struct.get('page')))
}

function turnsIn(model: Model) {
	return Array.map(chaptersScreen(model, DateTime.makeUnsafe(0)).turns, Struct.get('key'))
}

// The pages of the turn shown while they wait out of sight.
function heldAt(model: Model) {
	const screen = chaptersScreen(model, DateTime.makeUnsafe(0))
	if (screen.reader?.held !== true) return []
	return pipe(
		screen.turns,
		Array.filter(turn => turn.key === screen.reader?.selection),
		Array.flatMap(turn => Array.map(turn.pages, Struct.get('index')))
	)
}

function moved(model: Model, direction: number) {
	const screen = chaptersScreen(model, DateTime.makeUnsafe(0))
	const keys = [...Array.map(screen.turns, Struct.get('key')), ...Array.fromNullishOr(screen.edge?.key)]

	const target =
		keys[Option.getOrThrow(Array.findFirstIndex(keys, key => key === screen.reader?.selection)) + direction]
	if (Predicate.isUndefined(target)) return model
	return rested(model, Option.getOrThrow(Number.parse(target)))
}

it('opens straight from its manifest, and a new manifest alone moves nothing', () => {
	const first = manga(253, ['253/1', '253/2', '253/3'])
	const progress = progressAt(Option.some(Position.make({done: false, page: 2})), 1)
	const shortened = ReadingChapter.make(Struct.assign(first, {pages: ['253/new-1'] as const}))
	const model = open(first, progress)
	assert.strictEqual(pageOf(model), 2)
	assert.strictEqual(manifested(model, keyOf(first), answer(shortened)).reader, model.reader)
	assert.deepStrictEqual(artIn(open(shortened, progress)), ['253/new-1'])
	assert.strictEqual(pageOf(open(shortened, progress)), 0)
})

it('leaves a chapter opened for a moment unread, and begins it with its first turn', () => {
	const chapter = manga(253, ['253/1', '253/2', '253/3'])
	const shown = imageOf(open(chapter), {aspect: 0.7, index: 0, src: '253/1'})
	assert.isEmpty(visibleSaves(shown).updates)
	assert.deepStrictEqual(visibleSaves(imageOf(moved(shown, 1), {aspect: 0.7, index: 1, src: '253/2'})).updates, [
		turnSave(0, 1)
	])
})

it('opens at the place the server has, and at the saved copy’s only once the server is late or out of reach', () => {
	const chapter = manga(253, ['253/1', '253/2', '253/3'])
	const saved = placesOf([
		ProgressPoint.make({key: TARGET_ID, readAt: DateTime.makeUnsafe(1), reading: Position.make({done: false, page: 1})})
	])
	function copy(options: {readonly waiting: boolean}) {
		return AsyncResult.failureWithPrevious(Cause.fail(ChaptersError.make({message: 'Out of reach'})), {
			previous: Option.some(AsyncResult.success(saved)),
			waiting: options.waiting
		})
	}
	const waiting = open(chapter, copy({waiting: true}))
	assert.isUndefined(pageOf(waiting))
	assert.isTrue(chaptersScreen(waiting, DateTime.makeUnsafe(0)).reader?.waiting)
	assert.strictEqual(
		pageOf(opened({...waiting, progress: progressAt(Option.some(Position.make({done: false, page: 2})), 2)})),
		2
	)
	assert.strictEqual(pageOf(opened({...waiting, progress: copy({waiting: false})})), 1)
})

it('extends an open strip when an adjacent manifest arrives but never fills a gap inside it', () => {
	const first = manga(253, ['253/1', '253/2'])
	const next = manga(254, ['254/1', '254/2'])
	const later = manga(255, ['255/1'])

	const model = manifested(
		catalogued(open(first), AsyncResult.success(Array.map([later, next, first], entry))),
		keyOf(next),
		answer(next)
	)
	assert.deepStrictEqual(artIn(model), ['253/1', '253/2', '254/1', '254/2'])
	const atEnd = moved(
		moved(
			moved(catalogued(model, AsyncResult.success(Array.map([later, next, manga(253.5, ['gap']), first], entry))), 1),
			1
		),
		1
	)
	assert.strictEqual(pageOf(atEnd), 3)
	const extended = manifested(atEnd, keyOf(later), answer(later))
	assert.strictEqual(pageOf(extended), 3)
	assert.deepStrictEqual(artIn(extended), ['253/1', '253/2', '254/1', '254/2', '255/1'])
})

it('rests on the place of the next chapter past the last turn, and only back leaves it', () => {
	const first = manga(253, ['253/1', '253/2'])
	const next = manga(254, ['254/1'])

	const last = moved(catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))), 1)
	assert.isTrue(Option.exists(last.reader, reader => !reader.edge))
	const edge = moved(last, 1)
	assert.isTrue(Option.exists(edge.reader, Struct.get('edge')))
	assert.strictEqual(pageOf(edge), 1)
	assert.strictEqual(moved(edge, 1), edge)
	assert.isTrue(Option.exists(moved(edge, -1).reader, reader => !reader.edge))
	assert.isTrue(Option.exists(rested(edge, 0).reader, reader => !reader.edge))
	assert.isTrue(Option.exists(moved(open(first), 1).reader, reader => !reader.edge))
})

it('turns from the place of the next chapter into its first page once its pages arrive', () => {
	const first = manga(253, ['253/1', '253/2'])
	const next = manga(254, ['254/1', '254/2'])
	const edge = moved(moved(catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))), 1), 1)
	assert.isTrue(Option.exists(edge.reader, Struct.get('edge')))
	const arrived = manifested(edge, keyOf(next), answer(next))
	const turned = rested(arrived, 2)
	assert.isTrue(Option.exists(turned.reader, reader => !reader.edge))
	assert.strictEqual(pageOf(turned), 2)
})

it('settles quick turns in either direction and ignores stale placements and impossible destinations', () => {
	const model = {...open(manga(253, ['a', 'b', 'c', 'd', 'e', 'f'])), renderer: 1}
	const swipe = {from: '0', page: 3, placed: 0, renderer: 1}
	assert.strictEqual(pageOf(settleTurn(model, {...swipe, page: 5})), 5)
	const sequence = Array.reduce([1, 2, 3, 4, 5], model, (at, page) =>
		settleTurn(at, {...swipe, from: `${Number.decrement(page)}`, page})
	)
	assert.strictEqual(pageOf(sequence), 5)
	assert.isTrue(Option.exists(sequence.reader, reader => reader.placed === 0))
	const third = settleTurn(model, swipe)
	assert.strictEqual(pageOf(third), 3)
	assert.strictEqual(pageOf(settleTurn(third, {...swipe, from: '3', page: 0})), 0)
	assert.strictEqual(settleTurn(model, {...swipe, placed: 5}), model)
	assert.strictEqual(pageOf(settleTurn(model, {...swipe, page: 99})), 0)
})

it('carries a verified run of turns to a pending chapter without saving skipped pages', () => {
	const first = manga(253, ['a', 'b', 'c', 'd'])
	const next = manga(254, ['e', 'f'])
	const model = {...catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))), renderer: 1}
	const edge = settleTurn(model, {from: '0', page: 4, placed: 0, renderer: 1})
	assert.isTrue(Option.exists(edge.reader, Struct.get('edge')))
	assert.isEmpty(visibleSaves(edge).updates)
	const arrived = rested(manifested(edge, keyOf(next), answer(next)), 4)
	assert.strictEqual(pageOf(arrived), 4)
	const loaded = visibleSaves(imageOf(arrived, {aspect: 0.7, index: 4, src: 'e'}))
	assert.isEmpty(loaded.updates)
})

it('preserves a swipe when other turns reflow and resets it when the visible spread splits', () => {
	const pages = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const
	const model = {...open(manga(253, pages)), readerSize: ReaderSize.make({height: 669, width: 951}), renderer: 1}
	function decoded(from: typeof model, index: number) {
		return reshaped(from, imageOf(from, {aspect: 1.4, index, src: pages[index] ?? ''}))
	}
	const ahead = decoded(model, 4)
	assert.isTrue(Option.exists(ahead.reader, reader => reader.placed === 0))
	const swipe = {from: '0', page: 1, placed: 0, renderer: 1}
	assert.strictEqual(pageOf(settleTurn(ahead, swipe)), 1)
	const spread = settleTurn(settleTurn(model, swipe), {...swipe, from: '1', page: 3})
	assert.strictEqual(pageOf(spread), 3)
	const behind = decoded(spread, 2)
	// The same spread moved one slot. Either page still identifies the swipe's origin.
	for (const from of ['3', '4']) {
		assert.strictEqual(pageOf(settleTurn(behind, {...swipe, from, page: 5})), 5)
	}
	const split = decoded(spread, 4)
	assert.isTrue(Option.exists(split.reader, reader => reader.placed === 1))
	assert.strictEqual(settleTurn(split, {...swipe, from: '3', page: 5}), split)
})

it('waits for a double page before the kept one, so the spread it opens on stays', () => {
	const pages = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const
	const kept = progressAt(Option.some(Position.make({done: false, page: 4})), 1)
	const model = {...open(manga(253, pages), kept), readerSize: ReaderSize.make({height: 669, width: 951})}
	function drawn(from: Model, indexes: readonly number[]) {
		return Array.reduce(indexes, from, (at, index) => {
			const image = {aspect: index === 3 ? 1.4 : 0.7, index, src: pages[index] ?? ''}
			return visibleSaves(reshaped(at, imageOf(at, image))).model
		})
	}
	assert.deepStrictEqual(heldAt(drawn(model, [4])), [3, 4])
	assert.deepStrictEqual(heldAt(drawn(model, [4, 3])), [4, 5])
	// Once it is there itself, it waits for the others a moment, no longer.
	assert.isFalse(overdue(drawn(model, [0, 1, 2, 3])))
	const late = drawn(model, [4])
	assert.isTrue(overdue(late))
	assert.isEmpty(heldAt(settled(late)))
	const known = drawn(model, [4, 3, 0, 1, 2, 5])
	assert.isEmpty(heldAt(known))
	// A page before it that failed holds nothing back, also once it loads after all.
	const failed = visibleSaves(imageOf(drawn(model, [4, 3, 0, 1, 5]), {aspect: 0, index: 2, src: 'c'})).model
	assert.isEmpty(heldAt(failed))
	assert.isEmpty(heldAt(drawn(failed, [2])))
	// Nor does the one beside it, while it is asked for again.
	const alone = visibleSaves(imageOf(drawn(model, [4, 0, 1, 2]), {aspect: 0, index: 3, src: 'd'})).model
	assert.isEmpty(heldAt(alone))
	assert.isEmpty(heldAt({...alone, failed: HashSet.empty()}))
	// Turned to later, a page still on its way shows as it loads.
	assert.isEmpty(heldAt(moved(known, 1)))
	assert.isEmpty(heldAt({...model, readerSize: ReaderSize.make({height: 678, width: 466})}))
})

it('starts the strip again at the chapter being read once one of its chapters is repaired', () => {
	const first = manga(253, ['253/1', '253/2'])
	const next = manga(254, ['254/1', '254/2'])
	const strip = manifested(
		catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))),
		keyOf(next),
		answer(next)
	)
	const onNext = imageOf(moved(moved(moved(strip, 1), 1), 1), {aspect: 0.7, index: 3, src: '254/2'})
	const manifest = answer(ReadingChapter.make(Struct.assign(first, {pages: ['253/new-1'] as const})))
	assert.strictEqual(repaired(onNext, answer(next)), onNext)
	const refreshed = repaired(manifested(onNext, keyOf(first), manifest), manifest)
	assert.deepStrictEqual(artIn(refreshed), ['254/1', '254/2'])
	assert.strictEqual(pageOf(refreshed), 1)
	const shorter = repaired(onNext, answer(manga(254, ['254/new-1'])))
	assert.deepStrictEqual(artIn(shorter), ['254/new-1'])
	assert.strictEqual(pageOf(shorter), 0)
	// The page being read is saved once its new art is there, and what was only finished on the way stays so.
	const drawn = visibleSaves(imageOf(shorter, {aspect: 0.7, index: 0, src: '254/new-1'}))
	assert.deepInclude(drawn.updates, turnSave(0, 0, keyOf(next), 1))
	assert.isEmpty(visibleSaves(shorter).updates)
	const ahead = repaired(strip, answer(manga(254, ['254/new-1'])))
	assert.deepStrictEqual(artIn(ahead), ['253/1', '253/2', '254/new-1'])
	assert.strictEqual(pageOf(ahead), 0)
})

it('keeps the artwork on catalogue failure and discards it on denial', () => {
	const first = manga(253, ['253/1', '253/2'])
	const model = open(first)
	const outage = catalogued(
		model,
		AsyncResult.failure(Cause.fail(ChaptersError.make({message: 'Catalogue unavailable'})))
	)
	assert.strictEqual(outage.reader, model.reader)
	assert.deepStrictEqual(artIn(outage), Array.fromIterable(first.pages))

	const refused = catalogued(
		outage,
		AsyncResult.failure(Cause.fail(AuthError.make({message: 'Refused', reason: 'Refused'})))
	)
	assert.deepStrictEqual(refused.reader, readerFor(refused.route))
	assert.isEmpty(artIn(refused))
	assert.isUndefined(pageOf(refused))
})

it('asks again for every picture that failed once the catalogue streams again', () => {
	const first = manga(253, ['253/1'])
	const listed = AsyncResult.success([entry(first)], {waiting: true})
	const live = {...catalogued(open(first), listed), failed: HashSet.make('253/1')}
	// A list that streams on leaves a broken picture out.
	assert.deepStrictEqual(catalogued(live, AsyncResult.success([entry(first)], {waiting: true})).failed, live.failed)
	const lost = catalogued(live, AsyncResult.failure(Cause.fail(ChaptersError.make({message: 'Unavailable'}))))
	assert.deepStrictEqual(lost.failed, live.failed)
	// Asked anew, it shows its list again before the server answered.
	const asked = catalogued(lost, AsyncResult.success([entry(first)]))
	assert.deepStrictEqual(asked.failed, live.failed)
	assert.isTrue(HashSet.isEmpty(catalogued(asked, listed).failed))
})

function waitingOf(model: Model) {
	return chaptersScreen(model, DateTime.makeUnsafe(0)).waiting
}

it('holds the list until the reading places are in, as they decide what is pinned and what is new', () => {
	const first = manga(253, ['253/1'])
	const listed = catalogued(open(first), AsyncResult.success([entry(first)]))
	assert.isTrue(waitingOf({...listed, progress: AsyncResult.initial()}))
	assert.isFalse(waitingOf({...listed, progress: progressAt(Option.none(), 1)}))
	assert.isFalse(
		waitingOf({...listed, progress: AsyncResult.failure(Cause.fail(ChaptersError.make({message: 'Unavailable'})))})
	)
})

it('keeps the saved place until visible art loads, and disregards a late load after turning away', () => {
	const movedToFailure = imageOf(
		moved(imageOf(open(manga(253, ['253/1', '253/2', '253/3'])), {aspect: 0.7, index: 0, src: '253/1'}), 1),
		{aspect: 0, index: 1, src: '253/2'}
	)
	assert.isEmpty(visibleSaves(movedToFailure).updates)
	assert.strictEqual(pageOf(movedToFailure), 1)
	const next = imageOf(moved(movedToFailure, 1), {aspect: 0.7, index: 1, src: '253/2'})
	assert.isEmpty(visibleSaves(next).updates)
	const ready = visibleSaves(imageOf(next, {aspect: 0.7, index: 2, src: '253/3'}))
	assert.deepStrictEqual(ready.updates, [turnSave(0, 2)])
	assert.isEmpty(visibleSaves(ready.model).updates)
})

it('reads on past a page that is gone, as this device or the server heard, and saves the turn to it', () => {
	const chapter = manga(253, ['253/1', '253/2', '253/3'])
	const known = {...open(chapter), gone: HashSet.make('253/2')}
	const listed = {
		...open(chapter),
		library: indexLibrary([ChapterEntry.make(Struct.assign(entry(chapter), {gone: ['253/2']}))])
	}
	for (const model of [known, listed]) {
		const saved = visibleSaves(moved(imageOf(model, {aspect: 0.7, index: 0, src: '253/1'}), 1))
		assert.deepStrictEqual(saved.updates, [turnSave(0, 1)])
		assert.deepStrictEqual(
			pipe(
				chaptersScreen(saved.model, DateTime.makeUnsafe(0)).turns,
				Array.flatMap(Struct.get('pages')),
				Array.map(Struct.get('gone'))
			),
			[false, true, false]
		)
	}
})

function firstPage(model: Model) {
	return chaptersScreen(model, DateTime.makeUnsafe(0)).turns[0]?.pages[0]
}

it('marks a page drawn once its art loads and undrawn again when it fails', () => {
	const model = open(manga(253, ['253/1', '253/2', '253/3']))
	assert.isFalse(firstPage(model)?.drawn)
	const drawn = imageOf(model, {aspect: 0.7, index: 0, src: '253/1'})
	assert.isTrue(firstPage(drawn)?.drawn)
	const failed = imageOf(drawn, {aspect: 0, index: 0, src: '253/1'})
	assert.isFalse(firstPage(failed)?.drawn)
	assert.isTrue(firstPage(failed)?.failed)
})

it('borrows the loaded half’s shape but waits for both pages before saving the last page of a closing spread', () => {
	const one = imageOf(
		moved(
			{...open(manga(253, ['253/1', '253/2', '253/3'])), readerSize: ReaderSize.make({height: 669, width: 951})},
			1
		),
		{aspect: 0.62, index: 2, src: '253/3'}
	)
	const screen = chaptersScreen(one, DateTime.makeUnsafe(0))
	const pages = screen.turns[1]?.pages ?? []
	assert.deepStrictEqual(
		Array.map(pages, page => [page.side, page.aspect, page.drawn]),
		[
			['right', 0.62, false],
			['left', 0.62, true]
		]
	)
	assert.isEmpty(visibleSaves(one).updates)
	assert.strictEqual(pageOf(one), 1)
	assert.deepStrictEqual(visibleSaves(imageOf(one, {aspect: 0.71, index: 1, src: '253/2'})).updates, [turnSave(0, 2)])
	// A wide last page that came first leaves the page before it on screen, and the chapter unfinished.
	const split = imageOf(one, {aspect: 1.4, index: 2, src: '253/3'})
	assert.isEmpty(visibleSaves(split).updates)
	assert.deepStrictEqual(visibleSaves(imageOf(split, {aspect: 0.71, index: 1, src: '253/2'})).updates, [turnSave(0, 1)])
})

it('bases the next turn on remote progress without rebasing a turn waiting for its art', () => {
	const model = open(manga(253, ['253/1', '253/2', '253/3']))
	const turning = moved(model, 1)

	const progress = progressAt(Option.some(Position.make({done: true, page: 2})), 2)
	const ready = {aspect: 0.7, index: 1, src: '253/2'}
	assert.deepStrictEqual(visibleSaves(imageOf({...turning, progress}, ready)).updates, [turnSave(0, 1)])
	assert.strictEqual(chaptersScreen({...model, progress}, DateTime.makeUnsafe(0)).turns[0]?.pages[0]?.src, '253/1')
	assert.deepStrictEqual(visibleSaves(imageOf(moved({...model, progress}, 1), ready)).updates, [turnSave(2, 1)])
})

it('uses the live place for fresh turns without jumping the open reader', () => {
	const chapter = manga(253, ['253/1', '253/2', '253/3'])
	const key = keyOf(chapter)
	const model = {
		...open(chapter, progressAt(Option.some(Position.make({done: false, page: 1})), 1)),
		progress: progressAt(Option.some(Position.make({done: false, page: 0})), 2)
	}
	assert.strictEqual(pageOf(model), 1)
	assert.strictEqual(pageOf(manifested({...model, reader: readerFor(model.route)}, key, answer(chapter))), 0)
	assert.deepStrictEqual(visibleSaves(imageOf(moved(model, 1), {aspect: 0.7, index: 2, src: '253/3'})).updates, [
		turnSave(2, 2)
	])
})

it('settles swipes across chapters and discards stale rests after folding or reopening', () => {
	const first = manga(253, ['a', 'b'])
	const next = manga(254, ['c', 'd'])
	const initial = {
		...manifested(
			catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))),
			keyOf(next),
			answer(next)
		),
		native: true,
		renderer: 3
	}
	const preloaded = imageOf(initial, {aspect: 0.7, index: 2, src: 'c'})
	assert.isEmpty(visibleSaves(preloaded).updates)
	const shown = visibleSaves(imageOf(preloaded, {aspect: 0.7, index: 0, src: 'a'}))
	const forward = {from: '0', page: 1, placed: 0, renderer: 3}
	// A run of turns past the end enters the next chapter where opening it would, and saves nothing of it.
	const run = settleTurn(shown.model, {...forward, page: 3})
	assert.strictEqual(pageOf(run), 2)
	assert.isTrue(Option.exists(run.reader, reader => reader.placed === 1))
	assert.isEmpty(visibleSaves(run).updates)
	const broken = imageOf(shown.model, {aspect: 0, index: 1, src: 'b'})
	const jumped = settleTurn(broken, {...forward, page: 2})
	assert.isEmpty(visibleSaves(jumped).updates)
	const last = settleTurn(shown.model, forward)
	assert.strictEqual(pageOf(last), 1)
	const repeated = settleTurn(last, forward)
	assert.strictEqual(pageOf(repeated), 1)
	assert.isTrue(Option.exists(repeated.reader, reader => reader.placed === 1))
	const crossed = settleTurn(last, {...forward, from: '1', page: 2})
	assert.strictEqual(pageOf(crossed), 2)
	assert.isEmpty(visibleSaves(crossed).updates)
	const begun = imageOf(settleTurn(crossed, {...forward, from: '2', page: 3}), {aspect: 0.7, index: 3, src: 'd'})
	assert.deepStrictEqual(
		Array.map(visibleSaves(begun).updates, turn => [turn.key, turn.page]),
		[[keyOf(next), 1]]
	)
	// Back over the border, a run of turns enters it at its first page again.
	const returned = settleTurn(crossed, {...forward, from: '2', page: 1})
	assert.strictEqual(pageOf(settleTurn(returned, {...forward, from: '1', page: 3})), 2)
	const folded = replaced({...crossed, readerSize: ReaderSize.make({height: 678, width: 466})})
	const back = {...forward, from: '2'}
	assert.strictEqual(settleTurn(folded, back), folded)
	assert.strictEqual(settleTurn(folded, {...back, placed: 1, renderer: 2}), folded)
	assert.strictEqual(pageOf(settleTurn(folded, {...back, placed: 1})), 1)
})

it('finishes a chapter of one page by turning on from it', () => {
	const first = manga(253, ['a'])
	const next = manga(254, ['c', 'd'])
	const listed = catalogued(open(first), AsyncResult.success(Array.map([next, first], entry)))
	const loaded = imageOf(manifested(listed, keyOf(next), answer(next)), {aspect: 0.7, index: 0, src: 'a'})
	assert.deepStrictEqual(
		Array.map(visibleSaves(moved(loaded, 1)).updates, turn => [turn.key, turn.finish]),
		[[keyOf(first), true]]
	)
})

it('turns on into a part read chapter at its kept place once, and page by page from then on', () => {
	const first = manga(253, ['a', 'b'])
	const next = manga(254, ['c', 'd', 'e', 'f', 'g'])
	const key = keyOf(next)
	const spread = ReaderSize.make({height: 669, width: 951})
	function ahead(reading: Option.Option<Position>, over: Partial<Model> = {}) {
		const listed = catalogued(open(first), AsyncResult.success(Array.map([next, first], entry)))
		const progress = progressAt(reading, 1, key)
		return moved(manifested({...listed, progress, ...over}, key, answer(next)), 1)
	}
	const kept = Option.some(Position.make({done: false, page: 3}))
	const waiting = ahead(kept)
	// The page that slides in is the kept one.
	assert.deepStrictEqual(turnsIn(waiting), ['0', '1', '5', '6'])
	const entered = moved(waiting, 1)
	assert.strictEqual(pageOf(entered), 5)
	assert.deepStrictEqual(turnsIn(entered), ['0', '1', '2', '3', '4', '5', '6'])
	assert.isEmpty(visibleSaves(imageOf(entered, {aspect: 0.7, index: 5, src: 'f'})).updates)
	const returned = Array.reduce([-1, -1, -1, -1], entered, moved)
	assert.strictEqual(pageOf(returned), 1)
	assert.strictEqual(pageOf(moved(returned, 1)), 2)

	// Swiped back before the pager holds the pages in front, the chapter before stays and turning on enters the kept place again.
	const phone = {...entered, native: true, renderer: 1}
	const reversed = settleTurn(phone, {from: '5', page: 1, placed: Option.getOrThrow(phone.reader).placed, renderer: 1})
	assert.strictEqual(pageOf(reversed), 1)
	assert.strictEqual(pageOf(moved(reversed, 1)), 5)
	// The place moved on elsewhere while the chapter waited.
	const elsewhere = progressAt(Option.some(Position.make({done: false, page: 1})), 2, key)
	assert.strictEqual(pageOf(moved({...waiting, progress: elsewhere}, 1)), 3)

	// Half of a spread is kept as that half.
	assert.strictEqual(pageOf(moved(ahead(kept, {readerSize: spread}), 1)), 5)
	for (const reading of [Option.none(), Option.some(Position.make({done: true, page: 4}))]) {
		assert.strictEqual(pageOf(moved(ahead(reading), 1)), 2)
	}

	// A place kept offline counts, and so does a chapter whose pages arrive while the reader waits for them.
	const edge = {
		...moved(moved(catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))), 1), 1),
		progress: progressAt(Option.some(Position.make({done: false, page: 2})), 1, key)
	}
	const arrived = {...rested(manifested(edge, key, answer(next)), 2), native: true, renderer: 1}
	assert.strictEqual(pageOf(arrived), 4)
	// A swipe back that began while it waited still counts.
	assert.strictEqual(
		pageOf(settleTurn(arrived, {from: '2', page: 1, placed: Option.getOrThrow(arrived.reader).placed, renderer: 1})),
		1
	)
})

it('moves the address to the chapter being read without opening the reader again, and opens it for any other change', () => {
	const chapters = [manga(254, ['254/1', '254/2']), manga(253, ['253/1'])]
	const listed = catalogued(empty(), AsyncResult.success(Array.map(chapters, entry)))
	const first = manifested(listed, TARGET_ID, answer(manga(253, ['253/1'])))
	const next = keyOf(manga(254, ['254/1']))
	const joined = manifested(first, next, answer(manga(254, ['254/1', '254/2'])))
	assert.isUndefined(chapterToFollow(joined))
	const turned = moved(joined, 1)
	assert.deepStrictEqual(chapterToFollow(turned), next)
	const moving = {
		...turned,
		reader: Option.map(turned.reader, reader => ReadingState.make(Struct.assign(reader, {following: [next.number]})))
	}
	assert.isUndefined(chapterToFollow(moving))
	const route = OpmRoute.Library({
		params: {},
		search: {chapter: Option.some(next.number), series: Option.some('manga')}
	})
	const answered = {...moving, reader: followed(moving, route), route}
	assert.deepStrictEqual(artIn(answered), ['253/1', '254/1', '254/2'])
	assert.strictEqual(pageOf(answered), 1)
	assert.strictEqual(chaptersScreen(answered, DateTime.makeUnsafe(0)).reader?.id, 'manga:253')
	assert.isUndefined(chapterToFollow(answered))
	// The same address again was not asked for by the reader.
	assert.deepStrictEqual(followed(answered, route), Option.none())
})

it('opens the chapter being read again when the reader starts over, not the one it was opened on', () => {
	const read = manga(253, ['253/1'])
	const next = manga(254, ['254/1', '254/2'])
	const listed = catalogued(empty(), AsyncResult.success(Array.map([next, read], entry)))

	const turned = moved(manifested(manifested(listed, TARGET_ID, answer(read)), keyOf(next), answer(next)), 1)
	const again = forgetChapters(turned)
	assert.deepStrictEqual(artIn(again), [])
	assert.deepStrictEqual(artIn(manifested(again, keyOf(next), answer(next))), ['254/1', '254/2'])
})
