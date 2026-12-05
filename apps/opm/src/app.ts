import {Array, Boolean, Equal, Function, HashMap, HashSet, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router} from 'effect/ui'
import type {View} from 'effect/ui'

import {isWide} from '@deslop/components/model'
import {goBack, openItem, shellApp, slide, workspaceNavigation} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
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
import {DecodedPage, UsePage, nativeFile, newRenderer} from '#downloads/screen.ts'
import {OpmRoute, libraryOf, listedOf, seriesOf, targetOf, coverOf, emptyLibrary} from '#library/screen.ts'
import {Model, Message, readyChapter, chapterParts, chapterSubscriptions} from '#navigation/screen.ts'
import {denied} from '#offline/screen.ts'
import {imageOf, mountedPage, moved, rested, visibleSaves} from '#reader/screen.ts'

const SCROLL = {scroll: false} as const
type Step = Component.Step<Model, Message, never, RepairChapter | RetryCatalogue | RetryManifest | Save>

// A cover's load settles only while its row is visible and still shows that source.
function coverShown(model: Model, cover: {readonly id: ChapterKey; readonly src: string}) {
	return (
		Array.contains(model.coverWindow?.visible ?? [], cover.id) && Option.contains(coverOf(model, cover.id), cover.src)
	)
}

const HOME = OpmRoute.Library({params: {}, search: {}})

// The home is the top level, the list of every chapter and a chapter below it.
function routeDepth(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route)) return undefined
	if (route.search.pane === undefined && route.search.chapter === undefined) return 0
	return 1
}

// Returning from the list or a chapter to the home goes back in history when the home is the page before it.
const navigation = workspaceNavigation(
	OpmRoute,
	routeDepth,
	(previous, target) => routeDepth(previous) === 0 && seriesOf(previous) === seriesOf(target)
)

// Back closes the chapter, then the list of every chapter.
function closeChapter($: Step) {
	return $.run(
		goBack(
			{...$.model, hasListBehind: !$.model.native && $.model.hasListBehind},
			HOME,
			Boolean.match($.model.reader === undefined, {
				onFalse: () => ({chapter: undefined}),
				onTrue: () => ({chapter: undefined, pane: undefined})
			})
		)
	)
}

