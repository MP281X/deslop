import {Array, Equal, Function, HashMap, HashSet, Number, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router} from 'effect/ui'
import type {View} from 'effect/ui'

import {isWide} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {goBack, openItem, slide, workspaceNavigation} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {RepairChapter, RetryCatalogue, RetryManifest, saveProgress} from '#reads'
import type {Save} from '#reads'

import {ChapterKey, Series, keyOf} from '#chapters/contract.ts'
import {
	catalogued,
	forgetChapters,
	isChapter,
	manifested,
	markedChapter,
	nextTargetOf,
	readerFor,
	refreshArt,
	revisedArt
} from '#chapters/screen.ts'
import type {Direction} from '#chapters/screen.ts'
import {bookOf} from '#chapters/shared.ts'
import {DecodedPage, nativeFile, newRenderer} from '#downloads/screen.ts'
import {OpmRoute, Range, libraryOf, listedOf, seriesOf, targetOf, coverOf, emptyLibrary} from '#library/screen.ts'
import {LEAVE_SERIES, Model, Message, readyChapter, chapterParts, chapterSubscriptions} from '#navigation/screen.ts'
import {NO_RESUMES, denied} from '#offline/screen.ts'
import {imageOf, mountedPage, moved, replaced, rested, visibleSaves} from '#reader/screen.ts'

const SCROLL = {scroll: false} as const
type Step = Component.Step<Model, Message, never, RepairChapter | RetryCatalogue | RetryManifest | Save>

// A cover's load settles only while its row is visible and still shows that source.
function coverShown(model: Model, cover: {readonly id: ChapterKey; readonly src: string}) {
	return (
		// Only the web reports which rows are on screen; the iPhone draws only the covers it shows.
		Option.match(model.coverWindow, {
			onNone: Function.constTrue,
			onSome: window => Array.contains(window.visible, cover.id)
		}) && Option.contains(coverOf(model, cover.id), cover.src)
	)
}

const HOME = OpmRoute.Library({params: {}, search: {}})

// The home is the top level, the list of every chapter and a chapter below it.
function routeDepth(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route)) return Option.none()
	if (Option.isNone(route.search.pane) && Option.isNone(route.search.chapter)) return Option.some(0)
	return Option.some(1)
}

// Returning from the list or a chapter to the home goes back in history when the home is the page before it.
const navigation = workspaceNavigation(
	OpmRoute,
	routeDepth,
	(previous, target) => Option.contains(routeDepth(previous), 0) && seriesOf(previous) === seriesOf(target)
)

// Back closes the chapter, then the list of every chapter.
function closeChapter($: Step) {
	return $.run(
		goBack(
			{...$.model, hasListBehind: !$.model.native && $.model.hasListBehind},
			HOME,
			Option.isNone($.model.reader) ? {chapter: Option.none(), pane: Option.none()} : {chapter: Option.none()}
		)
	)
}

// The series the list's selection opens, or none once Back leaves it.
function chooseSeries($: Step, id: Series | typeof LEAVE_SERIES) {
	const route = libraryOf($.model.route)
	if (id === LEAVE_SERIES) {
		return $.run(
			Command.asNoop(Router.patchSearch(OpmRoute, route, {series: Option.none()}, {history: 'replace', ...SCROLL}))
		)
	}
	if (Option.contains(route.search.series, id)) return $.model
	const chapter = isWide($.model) ? $.model.resumes[id] : Option.none()
	return $.run(Command.asNoop(Router.patchSearch(OpmRoute, route, {chapter, series: Option.some(id)}, SCROLL)))
}

function recordPage($: Step, model: Model) {
	const turn = visibleSaves(model)
	const next = $.set({
		...turn.model,
		nativeFiles: HashMap.filter(turn.model.nativeFiles, (file, index) => mountedPage(turn.model, index, file.src)),
		nativeLoaded: HashSet.intersection(turn.model.nativeLoaded, turn.model.loaded)
	})
	const resume = turn.ready ? readyChapter(next.model) : Option.none()
	if (Option.isNone(resume) && Array.isReadonlyArrayEmpty(turn.updates)) return next
	return next
		.evolve({
			resumes: Option.match(resume, {
				onNone: () => model.resumes,
				onSome: chapter => ({...model.resumes, [chapter.series]: Option.some(chapter.number)})
			})
		})
		.run(saveProgress(model, turn.updates, resume))
}

