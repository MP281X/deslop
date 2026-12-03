import {Array, Boolean, Effect, Equal, Function, HashMap, HashSet, Option, Schema, Stream, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {isWide} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {goBack, observeRead, openItem, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {OpmReads, RetryCatalogue, saveProgress, watchManifest} from '#reads'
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
import {DecodedPage, UsePage, downloadPage, nativeFile, newRenderer} from '#downloads/screen.ts'
import {OpmRoute, libraryOf, seriesOf, targetOf, coverOf, emptyLibrary} from '#library/screen.ts'
import {Model, Message, readyChapter, chapterParts} from '#navigation/screen.ts'
import {denied} from '#offline/screen.ts'
import {registerChapters} from '#push/screen.ts'
import {imageOf, mountedPage, moved, readingWindow, visibleSaves} from '#reader/screen.ts'

const SCROLL = {scroll: false} as const
type Step = Component.Step<Model, Message, never, Save | RetryCatalogue>

const HOME = OpmRoute.Library({params: {}, search: {}})

function recordPage($: Step, model: Model) {
	const turn = visibleSaves(model)
	const next = $.set({
		...turn.model,
		nativeFiles: HashMap.filter(turn.model.nativeFiles, (file, index) => mountedPage(turn.model, index, file.src)),
		nativeLoaded: HashSet.intersection(turn.model.nativeLoaded, turn.model.loaded)
	})
	const resume = Boolean.match(turn.ready, {onFalse: Function.constUndefined, onTrue: () => readyChapter(next.model)})
	if (resume === undefined && Array.isReadonlyArrayEmpty(turn.updates)) return next
	return next.run(saveProgress(model, turn.updates, resume))
}

function movePage($: Step, direction: Direction) {
	const next = moved($.model, direction)
	if (next === $.model) return $
	return recordPage($, next)
}

function gesture($: Step, dx: number, dy: number) {
	if ($.model.reader === undefined) return $
	if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
		return movePage($, Boolean.match(dx > 0, {onFalse: Function.constant(-1), onTrue: Function.constant(1)}))
	}
	if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return $.evolve({reader: {...$.model.reader, bars: !$.model.reader.bars}})
	return $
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
		native: false,
		nativeFiles: HashMap.empty(),
		nativeLoaded: HashSet.empty(),
		nextManifest: AsyncResult.initial(),
		offline: undefined,
		places: HashMap.empty(),
		progress: AsyncResult.initial(),
		reader: readerFor($.props.route),
		readerVisit: 0,
		renderer: 0,
		route: $.props.route,
		searchText: '',
		shapes: HashMap.empty(),
		spread: false,
		widePages: HashSet.empty(),
		width: 0
	}),
	parts: chapterParts,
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
							Message.Account({
								generation: registry.get(reads.credentials),
								native: reads.native,
								offline: registry.get(reads.offline),
								result
							})
						)
					})
				)
			),
			Subscription.make(
				'reopen',
				Stream.unwrap(Effect.map(OpmReads, reads => Stream.drain(Stream.fromEffect(reads.reopen))))
			),
			target !== undefined && watchManifest(target, Message.Manifest),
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
			next !== undefined && watchManifest(next, Message.Manifest),
			...Array.map(readingWindow(state.model), page =>
				Subscription.make(`page:${page.index}`, [state.model.renderer, page.src] as const, deps =>
					Stream.map(downloadPage({...page, renderer: deps[0], src: deps[1]}), Message.PageFile)
				)
			),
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
			const model = {
				...$.model,
				account: next.result,
				generation: next.generation,
				...(!$.model.native && next.native && $.model.reader !== undefined && {listHidden: true}),
				native: next.native,
				offline: next.offline
			}
			if (denied(next.result)) return $.set(newRenderer(forgetChapters(model)))
			return $.set(model)
		},
		Back: $ => $.run(goBack($.model, HOME, {chapter: undefined})),
		Catalogue: ($, next) => {
			const model = catalogued($.model, next.catalogue)
			return $.set(Boolean.match(denied(next.catalogue), {onFalse: () => model, onTrue: () => newRenderer(model)}))
		},
		Chosen: ($, next) => {
			const mark = markedChapter($.model, next.id)
			if (mark !== undefined) return $.set(mark.model).run(saveProgress($.model, [mark.turn]))
			if (Schema.is(Series)(next.id)) {
				const route = libraryOf($.model.route)
				if (next.id === seriesOf(route)) return $.model
				return $.run(Command.asNoop(Router.patchSearch(OpmRoute, route, {chapter: undefined, series: next.id}, SCROLL)))
			}
			if (next.id === 'back') return $.run(goBack($.model, HOME, {chapter: undefined}))
			if (next.id === 'sidebar') {
				return recordPage($, {
					...$.model,
					coverWindow: undefined,
					covers: HashMap.empty(),
					listHidden: !$.model.listHidden
				}).viewTransition(['design-layout'])
			}
			if (next.id === 'next-page') return movePage($, 1)
			if (next.id === 'previous-page') return movePage($, -1)
			return $.model
		},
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
			const previous = $.model.coverWindow
			const current = Option.match(Option.fromUndefinedOr(next.half), {
				onNone: () => ({id: next.id, visible: next.visible}),
				onSome: half => {
					const halves = {
						...(Boolean.match(previous?.id === next.id, {
							onFalse: Function.constUndefined,
							onTrue: () => previous?.halves
						}) ?? {primary: [], secondary: []}),
						[half]: next.visible
					}
					return {halves, id: next.id, visible: Array.dedupe([...halves.primary, ...halves.secondary])}
				}
			})
			if (Equal.equals(previous, current)) return $.model
			return $.evolve({
				coverWindow: current,
				covers: HashMap.filter($.model.covers, (_src, id) => Array.contains(current.visible, id))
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
		ReaderLayout: ($, next) => {
			if ($.model.spread === next.spread) return $.model
			return recordPage($, {...$.model, spread: next.spread})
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
				listHidden: target !== undefined && ($.model.listHidden || (previous === undefined && $.model.native)),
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
