import type {DateTime} from 'effect'
import {Array, Cause, Function, HashMap, HashSet, Number, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {isWide} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {dayOf, isSameDay} from '@deslop/runtime/shared/format'

import {OpmRoute, libraryOf, targetOf} from '#reads'

import {
	ChapterIdentity,
	ChapterKey,
	ChapterNumber,
	ChaptersError,
	Position,
	ReadingChapter,
	SERIES_NAMES,
	Series,
	byChapterNumber,
	keyOf
} from './contract.ts'
import {extendStrip, progressOf, savedPage, stripOf, turnsOf, withUnsaved} from './shared.ts'

const CatalogueRead = AsyncResult.Schema({
	error: Schema.Union([
		AuthError,
		ChaptersError,
		RpcClientError.RpcClientError,
		Schema.declare(Cause.isNoSuchElementError)
	]),
	success: Schema.Array(ReadingChapter)
})
const Press = {pointerId: Schema.Int, x: Schema.Finite, y: Schema.Finite}

export type Direction = typeof Direction.Type
const Direction = Schema.Literals([-1, 1])

type ReadingState = typeof ReadingState.Type
const ReadingState = Schema.Struct({
	bars: Schema.Boolean,
	expired: Schema.Boolean,
	finished: Schema.HashSet(ChapterNumber),
	inView: Schema.Option(ChapterNumber),
	page: Schema.UndefinedOr(Schema.Natural),
	press: Schema.UndefinedOr(Schema.Struct(Press)),
	strip: Schema.Array(ReadingChapter)
})

// What the chapters and the reader keep of the screen, and the messages that change it.
export const chaptersFields = {
	catalogue: CatalogueRead,
	covers: Schema.HashSet(Schema.String),
	failed: Schema.HashSet(Schema.String),
	reader: Schema.UndefinedOr(ReadingState),
	shapes: Schema.HashMap(Schema.String, Schema.Finite),
	unsaved: Schema.HashMap(ChapterKey, Position)
}

export const chaptersMessages = {
	Catalogue: {catalogue: CatalogueRead},
	CoverSettled: {src: Schema.String},
	Expired: {chapter: ChapterIdentity},
	Gesture: {dx: Schema.Finite, dy: Schema.Finite},
	Image: {aspect: Schema.Finite, src: Schema.String},
	PointerCancel: {pointerId: Press.pointerId},
	PointerDown: Press,
	PointerUp: Press,
	RetryPage: {src: Schema.String},
	Unsaved: {unsaved: chaptersFields.unsaved}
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

function chaptersOf(model: ChaptersModel) {
	return Option.match(AsyncResult.value(model.catalogue), {
		onNone: () => Array.empty<ReadingChapter>(),
		onSome: all => withUnsaved(all, model.unsaved)
	})
}

export function chapterOf(model: ChaptersModel, id: string) {
	return Array.findFirst(chaptersOf(model), chapter => keyOf(chapter) === id)
}

function followingOf(model: ChaptersModel, target: ChapterIdentity) {
	return pipe(
		chaptersOf(model),
		Array.filter(chapter => chapter.series === target.series && chapter.number >= target.number),
		Array.sort(byChapterNumber)
	)
}

export function chapterView(model: ChaptersModel, target: ChapterIdentity) {
	if (model.reader === undefined) return undefined
	const following = followingOf(model, target)
	if (Array.isReadonlyArrayEmpty(model.reader.strip) && following[0]?.number !== target.number) return undefined
	const shown = stripOf(model.reader, following)
	const pages = Array.flatMap(shown, chapter => chapter.pages)
	const widePages = HashMap.reduce(model.shapes, HashSet.empty<string>(), (wide, aspect, src) => {
		if (aspect > 1) return HashSet.add(wide, src)
		return wide
	})
	const turns = turnsOf(shown, bookOf(model) && model.listHidden, widePages)
	const page = model.reader.page ?? savedPage(shown[0])
	const turn = pipe(
		turns,
		Array.findFirstIndex(pair => Array.contains(pair, page)),
		Option.getOrElse(Function.constant(-1))
	)
	return {following, pages, turn, turns}
}

export const initialReader = ReadingState.make({
	bars: false,
	expired: false,
	finished: HashSet.empty(),
	inView: Option.none(),
	page: undefined,
	press: undefined,
	strip: []
})

// Freeze the exact page when the reader opens. Catalogue refreshes can add chapters only after the stable strip.
export function opened<Model extends ChaptersModel>(model: Model) {
	const target = targetOf(model.route)
	if (target === undefined || model.reader === undefined) return model
	const following = followingOf(model, target)
	if (model.reader.page !== undefined) {
		const strip = extendStrip(
			model.reader.strip,
			following,
			Option.getOrElse(model.reader.inView, () => target.number)
		)
		if (strip === model.reader.strip) return model
		return {...model, reader: {...model.reader, strip}}
	}
	if (following[0]?.number !== target.number) return model
	const strip = stripOf(model.reader, following)
	return {...model, reader: {...model.reader, page: savedPage(strip[0]), strip}}
}

// A refusal also forgets the pages the reader froze independently of the live catalogue.
export function catalogued<Model extends ChaptersModel>(model: Model, catalogue: ChaptersModel['catalogue']): Model {
	if (!AsyncResult.isFailure(catalogue) || !isDeniedCause(catalogue.cause)) return opened({...model, catalogue})
	return {
		...model,
		catalogue,
		covers: HashSet.empty(),
		failed: HashSet.empty(),
		reader: Option.getOrUndefined(Option.as(Option.fromUndefinedOr(model.reader), initialReader)),
		shapes: HashMap.empty()
	}
}

function dateOf(postedAt: ReadingChapter['postedAt'], now: DateTime.Utc) {
	return Option.match(postedAt, {
		onNone: Function.constant(''),
		onSome: at => {
			if (isSameDay(at, now)) return 'Today'
			return dayOf(at, now)
		}
	})
}

// What the screen draws of the chapters: both lists of the chosen series, the reader's pages and the turns around them.
export function chaptersScreen(model: ChaptersModel, now: DateTime.Utc, viewer: boolean) {
	const target = targetOf(model.route)
	const series = libraryOf(model.route).search.series ?? 'manga'
	const waiting = !viewer || Option.isNone(AsyncResult.value(model.catalogue))
	const reading = pipe(
		Option.fromUndefinedOr(target),
		Option.filter(() => viewer),
		Option.flatMap(chapter => Option.fromUndefinedOr(chapterView(model, chapter))),
		Option.getOrUndefined
	)
	const chapters = Array.filter(chaptersOf(model), chapter => chapter.series === series)
	const current = Option.getOrUndefined(model.reader?.inView ?? Option.none()) ?? target?.number
	const rows = Array.map(chapters, chapter => {
		const done = Option.exists(chapter.reading, position => position.done)
		const pages = `${chapter.pages.length} p`
		const progress = progressOf(chapter)
		const date = dateOf(chapter.postedAt, now)
		return {
			active: isWide(model) && !model.listHidden && chapter.number === current,
			arc: chapter.title,
			chapter: {number: chapter.number, series: chapter.series},
			cover: chapter.pages[0],
			data: {
				id: keyOf(chapter),
				line: pipe([chapter.title, date], Array.filter(String.isNonEmpty), Array.join(' · ')),
				title: `Chapter ${chapter.number}`,
				trailing: progress?.text ?? pages
			},
			muted: done,
			// The grid's line under a cover: the date, then the place or the page count.
			note: pipe([date, progress?.text ?? pages], Array.filter(String.isNonEmpty), Array.join(' · ')),
			progress
		}
	})
	// The list starts one cover at a time, leaving the native image loader room for reader pages.
	const next = Option.getOrUndefined(
		Array.findFirst(rows, row => row.cover !== undefined && !HashSet.has(model.covers, row.cover))
	)
	const listed = {
		empty: Array.isReadonlyArrayEmpty(rows),
		rows: Array.map(rows, row => ({
			...row,
			loadCover: row === next || (row.cover !== undefined && HashSet.has(model.covers, row.cover))
		}))
	}
	const turn = reading?.turn ?? -1
	const active = reading?.turns[turn] ?? []
	const visible = HashSet.fromIterable(active)
	const start = Number.max(0, turn - 1)
	const stripes = pipe(reading?.turns ?? [], Array.drop(start), Array.take(turn + 3 - start), Array.flatten)
	function sideOf(index: number) {
		if (active.length < 2) return 'single' as const
		if (index === active[1]) return 'left' as const
		return 'right' as const
	}
	const pages = Array.flatMap(stripes, index =>
		pipe(
			Option.fromUndefinedOr(reading?.pages[index]),
			Option.map(src => ({
				aspect: pipe(model.shapes, HashMap.get(src), Option.getOrElse(Function.constant(0.71))),
				failed: HashSet.has(model.failed, src),
				index,
				side: sideOf(index),
				src,
				visible: HashSet.has(visible, index)
			})),
			Option.toArray
		)
	)
	const book = bookOf(model)
	function listWidth() {
		if (book) return model.width / 2
		if (model.width >= 1000) return 380
		return 270
	}
	return {
		bars: model.reader?.bars === true,
		chapters: listed,
		covers: model.covers,
		height: model.height,
		listHidden: model.listHidden,
		listWidth: listWidth(),
		next: turn >= 0 && turn < (reading?.turns.length ?? 0) - 1,
		pages,
		previous: turn > 0,
		reader: pipe(
			Option.fromUndefinedOr(target),
			Option.map(chapter => ({
				id: keyOf(chapter),
				ready: turn >= 0,
				title: `Chapter ${current ?? chapter.number}`,
				waiting: turn < 0 && (waiting || model.reader?.expired === false)
			})),
			Option.getOrUndefined
		),
		series,
		seriesChoices: Array.map(Series.literals, choice => ({
			checked: choice === series,
			series: choice,
			title: SERIES_NAMES[choice]
		})),
		stale: AsyncResult.isFailure(model.catalogue),
		waiting,
		wide: isWide(model),
		width: model.width
	}
}

export type ChapterRow = ReturnType<typeof chaptersScreen>['chapters']['rows'][number]
