import type {DateTime} from 'effect'
import {Predicate, Struct, Array, Equal, Function, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router} from 'effect/ui'

import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {goBack, openItem} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {RepairChapter, saveProgress} from '#reads.ts'
import type {Save} from '#reads.ts'

import type {ChapterKey} from '#chapters/contract.ts'
import {
	Model,
	ReaderSize,
	catalogued,
	chapterToFollow,
	followed,
	forgetChapters,
	isChapter,
	live,
	manifested,
	newRenderer,
	opened,
	readerFor,
	repaired,
	withReader
} from '#chapters/screen.ts'
import {bookOf} from '#chapters/shared.ts'
import {DropPage, WaitToRetry, nativeFile} from '#downloads/screen.ts'
import {OpmRoute, coverOf, libraryOf, sectionOf, targetOf} from '#library/screen.ts'
import type {SectionId} from '#library/screen.ts'
import {Message, chapterParts, chapterSubscriptions} from '#navigation/screen.ts'
import {denied} from '#offline/screen.ts'
import {
	chapterView,
	chaptersScreen,
	imageOf,
	mountedPages,
	replaced,
	reshaped,
	rested,
	settleTurn,
	settled,
	visibleSaves
} from '#reader/screen.ts'

const SCROLL = {scroll: false} as const
type Step = Component.Step<Model, Message, never, RepairChapter | Save>

const HOME = OpmRoute.Library({params: {}, search: {}})

// Reading on into another chapter moves the address there in place, so a reload opens the chapter being read.
function follow(step: Step) {
	const chapter = chapterToFollow(step.model)
	const reader = Option.getOrUndefined(step.model.reader)
	if (Predicate.isUndefined(chapter) || Predicate.isUndefined(reader)) return step
	return step
		.set(withReader(step.model, Struct.assign(reader, {following: [...reader.following, chapter.number]})))
		.run(
			Command.asNoop(
				Router.patchSearch(
					OpmRoute,
					libraryOf(step.model.route),
					{chapter: Option.some(chapter.number), series: Option.some(chapter.series)},
					SCROLL
				)
			)
		)
}

function chooseSection($: Step, id: SectionId) {
	const route = libraryOf($.model.route)
	if (sectionOf(route) === id && Option.isNone(route.search.chapter)) return $.model
	return $.run(
		Command.asNoop(
			Router.patchSearch(
				OpmRoute,
				route,
				{chapter: Option.none(), section: id === 'chapters' ? Option.none() : Option.some(id), series: Option.none()},
				// The browser's Back goes to the section before.
				{history: $.model.native ? 'replace' : 'push', scroll: false}
			)
		)
	)
}

// A dead picture is told once, however often it is drawn again.
function report($: Step, chapter: ChapterKey, src: string) {
	if (HashSet.has($.model.reported, src)) return $
	return $.evolve({reported: HashSet.add($.model.reported, src)}).run(
		Command.asNoop(RepairChapter.make({chapter, src}))
	)
}

function reportPage($: Step, image: {index: number; src: string}) {
	if (!live($.model.catalogue) || $.model.offline) return $
	const page = chapterView($.model)?.pages[image.index]
	if (page?.src !== image.src) return $
	return report($, page.chapter, image.src)
}

function recordPage($: Step, model: Model) {
	const turn = visibleSaves(model)
	const mounted = mountedPages(turn.model)
	const next = $.set({
		...turn.model,
		nativeFiles: HashMap.filter(turn.model.nativeFiles, (file, index) => mounted(index, file.src))
	})
	if (Array.isReadonlyArrayEmpty(turn.updates)) return next
	return next.run(saveProgress(model, turn.updates))
}

function arrangement(model: Model, now: DateTime.Utc) {
	const screen = chaptersScreen(model, now)
	return {ids: Array.map(screen.shelf.rows, Struct.get('id')), waiting: screen.waiting}
}

