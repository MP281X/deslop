import {Command, Component, Mount, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Html} from '@effect/ui/html'

import {Array, Boolean, Effect, Equal, Function, HashMap, HashSet, Option, Schema, Stream, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'

import {chooseToolbar, isWide} from '@deslop/components/model'
import type {Absent} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {goBack, observeRead, openItem, readState, selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {OpmReads, OpmRoute, RetryCatalogue, libraryOf, registerChapters, saveProgress, seriesOf, targetOf} from '#reads'
import type {Save} from '#reads'

import {Series, keyOf} from '#chapters/contract.ts'
import type {ChapterIdentity, ChapterKey} from '#chapters/contract.ts'
import {
	PageAction,
	PageDevice,
	Pointer,
	bookOf,
	catalogued,
	chapterOf,
	chaptersFields,
	chaptersMessages,
	chaptersScreen,
	coverOf,
	denied,
	downloadPageFile,
	forgetChapters,
	imageOf,
	isChapter,
	manifested,
	markedChapter,
	mountedPage,
	moved,
	nextTargetOf,
	readerFor,
	usePageFile,
	visibleSaves
} from '#chapters/screen.ts'
import type {Direction} from '#chapters/screen.ts'
import {emptyLibrary, pageAspect} from '#chapters/shared.ts'

const SCROLL = {scroll: false} as const
// A press keeps its pointer, so the swipe ends on the reader wherever it goes.
const CAPTURE: Html.PointerDownOptions = {capturePointer: true}

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
type PageFile = typeof PageFile.Type
const PageFile = Schema.Struct({src: Schema.String, uri: Schema.String})
const PageLocation = {index: Schema.Natural, renderer: Schema.Natural, src: Schema.String}
// The screen's model and messages: the chapters' part, and the page's own. The shell owns the clock and the sign-in.
type Model = typeof Model.Type
const Model = Schema.Struct({
	...chaptersFields,
	account: AccountRead,
	generation: Schema.Natural,
	hasListBehind: Schema.Boolean,
	height: Schema.Finite,
	listHidden: Schema.Boolean,
	nativeFiles: Schema.HashMap(Schema.Natural, PageFile),
	nativeLoaded: Schema.HashSet(Schema.Natural),
	renderer: Schema.Natural,
	route: OpmRoute,
	width: Schema.Finite
})

const Message = UiSchema.TaggedEnum({
	...chaptersMessages,
	Account: {generation: Schema.Natural, result: AccountRead},
	Back: {},
	Chosen: {id: Schema.String},
	Image: {
		...chaptersMessages.Image,
		renderer: Schema.optionalKey(Schema.Natural),
		uri: Schema.optionalKey(Schema.String)
	},
	Layout: {height: Schema.Finite, width: Schema.Finite},
	PageAction: {...PageLocation, action: PageAction, uri: Schema.String},
	PageFile: {...PageLocation, uri: Schema.UndefinedOr(Schema.String)},
	Route: {route: OpmRoute},
	Select: {id: Schema.String}
})

type Message = typeof Message.Type
type Step = Component.Step<Model, Message, never, Save | RetryCatalogue>

const HOME = OpmRoute.Library({params: {}, search: {}})

const DownloadPage = Mount.makeStream('Opm/DownloadPage', {args: PageLocation}, (_node, page) =>
	Stream.unwrap(
		Effect.map(
			Effect.serviceOption(PageDevice),
			Option.match({
				onNone: () => Stream.empty,
				onSome: device =>
					Stream.unwrap(
						Effect.map(Effect.option(downloadPageFile(device, page.src)), uri =>
							Stream.concat(Stream.make(Message.PageFile({...page, uri: Option.getOrUndefined(uri)})), Stream.never)
						)
					)
			})
		)
	)
)

const UsePage = Command.make('Opm/UsePage', {args: {action: PageAction, uri: Schema.String}}, request =>
	Effect.flatMap(
		Effect.serviceOption(PageDevice),
		Option.match({
			onNone: () => Effect.succeed(Component.noop),
			onSome: Effect.fnUntraced(function* (device) {
				yield* Effect.ignore(usePageFile(device, request.action, request.uri), {log: 'Warn'})
				return Component.noop
			})
		})
	)
)

type Swipe = typeof Swipe.Type
const Swipe = Schema.Struct({dx: Schema.Finite, dy: Schema.Finite})

type Dimensions = typeof Dimensions.Type
// What a native picture reports once it loads: the size of its source.
const Dimensions = Schema.Struct({source: Schema.Struct({height: Schema.Finite, width: Schema.Finite})})

type Layout = typeof Layout.Type
const Layout = Schema.Struct({layout: Schema.Struct({height: Schema.Finite, width: Schema.Finite})})
type SearchValue = typeof SearchValue.Type
const SearchValue = Schema.Struct({value: Schema.String})

// A press the reader follows: where a pointer went down, came up or was lost, but only a main-button press starts one.
function pointerMessage(event: string, press: typeof Pointer.Type) {
	const place = {pointerId: press.pointerId, x: press.x, y: press.y}
	if (event === 'pointercancel') return Message.PointerCancel({pointerId: press.pointerId})
	if (event === 'pointerup') return Message.PointerUp(place)
	if (press.button === 0) return Message.PointerDown(place)
	return undefined
}

function recordPage($: Step, model: Model) {
	const turn = visibleSaves(model)
	const next = $.set({
		...turn.model,
		nativeFiles: HashMap.filter(turn.model.nativeFiles, (file, index) => mountedPage(turn.model, index, file.src)),
		nativeLoaded: HashSet.intersection(turn.model.nativeLoaded, turn.model.loaded)
	})
	if (Array.isReadonlyArrayEmpty(turn.updates)) return next
	return next.run(saveProgress(model, turn.updates))
}

function newRenderer(model: Model) {
	return {...model, nativeFiles: HashMap.empty(), nativeLoaded: HashSet.empty(), renderer: model.renderer + 1}
}

function nativeFile(model: Model, index: number, src: string) {
	const file = Option.getOrUndefined(HashMap.get(model.nativeFiles, index))
	if (file?.src === src) return file.uri
	return undefined
}

function readyChapter(model: Model) {
	const target = targetOf(model.route)
	const page = model.reader?.page
	if (target === undefined || page === undefined || !HashSet.has(model.nativeLoaded, page)) return undefined
	// Only a manifest can put a chapter in the strip. Its prefetched art is not ready until that chapter is current.
	return {number: Option.getOrElse(model.reader?.inView ?? Option.none(), () => target.number), series: target.series}
}

function movePage($: Step, direction: Direction) {
	const next = moved($.model, direction)
	if (next === $.model) return $
	return recordPage($, next)
}

function watchManifest(chapter: ChapterIdentity) {
	const key = keyOf(chapter)
	return Subscription.make(`manifest:${key}`, key, () =>
		observeRead(
			OpmReads.useSync(reads => reads.manifestAtom(chapter)),
			result => Message.Manifest({key, result})
		)
	)
}

function gesture($: Step, dx: number, dy: number) {
	if ($.model.reader === undefined) return $
	if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
		return movePage($, Boolean.match(dx > 0, {onFalse: Function.constant(-1), onTrue: Function.constant(1)}))
	}
	if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return $.evolve({reader: {...$.model.reader, bars: !$.model.reader.bars}})
	return $
}

// The choices in the series menu and the toolbar.
function choose($: Step, id: string) {
	const mark = markedChapter($.model, id)
	if (mark !== undefined) return $.set(mark.model).run(saveProgress($.model, [mark.turn]))
	if (Schema.is(Series)(id)) {
		const route = libraryOf($.model.route)
		if (id === seriesOf(route)) return $.model
		return $.run(Command.asNoop(Router.patchSearch(OpmRoute, route, {chapter: undefined, series: id}, SCROLL)))
	}
	if (id === 'back') return $.run(goBack($.model, HOME, {chapter: undefined}))
	if (id === 'sidebar') {
		return recordPage($, {
			...$.model,
			coverWindow: undefined,
			covers: HashMap.empty(),
			listHidden: !$.model.listHidden
		}).viewTransition(['design-layout'])
	}
	if (id === 'next-page') return movePage($, 1)
	if (id === 'previous-page') return movePage($, -1)
	return $.model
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
		library: emptyLibrary,
		listHidden: false,
		loaded: HashSet.empty(),
		manifest: AsyncResult.initial(),
		nativeFiles: HashMap.empty(),
		nativeLoaded: HashSet.empty(),
		nextManifest: AsyncResult.initial(),
		places: HashMap.empty(),
		progress: AsyncResult.initial(),
		reader: readerFor($.props.route),
		readerVisit: 0,
		renderer: 0,
		route: $.props.route,
		searchText: '',
		shapes: HashMap.empty(),
		widePages: HashSet.empty(),
		width: 0
	}),
	parts: (p, model) => {
		const viewer = AsyncResult.value(model.account)
		const target = targetOf(model.route)
		const reads = [model.account, model.catalogue, model.manifest, model.nextManifest, model.progress]
		const failed =
			Option.contains(readState([model.account]), 'failed') ||
			(target === undefined && Option.contains(readState([model.catalogue]), 'failed'))
		const chapters = chaptersScreen(model, p.props.now, Option.isSome(viewer))
		return {
			...chapters,
			choose: p.part(chooseToolbar<Message>(Message.Chosen)),
			clearSearch: p.part((el, event: string) => el.on(event, Message.SearchText({series: chapters.series, text: ''}))),
			failed,
			gesture: p.part((el, event: string) =>
				el.on(event, payload => {
					if (event === 'press') return Message.Gesture({dx: 0, dy: 0})
					return pipe(
						Schema.decodeUnknownOption(Swipe)(payload),
						Option.map(swipe => Message.Gesture(swipe)),
						Option.getOrUndefined
					)
				})
			),
			pageAction: p.part(
				(el, event: string, idOf: (payload: unknown) => string | Absent, index: number, src: string, uri: string) =>
					el.on(event, payload => {
						const action = idOf(payload)
						if (Schema.is(PageAction)(action)) {
							return Message.PageAction({action, index, renderer: model.renderer, src, uri})
						}
						return undefined
					})
			),
			pages: Array.map(chapters.pages, page => ({
				...page,
				file: nativeFile(model, page.index, page.src),
				nativeLoaded: HashSet.has(model.nativeLoaded, page.index)
			})),
			pointer: p.part((el, event: string) =>
				el.on(
					event,
					payload =>
						pipe(
							Schema.decodeUnknownOption(Pointer)(payload),
							Option.flatMap(press => Option.fromUndefinedOr(pointerMessage(event, press))),
							Option.getOrUndefined
						),
					Boolean.match(event === 'pointerdown', {onFalse: Function.constUndefined, onTrue: Function.constant(CAPTURE)})
				)
			),
			readerGeneration: model.generation,
			reads,
			readyChapter: readyChapter(model),
			renderer: model.renderer,
			resize: p.part((el, event: string) =>
				el.on(event, payload =>
					pipe(
						Schema.decodeUnknownOption(Layout)(payload),
						Option.map(found => Message.Layout(found.layout)),
						Option.getOrUndefined
					)
				)
			),
			retryCatalogue: p.part((el, event: string) => el.on(event, Message.RetryCatalogue())),
			retryPage: p.part((el, event: string, src: string) => el.on(event, Message.RetryPage({src}))),
			// A chapters read that failed is what the page shows, before a route it does not answer.
			routeMissing: OpmRoute.isAnyOf(['NotFound'])(model.route) && !failed,
			searchInput: p.part((el, event: string) =>
				el.on(event, payload => {
					if (Schema.is(SearchValue)(payload)) return Message.SearchText({series: chapters.series, text: payload.value})
					return undefined
				})
			),
			searchText: model.searchText,
			selection: selection(p, {
				back: Message.Back(),
				id: Option.getOrUndefined(Option.map(Option.fromUndefinedOr(target), keyOf)),
				open: target !== undefined,
				select: id => Message.Select({id})
			}),
			settle: p.part((el, event: string, id: ChapterKey, src: string) => el.on(event, Message.CoverSettled({id, src}))),
			shape: p.part((el, event: string, index: number, src: string, renderer: number, uri: string) =>
				el.on(event, payload => {
					if (event === 'error') return Message.Image({aspect: 0, index, renderer, src, uri})
					return pipe(
						Schema.decodeUnknownOption(Dimensions)(payload),
						Option.map(size =>
							Message.Image({aspect: pageAspect(size.source.width, size.source.height), index, renderer, src, uri})
						),
						Option.getOrUndefined
					)
				})
			),
			signOut: Option.exists(viewer, account => account.signOut),
			watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount))
		}
	},
	subscriptions: state => {
		const target = targetOf(state.model.route)
		const next = nextTargetOf(state.model)
		return [
			Router.subscription(OpmRoute, state.model.route, route => Message.Route({route})),
			Subscription.make(
				'account',
				Stream.unwrap(
					Effect.gen(function* () {
						const reads = yield* OpmReads
						const registry = yield* AtomRegistry.AtomRegistry
						return observeRead(reads.account, result =>
							Message.Account({generation: registry.get(reads.credentials), result})
						)
					})
				)
			),
			target !== undefined && watchManifest(target),
			Subscription.make(
				'catalogue',
				observeRead(
					OpmReads.useSync(reads => reads.chaptersAtom),
					catalogue => Message.Catalogue({catalogue})
				)
			),
			Subscription.make(
				'progress',
				Stream.unwrap(
					Effect.map(OpmReads, reads =>
						Stream.merge(
							Stream.drain(observeRead(reads.progressAtom, Function.identity)),
							observe(reads.progressViewAtom, Message.Progress)
						)
					)
				)
			),
			next !== undefined && watchManifest(next),
			Subscription.make('push-registration', registerChapters),
			target !== undefined &&
				state.model.reader !== undefined &&
				state.model.reader.page === undefined &&
				!state.model.reader.expired &&
				Subscription.make('unknown-chapter', keyOf(target), () =>
					Stream.fromEffect(Effect.as(Effect.sleep('10 seconds'), Message.Expired({chapter: target})))
				)
		]
	},
	update: {
		Account: ($, next) => {
			const model = {...$.model, account: next.result, generation: next.generation}
			if (denied(next.result)) return $.set(newRenderer(forgetChapters(model)))
			return $.set(model)
		},
		Back: $ => $.run(goBack($.model, HOME, {chapter: undefined})),
		Catalogue: ($, next) => {
			const model = catalogued($.model, next.catalogue)
			return $.set(Boolean.match(denied(next.catalogue), {onFalse: () => model, onTrue: () => newRenderer(model)}))
		},
		Chosen: ($, next) => choose($, next.id),
		CoverSettled: ($, next) => {
			if (
				!Array.contains($.model.coverWindow?.visible ?? [], next.id) ||
				!Option.contains(coverOf($.model, next.id), next.src)
			) {
				return $.model
			}
			return $.evolve({covers: HashMap.set($.model.covers, next.id, next.src)})
		},
		CoversVisible: ($, next) => {
			if ($.model.coverWindow?.id === next.id && Equal.equals($.model.coverWindow.visible, next.visible)) return $.model
			return $.evolve({
				coverWindow: {id: next.id, visible: next.visible},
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
		Gesture: ($, next) => gesture($, next.dx, next.dy),
		Image: ($, message) => {
			if (
				message.renderer !== undefined &&
				(message.renderer !== $.model.renderer || message.uri !== nativeFile($.model, message.index, message.src))
			) {
				return $.model
			}
			const model = imageOf($.model, message)
			if (model === $.model) return $.model
			if (message.renderer === undefined) return recordPage($, model)
			if (message.aspect <= 0) {
				return recordPage($, {...model, nativeFiles: HashMap.remove(model.nativeFiles, message.index)})
			}
			return recordPage($, {...model, nativeLoaded: HashSet.add(model.nativeLoaded, message.index)})
		},
		Layout: ($, message) => {
			if (message.width === $.model.width && message.height === $.model.height) return $.model
			const wide = isWide($.model) !== isWide(message)
			const laidOut = {
				...$.model,
				...(wide && {coverWindow: undefined, covers: HashMap.empty()}),
				height: message.height,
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
			return $.set(model)
		},
		PageAction: ($, next) => {
			if (
				next.renderer !== $.model.renderer ||
				!mountedPage($.model, next.index, next.src, true) ||
				!HashSet.has($.model.nativeLoaded, next.index) ||
				nativeFile($.model, next.index, next.src) !== next.uri
			) {
				return $.model
			}
			return $.run(UsePage.make({action: next.action, uri: next.uri}))
		},
		PageFile: ($, next) => {
			if (next.renderer !== $.model.renderer || !mountedPage($.model, next.index, next.src)) return $.model
			if (next.uri === undefined) return recordPage($, imageOf($.model, {...next, aspect: 0}))
			return $.evolve({nativeFiles: HashMap.set($.model.nativeFiles, next.index, {src: next.src, uri: next.uri})})
		},
		PointerCancel: ($, cancel) => {
			if ($.model.reader?.press?.pointerId !== cancel.pointerId) return $.model
			return $.evolve({reader: {...$.model.reader, press: undefined}})
		},
		PointerDown: ($, press) => {
			if ($.model.reader === undefined || $.model.reader.press !== undefined) return $.model
			return $.evolve({reader: {...$.model.reader, press: {pointerId: press.pointerId, x: press.x, y: press.y}}})
		},
		PointerUp: ($, release) => {
			if ($.model.reader?.press?.pointerId !== release.pointerId) return $.model
			const dx = release.x - $.model.reader.press.x
			const dy = release.y - $.model.reader.press.y
			return gesture($.evolve({reader: {...$.model.reader, press: undefined}}), dx, dy)
		},
		Progress: ($, next) => {
			const model = {...$.model, places: next.places, progress: next.progress}
			if (denied(next.progress)) return $.set(newRenderer(forgetChapters(model)))
			return $.set(model)
		},
		RetryCatalogue: $ => $.run(Command.asNoop(RetryCatalogue.make({}))),
		RetryPage: ($, next) => $.evolve({failed: HashSet.remove($.model.failed, next.src)}),
		Route: ($, next) => {
			const previous = targetOf($.model.route)
			const target = targetOf(next.route)
			const changedSeries = seriesOf($.model.route) !== seriesOf(next.route)
			const route = {route: next.route, ...(changedSeries && {searchText: ''})}
			if (previous?.number === target?.number && previous?.series === target?.series) {
				return $.evolve({...(changedSeries && {coverWindow: undefined, covers: HashMap.empty()}), ...route})
			}
			const result = $.evolve({
				coverWindow: undefined,
				covers: HashMap.empty(),
				hasListBehind: target !== undefined && (previous === undefined || $.model.hasListBehind),
				listHidden: target !== undefined && $.model.listHidden,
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
			if (next.series !== seriesOf($.model.route)) return $.model
			return $.evolve({searchText: next.text})
		},
		Select: ($, next) => {
			if (!OpmRoute.isAnyOf(['Library'])($.model.route)) return $.model
			return Option.match(chapterOf($.model, next.id), {
				onNone: () => $.model,
				onSome: chapter => $.run(openItem($.model.route, isChapter, {chapter: chapter.number, series: chapter.series}))
			})
		}
	}
})

export type OpmScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {readonly busy: boolean}

const app = shellApp({
	every: '1 minute',
	missing: 'Page not found',
	name: 'OPM',
	props: Schema.Struct({route: OpmRoute}),
	screen: Screen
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

// The page measures its own size, which decides how many panes it draws.
export function resized(size: {readonly height: number; readonly width: number}) {
	return Message.Layout(size)
}

// A page's picture reports its shape once it loads, or none when it failed.
export function imaged(index: number, src: string, aspect: number) {
	return Message.Image({aspect, index, src})
}

export function downloadPage(index: number, src: string, renderer: number) {
	return DownloadPage({index, renderer, src})
}

export function visibleCovers(id: string, visible: readonly ChapterKey[]) {
	return Message.CoversVisible({id, visible})
}

export function coverSettled(id: ChapterKey, src: string) {
	return Message.CoverSettled({id, src})
}
