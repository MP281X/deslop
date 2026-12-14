import {Predicate, Struct, Array, Equal, Function, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router} from 'effect/ui'
import type {View} from 'effect/ui'

import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {goBack, openItem, slide, workspaceNavigation} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {RepairChapter, saveProgress} from '#reads'
import type {Save} from '#reads'

import type {Series} from '#chapters/contract.ts'
import {keyOf} from '#chapters/contract.ts'
import {
	ReadingState,
	catalogued,
	forgetChapters,
	isChapter,
	manifested,
	markedChapter,
	readerFor,
	refreshArt,
	revisedArt
} from '#chapters/screen.ts'
import {bookOf} from '#chapters/shared.ts'
import {DecodedPage, nativeFile, newRenderer} from '#downloads/screen.ts'
import {OpmRoute, coverOf, finishedMarks, libraryOf, seriesOf, targetOf} from '#library/screen.ts'
import {LEAVE_CHAPTER, LEAVE_SERIES, Model, Message, chapterParts, chapterSubscriptions} from '#navigation/screen.ts'
import {denied} from '#offline/screen.ts'
import {
	chapterView,
	imageOf,
	mountedPages,
	replaced,
	reshaped,
	rested,
	settleTurn,
	shownSeries,
	visibleSaves
} from '#reader/screen.ts'

const SCROLL = {scroll: false} as const
type Step = Component.Step<Model, Message, never, RepairChapter | Save>

const HOME = OpmRoute.Library({params: {}, search: {}})

// The home is the top level and a chapter below it.
function routeDepth(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route)) return Option.none()
	return Option.some(Option.isNone(route.search.chapter) ? 0 : 1)
}

// Returning from a chapter to the home goes back in history when the home is the page before it.
const navigation = workspaceNavigation(
	OpmRoute,
	routeDepth,
	(previous, target) => Option.contains(routeDepth(previous), 0) && seriesOf(previous) === seriesOf(target)
)

// Back closes the chapter onto its series' list, where the chapter shown before stays shown.
function closeChapter($: Step) {
	return $.run(goBack($.model, HOME, {chapter: Option.none()}))
}

// The series the list's selection opens, or none once Back leaves it; Back from the web's detail leaves the chapter chosen there.
function chooseSeries($: Step, id: Series | typeof LEAVE_SERIES | typeof LEAVE_CHAPTER) {
	const route = libraryOf($.model.route)
	if (id === LEAVE_SERIES || id === LEAVE_CHAPTER) {
		const patch = id === LEAVE_SERIES ? {selected: Option.none(), series: Option.none()} : {selected: Option.none()}
		return $.run(Command.asNoop(Router.patchSearch(OpmRoute, route, patch, {history: 'replace', ...SCROLL})))
	}
	if (seriesOf(route) === id && Option.isSome(route.search.series)) return $.model
	return $.run(
		Command.asNoop(
			Router.patchSearch(
				OpmRoute,
				route,
				{chapter: Option.none(), selected: Option.none(), series: Option.some(id)},
				SCROLL
			)
		)
	)
}

