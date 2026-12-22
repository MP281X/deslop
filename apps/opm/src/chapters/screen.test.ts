import {assert, it} from '@effect/vitest'

import {Predicate, Struct, Array, Cause, DateTime, HashMap, HashSet, Number, Option, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {
	ChapterEntry,
	ProgressPoint,
	ProgressVersion,
	ReadingChapter,
	ChapterIdentity,
	ChapterNumber,
	ChaptersError,
	Manifest,
	Position,
	ReadingIntent,
	keyOf
} from './contract.ts'
import {
	ReaderSize,
	ReadingState,
	catalogued,
	chapterToFollow,
	followed,
	forgetChapters,
	manifested,
	readerFor,
	refreshArt,
	revisedArt
} from './screen.ts'
import type {ChaptersModel} from './screen.ts'
import {Place, Progress, PlannedSave, PlaceState} from './shared.ts'

import {OpmRoute, emptyLibrary} from '#library/screen.ts'
import {
	chaptersScreen,
	imageOf,
	replaced,
	reshaped,
	rested,
	settleTurn,
	spreadFrame,
	visibleSaves
} from '#reader/screen.ts'

const TARGET = ChapterIdentity.make({number: ChapterNumber.make(253), series: 'manga'})

function manga(number: number, pages: Array.NonEmptyReadonlyArray<string>) {
	return ReadingChapter.make({
		base: ProgressVersion.make({epoch: 'server', version: 0}),
		number: ChapterNumber.make(number),
		pages,
		reading: Option.none(),
		series: 'manga'
	}) satisfies ReadingChapter
}

const TARGET_ID = keyOf(TARGET)

function turnSave(version: number, page: number, epoch = 'server', pages = 3) {
	return PlannedSave.make({
		base: ProgressVersion.make({epoch, version}),
		intent: ReadingIntent.cases.Turn.make({chapter: TARGET_ID, page}),
		pages,
		seen: Option.none()
	})
}

function progressAt(reading: Option.Option<Position>, version: number, epoch = 'server') {
	const key = keyOf(TARGET)
	return AsyncResult.success(
		Progress.make({epoch, positions: HashMap.make([key, ProgressPoint.make({key, reading, version})]), version})
	)
}

function entry(chapter: ReadingChapter) {
	return ChapterEntry.make(
		Struct.assign(chapter, {
			cover: Option.some(chapter.pages[0]),
			pageCount: chapter.pages.length,
			postedAt: Option.none(),
			title: ''
		})
	) satisfies ChapterEntry
}

function answer(chapter: ReadingChapter) {
	return AsyncResult.success(Manifest.cases.Selected.make({chapter, key: keyOf(chapter), revision: Option.none()}))
}

function empty() {
	const route = OpmRoute.Library({params: {}, search: {chapter: Option.some(TARGET.number)}})
	return {
		catalogue: AsyncResult.initial(),
		failed: HashSet.empty(),
		library: emptyLibrary,
		loaded: HashSet.empty(),
		manifest: AsyncResult.initial(),
		native: false,
		nextManifest: AsyncResult.initial(),
		places: HashMap.empty(),
		progress: AsyncResult.initial(),
		reader: readerFor(route),
		readerSize: ReaderSize.make({height: 951, width: 669}),
		readerVisit: 0,
		route,
		shapes: HashMap.empty(),
		widePages: HashSet.empty()
	} satisfies ChaptersModel
}

function open(chapter: ReadingChapter) {
	return manifested<ChaptersModel>(empty(), keyOf(chapter), answer(chapter))
}

function artIn(model: ChaptersModel) {
	return pipe(
		model.reader,
		Option.match({onNone: () => [], onSome: reader => reader.strip}),
		Array.flatMap(Struct.get('pages'))
	)
}

function pageOf(model: ChaptersModel) {
	return Option.getOrUndefined(Option.flatMap(model.reader, Struct.get('page')))
}

function turnsIn(model: ChaptersModel) {
	return Array.map(chaptersScreen(model, DateTime.makeUnsafe(0), {viewer: true}).turns, Struct.get('key'))
}

function moved(model: ChaptersModel, direction: number) {
	const screen = chaptersScreen(model, DateTime.makeUnsafe(0), {viewer: true})
	const keys = [...Array.map(screen.turns, Struct.get('key')), ...Array.fromNullishOr(screen.edge?.key)]

	const target =
		keys[Option.getOrThrow(Array.findFirstIndex(keys, key => key === screen.reader?.selection)) + direction]
	if (Predicate.isUndefined(target)) return model
	return rested(model, Option.getOrThrow(Number.parse(target)))
}

it('opens straight from its manifest and only takes a revision the next time it opens', () => {
	const first = ReadingChapter.make(
		Struct.assign(manga(253, ['253/1', '253/2', '253/3']), {
			reading: Option.some(Position.make({done: false, page: 2}))
		})
	)
	const shortened = ReadingChapter.make(Struct.assign(first, {pages: ['253/new-1'] as const}))
	const model = open(first)
	assert.strictEqual(pageOf(model), 2)
	assert.strictEqual(manifested(model, keyOf(first), answer(shortened)).reader, model.reader)
	assert.deepStrictEqual(artIn(open(shortened)), ['253/new-1'])
	assert.strictEqual(pageOf(open(shortened)), 0)
})

it('counts page 1 of an unread chapter opened from the saved copy on the iPhone, never on the web', () => {
	const chapter = manga(253, ['253/1', '253/2', '253/3'])
	const outOfReach = AsyncResult.failureWithPrevious(Cause.fail(ChaptersError.make({message: 'Out of reach'})), {
		previous: Option.some(answer(chapter))
	})
	const art = {aspect: 0.7, index: 0, src: '253/1'}
	function savesOn(on: Partial<ChaptersModel>) {
		return visibleSaves(imageOf(manifested<ChaptersModel>({...empty(), ...on}, keyOf(chapter), outOfReach), art))
			.updates
	}
	assert.deepStrictEqual(savesOn({native: true}), [turnSave(0, 0)])
	assert.deepStrictEqual(savesOn({native: false}), [])
	// The saved page list can be from before a restart that the saved progress is from after.
	assert.deepStrictEqual(savesOn({native: true, progress: progressAt(Option.none(), 1, 'restarted')}), [
		turnSave(1, 0, 'restarted')
	])
	assert.deepStrictEqual(
		savesOn({native: true, progress: progressAt(Option.some(Position.make({done: false, page: 2})), 1, 'restarted')}),
		[]
	)
})

it('extends an open strip when an adjacent manifest arrives but never fills a gap inside it', () => {
	const first = manga(253, ['253/1', '253/2'])
	const next = manga(254, ['254/1', '254/2'])
	const later = manga(255, ['255/1'])

	const model = manifested(
		catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))),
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

it('takes a rest more than one turn away, or on the next chapter from the middle of this one, for the pager losing its place', () => {
	const first = manga(253, ['253/1', '253/2', '253/3', '253/4'])
	const next = manga(254, ['254/1', '254/2'])
	const model = manifested(
		catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))),
		keyOf(next),
		answer(next)
	)
	for (const page of [3, 4, 5]) {
		const lost = rested(model, page)
		assert.strictEqual(pageOf(lost), 0)
		assert.isTrue(Option.exists(lost.reader, reader => reader.placed === 1))
		assert.isEmpty(visibleSaves(lost).updates)
	}
	const turned = rested(model, 1)
	assert.strictEqual(pageOf(turned), 1)
	assert.isTrue(Option.exists(turned.reader, reader => reader.placed === 0))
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
	assert.deepStrictEqual(
		Array.map(loaded.updates, save => save.intent.chapter.number),
		[254]
	)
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
		assert.strictEqual(pageOf(settleTurn(behind, {...swipe, from, page: 5})), 6)
	}
	const split = decoded(spread, 4)
	assert.isTrue(Option.exists(split.reader, reader => reader.placed === 1))
	assert.strictEqual(settleTurn(split, {...swipe, from: '3', page: 5}), split)
})