// A saved copy is drawn before the server answers. What the answer moves in it, such as a new chapter or one read on another device, fades to its place on the web, as the browser does a layout change.
function rearranged($: Step, model: Model, now: DateTime.Utc) {
	const step = $.set(model)
	if (isChapter(model.route)) return step
	const before = arrangement($.model, now)
	return before.waiting || Equal.equals(before, arrangement(model, now)) ? step : step.viewTransition(['design-layout'])
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Opm',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: OpmRoute}),
	restore: false
}).make({
	init: $ => Model.make({reader: readerFor($.props.route), route: $.props.route}),
	parts: chapterParts,
	subscriptions: state => chapterSubscriptions(state.model),
	update: {
		Account: ($, next) => {
			const model = {
				...$.model,
				account: next.result,
				generation: next.generation,
				native: next.native,
				offline: next.offline
			}
			if (denied(next.result)) return $.set(forgetChapters(model))
			return $.set(model)
		},
		// Back closes the chapter onto the section it was opened from, where the chapter shown before stays shown.
		Back: $ => $.run(goBack($.model, HOME, {chapter: Option.none(), series: Option.none()})),
		Catalogue: ($, next) => {
			const step = rearranged($, catalogued($.model, next.catalogue), $.props.now)
			// It can say that the page shown is gone, which is all a turn to it waited for.
			return recordPage(step, step.model)
		},
		Chosen: ($, next) => chooseSection($, next.id),
		CoverFailed: ($, next) => {
			// Only the cover the row shows now is repaired; a late error from a replaced source is not.
			if (!Option.contains(coverOf($.model.library, next.id), next.src)) return $.model
			if (next.gone) {
				const told = report($.evolve({gone: HashSet.add($.model.gone, next.src)}), next.id, next.src)
				return recordPage(told, told.model)
			}
			const failed = $.evolve({failed: HashSet.add($.model.failed, next.src)})
			// Out of reach, every cover not kept fails, and none of them is broken.
			if (!live($.model.catalogue)) return failed
			const attempt = pipe(
				HashMap.get($.model.coverRetries, next.src),
				Option.getOrElse(Function.constant(0)),
				Number.increment
			)
			return report(
				failed.evolve({coverRetries: HashMap.set($.model.coverRetries, next.src, attempt)}),
				next.id,
				next.src
			).run(Command.map(WaitToRetry.make({attempt}), () => Message.PictureRetry({src: next.src})))
		},
		Image: ($, message) => {
			const file = Option.flatMap(nativeFile($.model, message.index, message.src), Struct.get('uri'))
			if (message.renderer !== $.model.renderer || !Equal.equals(message.uri, file)) {
				return $.model
			}
			const loaded = imageOf($.model, message)
			if (loaded === $.model) return $.model
			const model =
				bookOf(loaded.readerSize) && !Equal.equals(loaded.widePages, $.model.widePages)
					? reshaped($.model, loaded)
					: loaded
			const step = message.aspect <= 0 ? reportPage($.set(model), message) : $.set(model)
			return Option.match(message.aspect > 0 ? Option.none() : message.uri, {
				onNone: () => recordPage(step, step.model),
				// A file that did not decode is dropped and downloaded again, a little later each time.
				onSome: uri =>
					recordPage(step.run(DropPage.make({uri})), {
						...step.model,
						attempts: HashMap.modifyAt(model.attempts, message.index, count =>
							pipe(count, Option.getOrElse(Function.constant(0)), Number.increment, Option.some)
						),
						nativeFiles: HashMap.remove(model.nativeFiles, message.index)
					})
			})
		},
		Manifest: ($, next) => {
			const model = manifested($.model, next.key, next.result)
			const fresh = repaired(model, next.result)
			if (fresh !== model) return $.set(fresh)
			// A pager waiting at the edge turns into the chapter's first page once its pages come.
			const before = Option.match($.model.reader, {onNone: Array.empty, onSome: reader => reader.strip})
			if (Option.exists(model.reader, reader => reader.edge && reader.strip.length > before.length)) {
				return follow(recordPage($, rested(model, Number.sumAll(Array.map(before, chapter => chapter.pages.length)))))
			}
			return $.set(model)
		},
		PageFile: ($, next) => {
			if (next.renderer !== $.model.renderer || !mountedPages($.model)(next.index, next.src)) return $.model
			// A page that did not download stays in the window: its stream asks again by itself, unless it is gone. A new file is decoded afresh.
			const step = $.evolve({
				failed: Option.isSome(next.uri) ? HashSet.remove($.model.failed, next.src) : $.model.failed,
				gone: next.refused ? HashSet.add($.model.gone, next.src) : $.model.gone,
				nativeFiles: HashMap.set($.model.nativeFiles, next.index, next)
			})
			const told = next.refused ? reportPage(step, next) : step
			return recordPage(told, told.model)
		},
		// A cover or web page that failed draws again from a fresh request.
		PictureRetry: ($, next) => {
			if (!HashSet.has($.model.failed, next.src)) return $.model
			return $.evolve({failed: HashSet.remove($.model.failed, next.src)})
		},
		Progress: ($, next) => {
			const model = {...$.model, progress: next.progress}
			if (denied(next.progress)) return $.set(forgetChapters(model))
			return rearranged($, opened(model), $.props.now)
		},
		ReaderLayout: ($, next) => {
			if (next.size.width <= 0 || next.size.height <= 0 || Equal.equals($.model.readerSize, next.size)) return $.model
			const resized = {...$.model, readerSize: next.size}
			if (
				bookOf($.model.readerSize) !== bookOf(next.size) ||
				($.model.readerSize.width > 0 && Math.abs($.model.readerSize.width - next.size.width) > 1)
			) {
				return recordPage($, replaced(resized))
			}
			return $.set(resized)
		},
		Route: ($, next) => {
			const previous = targetOf($.model.route)
			const target = targetOf(next.route)
			const moved = followed($.model, next.route)
			if (Option.isSome(moved)) return $.evolve({reader: moved, route: next.route})
			if (previous?.number === target?.number && previous?.series === target?.series) {
				return $.evolve({route: next.route})
			}
			return $.set({
				...newRenderer($.model),
				hasListBehind: Predicate.isNotUndefined(target) && (Predicate.isUndefined(previous) || $.model.hasListBehind),
				manifest: AsyncResult.initial(),
				nextManifest: AsyncResult.initial(),
				reader: readerFor(next.route),
				// The web measures each reader as it opens; the iPhone knows its screen's size at any time.
				readerSize: $.model.native ? $.model.readerSize : ReaderSize.make({}),
				reported: HashSet.empty(),
				route: next.route
			}).viewTransition([Predicate.isUndefined(previous) ? 'design-detail-in' : 'design-page'])
		},
		Searched: ($, next) => ($.model.query === next.query ? $.model : $.evolve({query: next.query})),
		Select: ($, next) => {
			const route = libraryOf($.model.route)
			return Option.match(next.chapter, {
				onNone: () => $.model,
				onSome: chapter =>
					$.run(openItem(route, isChapter, {chapter: Option.some(chapter.number), series: Option.some(chapter.series)}))
			})
		},
		Settled: $ => recordPage($, settled($.model)),
		Turned: ($, next) => {
			const model = settleTurn($.model, next)
			if (model === $.model) return $.model
			return follow(recordPage($, model))
		}
	}
})

export type OpmScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const OpmApp = shellApp({name: 'OPM', props: Schema.Struct({route: OpmRoute}), screen: Screen})