function movePage($: Step, direction: Direction) {
	const next = moved($.model, direction)
	if (next === $.model) return $
	return recordPage($, next)
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Opm',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: OpmRoute}),
	restore: false
}).make({
	init: $ => ({
		account: AsyncResult.initial(),
		catalogue: AsyncResult.initial(),
		coverWindow: Option.none(),
		covers: HashMap.empty(),
		failed: HashSet.empty(),
		generation: 0,
		hasListBehind: false,
		height: 0,
		library: emptyLibrary,
		loaded: HashSet.empty(),
		manifest: AsyncResult.initial(),
		native: false,
		nativeFiles: HashMap.empty(),
		nativeLoaded: HashSet.empty(),
		nextManifest: AsyncResult.initial(),
		offline: Option.none(),
		places: HashMap.empty(),
		progress: AsyncResult.initial(),
		range: '30d',
		reader: readerFor($.props.route),
		readerSize: {height: 0, width: 0},
		readerVisit: 0,
		renderer: 0,
		resumes: NO_RESUMES,
		route: $.props.route,
		shapes: HashMap.empty(),
		spread: false,
		widePages: HashSet.empty(),
		width: 0
	}),
	parts: chapterParts,
	subscriptions: state => chapterSubscriptions(state.model),
	update: {
		Account: ($, next) => {
			const model = {
				...$.model,
				account: next.result,
				generation: next.generation,
				native: next.native,
				offline: next.offline,
				resumes:
					next.generation === $.model.generation
						? {
								manga: Option.orElse($.model.resumes.manga, () => next.resumes.manga),
								webcomic: Option.orElse($.model.resumes.webcomic, () => next.resumes.webcomic)
							}
						: next.resumes
			}
			if (denied(next.result)) return $.set(newRenderer(forgetChapters({...model, resumes: NO_RESUMES})))
			return $.set(model)
		},
		Back: closeChapter,
		Catalogue: ($, next) => {
			const model = catalogued($.model, next.catalogue)
			const step = $.set(denied(next.catalogue) ? newRenderer(model) : model)
			// Chapters that arrive in a list already drawn slide in, on the web, as the browser does a layout change.
			if ($.model.native || !Option.isSome(AsyncResult.value($.model.catalogue)) || model.library === $.model.library) {
				return step
			}
			return step.viewTransition(['design-layout'])
		},
		Chosen: ($, next) => {
			const mark = markedChapter($.model, next.id)
			if (mark !== undefined) return $.set(mark.model).run(saveProgress($.model, [mark.turn], Option.none()))
			if (Schema.is(Range)(next.id)) return $.evolve({range: next.id})
			if (next.id === LEAVE_SERIES || Schema.is(Series)(next.id)) return chooseSeries($, next.id)
			if (next.id === 'back') return closeChapter($)
			// The logo or icon opens the list of every chapter from the home, and from there or from a chapter goes home.
			if (next.id === 'chapters') {
				if (listedOf($.model.route) || Option.isSome($.model.reader)) {
					return $.run(
						navigation.issue(
							'back',
							$.model.route,
							OpmRoute.Library({params: {}, search: {series: libraryOf($.model.route).search.series}})
						)
					)
				}
				return $.run(openItem($.model.route, isChapter, {pane: Option.some('chapters')}))
			}
			if (next.id === 'next-page') return movePage($, 1)
			if (next.id === 'previous-page') return movePage($, -1)
			return $.model
		},
		CoverFailed: ($, next) => {
			if (!coverShown($.model, next)) return $.model
			const failed = $.evolve({
				covers: HashMap.set($.model.covers, next.id, next.src),
				failed: HashSet.add($.model.failed, next.src)
			})
			const entry = Option.getOrUndefined(HashMap.get($.model.library.entries, next.id))
			if (entry === undefined) return failed
			return failed.run(
				Command.asNoop(RepairChapter.make({chapter: {number: entry.number, series: entry.series}, src: next.src}))
			)
		},
		CoverSettled: ($, next) => {
			if (!coverShown($.model, next)) return $.model
			return $.evolve({covers: HashMap.set($.model.covers, next.id, next.src)})
		},
		CoversVisible: ($, next) => {
			const coverWindow = {id: next.id, visible: next.visible}
			if (Equal.equals($.model.coverWindow, Option.some(coverWindow))) return $.model
			return $.evolve({
				coverWindow: Option.some(coverWindow),
				covers: HashMap.filter($.model.covers, (_src, id) => Array.contains(next.visible, id))
			})
		},
		Expired: ($, next) => {
			const target = targetOf($.model.route)
			const reader = Option.getOrUndefined($.model.reader)
			if (reader === undefined || target === undefined || keyOf(next.chapter) !== keyOf(target)) return $.model
			return $.evolve({reader: Option.some({...reader, expired: true})})
		},
		Image: ($, message) => {
			const file = Option.flatMap(nativeFile($.model, message.index, message.src), found => found.uri)
			if (
				Option.exists(message.renderer, renderer => renderer !== $.model.renderer || !Equal.equals(message.uri, file))
			) {
				return $.model
			}
			const model = imageOf($.model, message)
			if (model === $.model) return $.model
			return Option.match(message.uri, {
				onNone: () => recordPage($, model),
				onSome: uri => {
					const success = message.aspect > 0
					const update = success
						? {...model, nativeLoaded: HashSet.add(model.nativeLoaded, message.index)}
						: {...model, nativeFiles: HashMap.remove(model.nativeFiles, message.index)}
					return recordPage($.run(DecodedPage.make({success, uri})), update)
				}
			})
		},
		Layout: ($, message) => {
			if (message.width === $.model.width && message.height === $.model.height) return $.model
			// Only the web re-lays out for a wider window; the iPhone's covers ignore it.
			const wide = !$.model.native && isWide($.model) !== isWide(message)
			const laidOut = {
				...$.model,
				...(wide && {coverWindow: Option.none(), covers: HashMap.empty()}),
				height: message.height,
				width: message.width
			}
			const next = recordPage($, wide ? newRenderer(laidOut) : laidOut)
			if (wide || bookOf($.model) !== bookOf(next.model)) {
				return next.viewTransition(['design-layout'])
			}
			return next
		},
		Manifest: ($, next) => {
			const model = manifested($.model, next.key, next.result)
			if (model !== $.model && denied(next.result)) return $.set(newRenderer(model))
			if ($.model.native && targetOf($.model.route) !== undefined && revisedArt($.model.manifest, model.manifest)) {
				return $.set(newRenderer(refreshArt(model)))
			}
			// A pager waiting at the edge turns into the chapter's first page once its pages come.
			const before = Option.match($.model.reader, {onNone: Array.empty, onSome: reader => reader.strip})
			if (Option.exists(model.reader, reader => reader.edge && reader.strip.length > before.length)) {
				return recordPage($, rested(model, Number.sumAll(Array.map(before, chapter => chapter.pages.length))))
			}
			return $.set(model)
		},
		PageFile: ($, next) => {
			if (next.renderer !== $.model.renderer || !mountedPage($.model, next.index, next.src)) return $.model
			// A page that did not download stays in the window: its stream asks again by itself.
			return $.set({...$.model, nativeFiles: HashMap.set($.model.nativeFiles, next.index, next)})
		},
		Progress: ($, next) => {
			const model = {...$.model, places: next.places, progress: next.progress}
			if (denied(next.progress)) return $.set(newRenderer(forgetChapters(model)))
			return $.set(model)
		},
		ReaderLayout: ($, next) => {
			const model = {...$.model, readerSize: next.size, spread: next.spread}
			if ($.model.spread !== next.spread) return recordPage($, replaced(model))
			if (Equal.equals($.model.readerSize, next.size)) return $.model
			// The turns reflow with the pane, so the pager comes back to the turn shown.
			return $.set(replaced(model))
		},
		RetryCatalogue: $ => $.run(Command.asNoop(RetryCatalogue.make({}))),
		RetryChapter: ($, next) => {
			const chapter = next.next ? nextTargetOf($.model) : targetOf($.model.route)
			if (chapter === undefined) return $.model
			return $.run(Command.asNoop(RetryManifest.make({chapter})))
		},
		RetryPage: ($, next) => $.evolve({failed: HashSet.remove($.model.failed, next.src)}),
		Route: ($, next) => {
			const previous = targetOf($.model.route)
			const target = targetOf(next.route)
			const changedSeries = seriesOf($.model.route) !== seriesOf(next.route)
			if (previous?.number === target?.number && previous?.series === target?.series) {
				return $.evolve({
					...(changedSeries && {coverWindow: Option.none(), covers: HashMap.empty()}),
					route: next.route
				})
			}
			const result = $.evolve({
				...(changedSeries && {coverWindow: Option.none(), covers: HashMap.empty()}),
				hasListBehind: target !== undefined && !changedSeries && (previous === undefined || $.model.hasListBehind),
				loaded: HashSet.empty(),
				manifest: AsyncResult.initial(),
				nativeFiles: HashMap.empty(),
				nativeLoaded: HashSet.empty(),
				nextManifest: AsyncResult.initial(),
				reader: readerFor(next.route),
				readerVisit: $.model.readerVisit + 1,
				renderer: $.model.renderer + 1,
				route: next.route
			})
			if (previous !== undefined && target !== undefined) return result.viewTransition(['design-layout'])
			return slide(result, isChapter, $.model.route, next.route)
		},
		Select: ($, next) => {
			if (!OpmRoute.isAnyOf(['Library'])($.model.route)) return $.model
			return pipe(
				$.model.library.entries,
				HashMap.get(ChapterKey.make(next.id)),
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
		// A tap shows or hides the bars.
		Tapped: $ => {
			const reader = Option.getOrUndefined($.model.reader)
			if (reader === undefined) return $.model
			return $.evolve({reader: Option.some({...reader, bars: !reader.bars})})
		},
		Turned: ($, next) => {
			const model = rested($.model, next.page)
			if (model === $.model) return $.model
			return recordPage($, model)
		}
	}
})

export type OpmScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {readonly busy: boolean}

const app = shellApp({
	every: '1 minute',
	missing: 'Page not found',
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