it('replaces revised native art without moving the open chapter or keeping its loaded flags', () => {
	const first = manga(253, ['253/1', '253/2'])
	const next = manga(254, ['254/1', '254/2'])
	const strip = manifested(
		catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))),
		keyOf(next),
		answer(next)
	)
	const onNext = imageOf(moved(moved(moved(strip, 1), 1), 1), {aspect: 0.7, index: 3, src: '254/2'})
	const manifest = answer(ReadingChapter.make(Struct.assign(first, {pages: ['253/new-1'] as const})))
	assert.isTrue(revisedArt(onNext.manifest, manifest))
	const refreshed = refreshArt(manifested(onNext, keyOf(first), manifest))
	assert.deepStrictEqual(artIn(refreshed), ['253/new-1', '254/1', '254/2'])
	assert.strictEqual(pageOf(refreshed), 2)
	assert.isFalse(visibleSaves(refreshed).ready)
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
		AsyncResult.failure(Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})})))
	)
	assert.deepStrictEqual(refused.reader, readerFor(refused.route))
	assert.isEmpty(artIn(refused))
	assert.isUndefined(pageOf(refused))
})

it('asks again for every picture that failed once the catalogue streams again', () => {
	const first = manga(253, ['253/1'])
	const listed = AsyncResult.success([entry(first)])
	const live = {...catalogued(open(first), listed), failed: HashSet.make('253/1')}
	// A list that streams on leaves a broken picture out.
	assert.deepStrictEqual(catalogued(live, AsyncResult.success([entry(first)])).failed, live.failed)
	const lost = catalogued(live, AsyncResult.failure(Cause.fail(ChaptersError.make({message: 'Unavailable'}))))
	assert.deepStrictEqual(lost.failed, live.failed)
	assert.isTrue(HashSet.isEmpty(catalogued(lost, listed).failed))
})