function reportPage($: Step, image: {index: number; src: string}) {
	if (Option.isSome($.model.offline) || HashSet.has($.model.reported, image.src)) return $
	const page = chapterView($.model)?.pages[image.index]
	if (page?.src !== image.src) return $
	if (!HashMap.has($.model.library.entries, page.chapter)) return $
	return $.evolve({reported: HashSet.add($.model.reported, image.src)}).run(
		Command.asNoop(RepairChapter.make({chapter: page.chapter, src: image.src}))
	)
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
			if (denied(next.result)) return $.set(newRenderer(forgetChapters(model)))
			return $.set(model)
		},
		Back: closeChapter,
		Catalogue: ($, next) => {
			const model = catalogued(
				{...$.model, implicitSeries: shownSeries($.model, $.props.now, $.model.implicitSeries)},
				next.catalogue
			)
			const step = $.set(denied(next.catalogue) ? newRenderer(model) : model)
			// Chapters that arrive in a list already drawn slide in, on the web, as the browser does a layout change.
			if ($.model.native || !Option.isSome(AsyncResult.value($.model.catalogue)) || model.library === $.model.library) {
				return step
			}
			return step.viewTransition(['design-layout'])
		},
		Chosen: ($, next) => {
			if (next.id === 'back') return closeChapter($)
			return chooseSeries($, next.id)
		},
		CoverFailed: ($, next) => {
			// Only the cover the row shows now is repaired; a late error from a replaced source is not.
			if (!Option.contains(coverOf($.model, next.id), next.src)) return $.model
			const failed = $.evolve({failed: HashSet.add($.model.failed, next.src)})
			const entry = Option.getOrUndefined(HashMap.get($.model.library.entries, next.id))
			if (Predicate.isUndefined(entry)) return failed
			return failed.run(Command.asNoop(RepairChapter.make({chapter: keyOf(entry), src: next.src})))
		},
		Expired: ($, next) => {
			const target = targetOf($.model.route)
			const reader = Option.getOrUndefined($.model.reader)
			if (
				Predicate.isUndefined(reader) ||
				Predicate.isUndefined(target) ||
				!Equal.equals(keyOf(next.chapter), keyOf(target))
			) {
				return $.model
			}
			return $.evolve({reader: Option.some(ReadingState.make(Struct.assign(reader, {expired: true})))})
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
			return Option.match(message.uri, {
				onNone: () => recordPage(step, step.model),
				onSome: uri => {
					const success = message.aspect > 0
					// A file that did not decode is downloaded again, a little later each time.
					const update = success
						? model
						: {
								...step.model,
								attempts: HashMap.modifyAt(model.attempts, message.index, count =>
									pipe(count, Option.getOrElse(Function.constant(0)), Number.increment, Option.some)
								),
								nativeFiles: HashMap.remove(model.nativeFiles, message.index)
							}
					return recordPage(step.run(DecodedPage.make({success, uri})), update)
				}
			})
		},
		Manifest: ($, next) => {
			const model = manifested($.model, next.key, next.result)
			if (denied(next.result)) return $.set(newRenderer(forgetChapters(model)))
			if (model === $.model && AsyncResult.isSuccess(next.result)) {
				const refreshed = refreshArt(model, next.result)
				if (refreshed !== model) return $.set(newRenderer(refreshed))
			}
			if (Predicate.isNotUndefined(targetOf($.model.route)) && revisedArt($.model.manifest, model.manifest)) {
				return $.set(newRenderer(refreshArt(model)))
			}
			// A pager waiting at the edge turns into the chapter's first page once its pages come.
			const before = Option.match($.model.reader, {onNone: Array.empty, onSome: reader => reader.strip})
			if (Option.exists(model.reader, reader => reader.edge && reader.strip.length > before.length)) {
				return recordPage($, rested(model, Number.sumAll(Array.map(before, chapter => chapter.pages.length))))
			}
			return $.set(model)
		},
		Mark: ($, next) => {
			const mark = markedChapter($.model, next.mark)
			if (Predicate.isUndefined(mark)) return $.model
			const step = $.set({
				...mark.model,
				implicitSeries: shownSeries($.model, $.props.now, $.model.implicitSeries)
			}).run(saveProgress($.model, [mark.turn]))
			const route = libraryOf($.model.route)
			// The web marks the chapter its detail shows; pinning it keeps the detail on it once it is no longer the one to pick up.
			if ($.model.native || Option.isSome(route.search.selected)) return step
			return step.run(
				Command.asNoop(
					Router.patchSearch(
						OpmRoute,
						route,
						{selected: Option.some(next.mark.key.number), series: Option.some(next.mark.key.series)},
						{history: 'replace', ...SCROLL}
					)
				)
			)
		},
		PageFile: ($, next) => {
			if (next.renderer !== $.model.renderer || !mountedPages($.model)(next.index, next.src)) return $.model
			// A page that did not download stays in the window: its stream asks again by itself. A new file is decoded afresh.
			const step = $.evolve({
				failed: Option.isSome(next.uri) ? HashSet.remove($.model.failed, next.src) : $.model.failed,
				nativeFiles: HashMap.set($.model.nativeFiles, next.index, next)
			})
			return Option.isNone(next.uri) && !next.network ? reportPage(step, next) : step
		},
		PageRetry: ($, next) => {
			if (!HashSet.has($.model.failed, next.src)) return $.model
			return $.evolve({failed: HashSet.remove($.model.failed, next.src)})
		},
		// A web page that failed draws again from a fresh request.
		// The web list's chapter, shown in the detail: the first choice pushes a page, another replaces it.
		Preview: ($, next) =>
			pipe(
				$.model.library.entries,
				HashMap.get(next.chapter),
				Option.match({
					onNone: () => $.model,
					onSome: chapter =>
						$.run(
							openItem($.model.route, route => Option.isSome(libraryOf(route).search.selected), {
								chapter: Option.none(),
								selected: Option.some(chapter.number),
								series: Option.some(chapter.series)
							})
						)
				})
			),
		Progress: ($, next) => {
			const marks = finishedMarks($.model.places, next.places, AsyncResult.value(next.progress))
			const feedback = Array.every(marks, Function.identity) ? ('success' as const) : ('error' as const)
			const model = {
				...$.model,
				implicitSeries: shownSeries($.model, $.props.now, $.model.implicitSeries),
				places: next.places,
				progress: next.progress,
				writes: Array.isReadonlyArrayEmpty(marks)
					? $.model.writes
					: {count: $.model.writes.count + marks.length, feedback}
			}
			if (denied(next.progress)) return $.set(newRenderer(forgetChapters(model)))
			return $.set(model)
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

			if (previous?.number === target?.number && previous?.series === target?.series) {
				return $.evolve({route: next.route})
			}
			const result = $.evolve({
				attempts: HashMap.empty(),
				hasListBehind: Predicate.isNotUndefined(target) && (Predicate.isUndefined(previous) || $.model.hasListBehind),
				loaded: HashSet.empty(),
				manifest: AsyncResult.initial(),
				nativeFiles: HashMap.empty(),
				nextManifest: AsyncResult.initial(),
				reader: readerFor(next.route),
				readerVisit: Number.increment($.model.readerVisit),
				renderer: Number.increment($.model.renderer),
				reported: HashSet.empty(),
				route: next.route
			})
			if (Predicate.isNotUndefined(previous) && Predicate.isNotUndefined(target)) {
				return result.viewTransition(['design-layout'])
			}
			return slide(result, isChapter, $.model.route, next.route)
		},
		SaveSeen: ($, next) => $.evolve({seenSave: Number.max($.model.seenSave, next.sequence)}),
		Select: ($, next) => {
			if (!OpmRoute.isAnyOf(['Library'])($.model.route)) return $.model
			return pipe(
				next.chapter,
				Option.flatMap(key => HashMap.get($.model.library.entries, key)),
				Option.match({
					onNone: () => $.model,
					onSome: chapter =>
						$.run(
							openItem($.model.route, isChapter, {
								chapter: Option.some(chapter.number),
								series: Option.some(chapter.series)
							})
						)
				})
			)
		},
		Turned: ($, next) => {
			const model = settleTurn($.model, next)
			if (model === $.model) return $.model
			return recordPage($, model)
		}
	}
})

export type OpmScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {readonly busy: boolean}

const app = shellApp({
	every: '1 minute',
	name: 'OPM',
	props: Schema.Struct({route: OpmRoute}),
	screen: Screen,
	workspace: navigation.layer
})

export function OpmApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: OpmScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		view(h, {
			...screen,
			busy: screen.accountSignOut.pending,
			choose: (el, event, idOf) =>
				screen.accountSignOut.pressWhen(screen.choose(el, event, idOf), event, payload =>
					Option.contains(idOf(payload), 'sign-out')
				)
		})
	)
}