function recordPage($: Step, model: Model) {
	const turn = visibleSaves(model)
	const next = $.set({
		...turn.model,
		nativeFiles: HashMap.filter(turn.model.nativeFiles, (file, index) => mountedPage(turn.model, index, file.src)),
		nativeLoaded: HashSet.intersection(turn.model.nativeLoaded, turn.model.loaded)
	})
	const resume = Boolean.match(turn.ready, {onFalse: Function.constUndefined, onTrue: () => readyChapter(next.model)})
	if (resume === undefined && Array.isReadonlyArrayEmpty(turn.updates)) return next
	return next
		.evolve({resumes: {...model.resumes, ...(resume !== undefined && {[resume.series]: resume.number})}})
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
		coverWindow: undefined,
		covers: HashMap.empty(),
		failed: HashSet.empty(),
		generation: 0,
		hasListBehind: false,
		height: 0,
		innerReader: false,
		library: emptyLibrary,
		listHidden: false,
		loaded: HashSet.empty(),
		manifest: AsyncResult.initial(),
		native: false,
		nativeFiles: HashMap.empty(),
		nativeLoaded: HashSet.empty(),
		nextManifest: AsyncResult.initial(),
		offline: undefined,
		places: HashMap.empty(),
		progress: AsyncResult.initial(),
		reader: readerFor($.props.route),
		readerSize: {height: 0, width: 0},
		readerVisit: 0,
		renderer: 0,
		resumes: {},
		route: $.props.route,
		searchText: '',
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
				resumes: Boolean.match(next.generation === $.model.generation, {
					onFalse: () => next.resumes,
					onTrue: () => ({...next.resumes, ...$.model.resumes})
				})
			}
			if (denied(next.result)) return $.set(newRenderer(forgetChapters({...model, resumes: {}})))
			return $.set(model)
		},
		Back: closeChapter,
		Catalogue: ($, next) => {
			const model = catalogued($.model, next.catalogue)
			const step = $.set(
				Boolean.match(denied(next.catalogue), {onFalse: () => model, onTrue: () => newRenderer(model)})
			)
			// Chapters that arrive in a list already drawn slide in, on the web, as the browser does a layout change.
			if ($.model.native || !Option.isSome(AsyncResult.value($.model.catalogue)) || model.library === $.model.library) {
				return step
			}
			return step.viewTransition(['design-layout'])
		},
		Chosen: ($, next) => {
			const mark = markedChapter($.model, next.id)
			if (mark !== undefined) return $.set(mark.model).run(saveProgress($.model, [mark.turn]))
			const series = next.id
			if (Schema.is(Series)(series)) {
				const route = libraryOf($.model.route)
				if (series === seriesOf(route)) return $.model
				const chapter = Boolean.match($.model.native || isWide($.model), {
					onFalse: Function.constUndefined,
					onTrue: () => $.model.resumes[series]
				})
				return $.run(Command.asNoop(Router.patchSearch(OpmRoute, route, {chapter, series}, SCROLL)))
			}
			if (next.id === 'back') return closeChapter($)
			// The logo or icon opens the list of every chapter from the home, and from there or from a chapter goes home.
			if (next.id === 'chapters') {
				if (listedOf($.model.route) || $.model.reader !== undefined) {
					return $.run(
						navigation.issue(
							'back',
							$.model.route,
							OpmRoute.Library({params: {}, search: {series: libraryOf($.model.route).search.series}})
						)
					)
				}
				return $.run(openItem($.model.route, isChapter, {pane: 'chapters'}))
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
			if (Equal.equals($.model.coverWindow, coverWindow)) return $.model
			return $.evolve({
				coverWindow,
				covers: HashMap.filter($.model.covers, (_src, id) => Array.contains(next.visible, id))
			})
		},
		Expired: ($, next) => {
			const target = targetOf($.model.route)
			if ($.model.reader === undefined || target === undefined || keyOf(next.chapter) !== keyOf(target)) {
				return $.model
			}
			return $.evolve({reader: {...$.model.reader, expired: true}})
		},
		Image: ($, message) => {
			if (
				message.renderer !== undefined &&
				(message.renderer !== $.model.renderer || message.uri !== nativeFile($.model, message.index, message.src)?.uri)
			) {
				return $.model
			}
			const model = imageOf($.model, message)
			if (model === $.model) return $.model
			if (message.uri === undefined) return recordPage($, model)
			const success = message.aspect > 0
			const update = Boolean.match(success, {
				onFalse: () => ({...model, nativeFiles: HashMap.remove(model.nativeFiles, message.index)}),
				onTrue: () => ({...model, nativeLoaded: HashSet.add(model.nativeLoaded, message.index)})
			})
			return recordPage($.run(DecodedPage.make({success, uri: message.uri})), update)
		},
		Layout: ($, message) => {
			if (message.width === $.model.width && message.height === $.model.height) return $.model
			const wide = isWide($.model) !== isWide(message)
			const laidOut = {
				...$.model,
				...(wide && !$.model.native && {coverWindow: undefined, covers: HashMap.empty()}),
				height: message.height,
				spread: $.model.innerReader && bookOf(message),
				width: message.width
			}
			const next = recordPage($, Boolean.match(wide, {onFalse: () => laidOut, onTrue: () => newRenderer(laidOut)}))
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
			// A pager waiting at the edge goes on into the chapter once its pages come.
			if (model.reader?.edge === true && model.reader.strip.length > ($.model.reader?.strip.length ?? 0)) {
				return recordPage($, moved(model, 1))
			}
			return $.set(model)
		},
		PageAction: ($, next) => {
			if (
				next.renderer !== $.model.renderer ||
				!mountedPage($.model, next.index, next.src, true) ||
				!HashSet.has($.model.nativeLoaded, next.index) ||
				nativeFile($.model, next.index, next.src)?.uri !== next.uri
			) {
				return $.model
			}
			return $.run(UsePage.make({action: next.action, uri: next.uri}))
		},
		PageFile: ($, next) => {
			if (next.renderer !== $.model.renderer || !mountedPage($.model, next.index, next.src)) return $.model
			const model = {...$.model, nativeFiles: HashMap.set($.model.nativeFiles, next.index, next)}
			if (next.uri === undefined) return recordPage($, imageOf(model, {...next, aspect: 0}))
			return $.set(model)
		},
		Progress: ($, next) => {
			const model = {...$.model, places: next.places, progress: next.progress}
			if (denied(next.progress)) return $.set(newRenderer(forgetChapters(model)))
			return $.set(model)
		},
		ReaderLayout: ($, next) => {
			const model = {...$.model, innerReader: next.innerReader, readerSize: next.size, spread: next.spread}
			if ($.model.spread !== next.spread) return recordPage($, model)
			if ($.model.innerReader === next.innerReader && Equal.equals($.model.readerSize, next.size)) return $.model
			return $.set(model)
		},
		RetryCatalogue: $ => $.run(Command.asNoop(RetryCatalogue.make({}))),
		RetryChapter: ($, next) => {
			const chapter = Boolean.match(next.next, {
				onFalse: () => targetOf($.model.route),
				onTrue: () => nextTargetOf($.model)
			})
			if (chapter === undefined) return $.model
			return $.run(Command.asNoop(RetryManifest.make({chapter})))
		},
		// A page that failed to download is asked for again by a new renderer, which restarts every page's download.
		RetryPage: ($, next) => {
			const model = {...$.model, failed: HashSet.remove($.model.failed, next.src)}
			return $.set(Boolean.match($.model.native, {onFalse: () => model, onTrue: () => newRenderer(model)}))
		},
		Route: ($, next) => {
			const previous = targetOf($.model.route)
			const target = targetOf(next.route)
			const changedSeries = seriesOf($.model.route) !== seriesOf(next.route)
			const route = {route: next.route, ...(changedSeries && {searchText: ''})}
			if (previous?.number === target?.number && previous?.series === target?.series) {
				return $.evolve({...(changedSeries && {coverWindow: undefined, covers: HashMap.empty()}), ...route})
			}
			const result = $.evolve({
				...(changedSeries && {coverWindow: undefined, covers: HashMap.empty()}),
				hasListBehind: target !== undefined && !changedSeries && (previous === undefined || $.model.hasListBehind),
				listHidden: false,
				loaded: HashSet.empty(),
				manifest: AsyncResult.initial(),
				nativeFiles: HashMap.empty(),
				nativeLoaded: HashSet.empty(),
				nextManifest: AsyncResult.initial(),
				reader: readerFor(next.route),
				readerVisit: $.model.readerVisit + 1,
				renderer: $.model.renderer + 1,
				...route
			})
			if (previous !== undefined && target !== undefined) return result.viewTransition(['design-layout'])
			return slide(result, isChapter, $.model.route, next.route)
		},
		SearchText: ($, next) => {
			if (next.series !== seriesOf($.model.route) || next.text === $.model.searchText) return $.model
			return $.evolve({...($.model.native && {coverWindow: undefined, covers: HashMap.empty()}), searchText: next.text})
		},
		Select: ($, next) => {
			if (!OpmRoute.isAnyOf(['Library'])($.model.route)) return $.model
			return pipe(
				$.model.library.entries,
				HashMap.get(ChapterKey.make(next.id)),
				Option.match({
					onNone: () => $.model,
					onSome: chapter =>
						$.evolve({...($.model.native && {interactiveChapter: keyOf(chapter)})}).run(
							openItem($.model.route, isChapter, {chapter: chapter.number, series: chapter.series})
						)
				})
			)
		},
		// A tap shows or hides the bars, and the list beside the page.
		Tapped: $ => {
			if ($.model.reader === undefined) return $.model
			return $.evolve({
				...($.model.innerReader && {listHidden: !$.model.listHidden}),
				reader: {...$.model.reader, bars: !$.model.reader.bars}
			})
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
				screen.accountSignOut.press(screen.choose(el, event, idOf), event, payload => idOf(payload) === 'sign-out')
		})
	)
}