function waitingOf(model: ChaptersModel) {
	return chaptersScreen(model, DateTime.makeUnsafe(0), {viewer: true}).waiting
}

it('holds the list until the reading places are in, as they decide what is pinned and what is new', () => {
	const first = manga(253, ['253/1'])
	const listed = catalogued(open(first), AsyncResult.success([entry(first)]))
	assert.isTrue(waitingOf(listed))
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

function firstPage(model: ChaptersModel) {
	return chaptersScreen(model, DateTime.makeUnsafe(0), {viewer: true}).turns[0]?.pages[0]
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

it('borrows the loaded half’s shape but waits for both pages before saving a closing spread', () => {
	const one = imageOf(
		moved(
			{...open(manga(253, ['253/1', '253/2', '253/3'])), readerSize: ReaderSize.make({height: 669, width: 951})},
			1
		),
		{aspect: 0.62, index: 2, src: '253/3'}
	)
	const screen = chaptersScreen(one, DateTime.makeUnsafe(0), {viewer: true})
	const pages = screen.turns[1]?.pages ?? []
	assert.deepStrictEqual(
		Array.map(pages, page => [page.side, page.aspect, page.drawn]),
		[
			['right', 0.62, false],
			['left', 0.62, true]
		]
	)
	const frame = spreadFrame(pages, one.readerSize)
	assert.isDefined(frame)
	assert.strictEqual(frame.left.left + frame.left.width, frame.right.left)
	assert.strictEqual(frame.left.height, frame.right.height)
	assert.isEmpty(visibleSaves(one).updates)
	assert.strictEqual(pageOf(one), 2)
	assert.deepStrictEqual(visibleSaves(imageOf(one, {aspect: 0.71, index: 1, src: '253/2'})).updates, [turnSave(0, 2)])
})

it('opens at the newer saved place when a delayed manifest was sampled before the progress update', () => {
	const chapter = manga(253, ['253/1', '253/2', '253/3'])
	const key = keyOf(chapter)
	const old = Struct.assign(TARGET, {done: false, page: 1})
	const opened = manifested<ChaptersModel>(
		{
			...empty(),
			places: HashMap.make([
				key,
				Place.make(
					Struct.assign(turnSave(0, old.page), {
						readerVisit: 0,
						sequence: 1,
						state: PlaceState.cases.Saved.make({at: ProgressVersion.make({epoch: 'server', version: 1})})
					})
				)
			]),
			progress: progressAt(Option.some(Position.make({done: false, page: 2})), 2)
		},
		key,
		answer(chapter)
	)
	assert.strictEqual(pageOf(opened), 2)
	assert.deepStrictEqual(
		pipe(
			opened.reader,
			Option.flatMap(reader => Array.head(reader.strip)),
			Option.map(Struct.get('base'))
		),
		Option.some(ProgressVersion.make({epoch: 'server', version: 2}))
	)
	assert.strictEqual(
		pipe(
			chaptersScreen(opened, DateTime.makeUnsafe(0), {viewer: true}).turns,
			Array.flatMap(Struct.get('pages')),
			Array.findFirst(Struct.get('visible')),
			Option.map(Struct.get('src')),
			Option.getOrUndefined
		),
		'253/3'
	)
})

it('bases the next turn on remote progress without rebasing a turn waiting for its art', () => {
	const model = open(manga(253, ['253/1', '253/2', '253/3']))
	const turning = moved(model, 1)
	const remote = Option.some(Position.make({done: true, page: 2}))
	const progress = progressAt(remote, 2)
	const ready = {aspect: 0.7, index: 1, src: '253/2'}
	assert.deepStrictEqual(visibleSaves(imageOf({...turning, progress}, ready)).updates, [turnSave(0, 1)])
	assert.strictEqual(
		chaptersScreen({...model, progress}, DateTime.makeUnsafe(0), {viewer: true}).turns[0]?.pages[0]?.src,
		'253/1'
	)
	assert.deepStrictEqual(visibleSaves(imageOf(moved({...model, progress}, 1), ready)).updates, [
		PlannedSave.make(Struct.assign(turnSave(2, 1), {seen: remote}))
	])
})

it('uses the restarted server’s witness without reopening the art', () => {
	const progress = AsyncResult.success(Progress.make({epoch: 'restarted', positions: HashMap.empty(), version: 0}))
	const model = {...open(manga(253, ['253/1', '253/2', '253/3'])), progress}
	assert.strictEqual(pageOf(model), 0)
	assert.deepStrictEqual(visibleSaves(imageOf(moved(model, 1), {aspect: 0.7, index: 1, src: '253/2'})).updates, [
		turnSave(0, 1, 'restarted')
	])
})

it('shows a rejected turn only in the reader visit that sent it', () => {
	const chapter = manga(253, ['253/1', '253/2', '253/3'])
	const model = open(chapter)
	const problem = 'The saved position changed before this turn could be saved.'
	const places = HashMap.make([
		keyOf(chapter),
		Place.make(
			Struct.assign(turnSave(0, 1), {readerVisit: 0, sequence: 1, state: PlaceState.cases.Stale.make({problem})})
		)
	])
	const now = DateTime.makeUnsafe(0)
	const other = ReadingChapter.make(Struct.assign(chapter, {series: 'webcomic' as const}))
	const selected = catalogued({...model, places}, AsyncResult.success([entry(chapter), entry(other)]))
	const screen = chaptersScreen(selected, now, {viewer: true})
	assert.strictEqual(screen.section, 'chapters')
	assert.strictEqual(screen.saveProblem, problem)
	assert.isUndefined(chaptersScreen({...model, places, readerVisit: 1}, now, {viewer: true}).saveProblem)
})

it('uses a committed Unread for fresh turns without jumping the open reader', () => {
	const chapter = ReadingChapter.make(
		Struct.assign(manga(253, ['253/1', '253/2', '253/3']), {
			base: ProgressVersion.make({epoch: 'server', version: 1}),
			reading: Option.some(Position.make({done: true, page: 2}))
		})
	)
	const key = keyOf(chapter)
	const model = {...open(chapter), progress: progressAt(Option.none(), 2)}
	assert.strictEqual(pageOf(model), 2)
	assert.strictEqual(pageOf(manifested({...model, reader: readerFor(model.route)}, key, answer(chapter))), 0)
	assert.deepStrictEqual(visibleSaves(imageOf(moved(model, -1), {aspect: 0.7, index: 1, src: '253/2'})).updates, [
		turnSave(2, 1)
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
	const opened = visibleSaves(imageOf(preloaded, {aspect: 0.7, index: 0, src: 'a'}))
	assert.deepStrictEqual(Array.map(opened.updates, Struct.get('intent')), [
		ReadingIntent.cases.Turn.make({chapter: TARGET_ID, page: 0})
	])
	const forward = {from: '0', page: 1, placed: 0, renderer: 3}
	const skipped = settleTurn(opened.model, {...forward, page: 3})
	assert.strictEqual(pageOf(skipped), 3)
	assert.deepStrictEqual(
		Array.map(visibleSaves(imageOf(skipped, {aspect: 0.7, index: 3, src: 'd'})).updates, Struct.get('intent')),
		[ReadingIntent.cases.Turn.make({chapter: keyOf(next), page: 1})]
	)
	const broken = imageOf(opened.model, {aspect: 0, index: 1, src: 'b'})
	const jumped = settleTurn(broken, {...forward, page: 2})
	assert.deepStrictEqual(
		Array.map(visibleSaves(jumped).updates, save => save.intent._tag),
		['Turn']
	)
	const last = settleTurn(opened.model, forward)
	assert.strictEqual(pageOf(last), 1)
	const repeated = settleTurn(last, forward)
	assert.strictEqual(pageOf(repeated), 1)
	assert.isTrue(Option.exists(repeated.reader, reader => reader.placed === 1))
	const crossed = settleTurn(last, {...forward, from: '1', page: 2})
	assert.strictEqual(pageOf(crossed), 2)
	assert.deepStrictEqual(Array.map(visibleSaves(crossed).updates, Struct.get('intent')), [
		ReadingIntent.cases.Turn.make({
			chapter: ChapterIdentity.make({number: ChapterNumber.make(254), series: 'manga'}),
			page: 0
		})
	])
	const folded = replaced({...crossed, readerSize: ReaderSize.make({height: 678, width: 466})})
	const back = {...forward, from: '2'}
	assert.strictEqual(settleTurn(folded, back), folded)
	assert.strictEqual(settleTurn(folded, {...back, placed: 1, renderer: 2}), folded)
	assert.strictEqual(pageOf(settleTurn(folded, {...back, placed: 1})), 1)
	const repaired = refreshArt(crossed, answer(manga(254, ['new'])))
	assert.strictEqual(pageOf(repaired), 2)
	assert.deepStrictEqual(artIn(repaired), ['a', 'b', 'new'])
})

it('turns on into a part read chapter at its kept place once, and page by page from then on', () => {
	const first = manga(253, ['a', 'b'])
	const next = manga(254, ['c', 'd', 'e', 'f', 'g'])
	const key = keyOf(next)
	const spread = ReaderSize.make({height: 669, width: 951})
	function ahead(reading: Option.Option<Position>, over: Partial<ChaptersModel> = {}) {
		const listed = catalogued(open(first), AsyncResult.success(Array.map([next, first], entry)))
		const progress = AsyncResult.success(
			Progress.make({
				epoch: 'server',
				positions: HashMap.make([key, ProgressPoint.make({key, reading, version: 1})]),
				version: 1
			})
		)
		return moved(manifested({...listed, progress, ...over}, key, answer(next)), 1)
	}
	const kept = Option.some(Position.make({done: false, page: 3}))
	const waiting = ahead(kept)
	// The page that slides in is the kept one.
	assert.deepStrictEqual(turnsIn(waiting), ['0', '1', '5', '6'])
	const entered = moved(waiting, 1)
	assert.strictEqual(pageOf(entered), 5)
	assert.deepStrictEqual(turnsIn(entered), ['0', '1', '2', '3', '4', '5', '6'])
	assert.deepStrictEqual(
		Array.map(visibleSaves(imageOf(entered, {aspect: 0.7, index: 5, src: 'f'})).updates, Struct.get('intent')),
		[ReadingIntent.cases.Turn.make({chapter: key, page: 3})]
	)
	const returned = Array.reduce([-1, -1, -1, -1], entered, moved)
	assert.strictEqual(pageOf(returned), 1)
	assert.strictEqual(pageOf(moved(returned, 1)), 2)

	// Swiped back before the pager holds the pages in front, the chapter before stays and turning on enters the kept place again.
	const phone = {...entered, native: true, renderer: 1}
	const reversed = settleTurn(phone, {from: '5', page: 1, placed: Option.getOrThrow(phone.reader).placed, renderer: 1})
	assert.strictEqual(pageOf(reversed), 1)
	assert.strictEqual(pageOf(moved(reversed, 1)), 5)
	// The place moved on elsewhere while the chapter waited, over a restart of the server too.
	const restarted = ReadingChapter.make(
		Struct.assign(next, {
			base: ProgressVersion.make({epoch: 'restarted', version: 0}),
			reading: Option.some(Position.make({done: false, page: 1}))
		})
	)
	assert.strictEqual(pageOf(moved(manifested(waiting, key, answer(restarted)), 1)), 3)

	// Half of a spread is kept as that half.
	assert.strictEqual(pageOf(moved(ahead(kept, {readerSize: spread}), 1)), 5)
	for (const reading of [Option.none(), Option.some(Position.make({done: true, page: 4}))]) {
		assert.strictEqual(pageOf(moved(ahead(reading), 1)), 2)
	}

	// A place kept offline counts, and so does a chapter whose pages arrive while the reader waits for them.
	const edge = {
		...moved(moved(catalogued(open(first), AsyncResult.success(Array.map([next, first], entry))), 1), 1),
		places: HashMap.make([
			key,
			Place.make({
				base: next.base,
				intent: ReadingIntent.cases.Turn.make({chapter: key, page: 2}),
				pages: 5,
				readerVisit: 0,
				sequence: 1,
				state: PlaceState.cases.Saving.make({})
			})
		])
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
	const listed = catalogued<ChaptersModel>(empty(), AsyncResult.success(Array.map(chapters, entry)))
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
	assert.strictEqual(chaptersScreen(answered, DateTime.makeUnsafe(0), {viewer: true}).reader?.id, 'manga:253')
	assert.isUndefined(chapterToFollow(answered))
	// The same address again was not asked for by the reader.
	assert.deepStrictEqual(followed(answered, route), Option.none())
})

it('opens the chapter being read again when the reader starts over, not the one it was opened on', () => {
	const read = manga(253, ['253/1'])
	const next = manga(254, ['254/1', '254/2'])
	const listed = catalogued<ChaptersModel>(empty(), AsyncResult.success(Array.map([next, read], entry)))

	const turned = moved(manifested(manifested(listed, TARGET_ID, answer(read)), keyOf(next), answer(next)), 1)
	const missing = AsyncResult.success(Manifest.cases.Missing.make({key: TARGET_ID}))
	assert.deepStrictEqual(artIn(refreshArt({...turned, manifest: missing})), ['253/1', '254/1', '254/2'])
	const again = forgetChapters(turned)
	assert.deepStrictEqual(artIn(again), [])
	assert.deepStrictEqual(artIn(manifested(again, keyOf(next), answer(next))), ['254/1', '254/2'])
})
