import {Array, Boolean, Function, HashSet, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'
import type {Mount, View, Component} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {chooseToolbar} from '@deslop/components/model'
import type {Absent} from '@deslop/components/model'
import {readState, selection} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import type {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {ChapterKey, keyOf} from '#chapters/contract.ts'
import type {CoverHalf} from '#chapters/screen.ts'
import {Pointer, chaptersFields, chaptersMessages} from '#chapters/screen.ts'
import {NativeArt, PageAction, PageLocation, nativeFile, pageAspect} from '#downloads/screen.ts'
import {OpmRoute, targetOf} from '#library/screen.ts'
import {chaptersScreen} from '#reader/screen.ts'

// A press keeps its pointer, so the swipe ends on the reader wherever it goes.
const CAPTURE: Html.PointerDownOptions = {capturePointer: true}

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
// The screen's model and messages: the chapters' part, and the page's own. The shell owns the clock and the sign-in.
export type Model = typeof Model.Type
export const Model = Schema.Struct({
	...chaptersFields,
	account: AccountRead,
	generation: Schema.Natural,
	hasListBehind: Schema.Boolean,
	height: Schema.Finite,
	interactiveChapter: Schema.optionalKey(ChapterKey),
	listHidden: Schema.Boolean,
	...NativeArt.fields,
	offline: Schema.UndefinedOr(Schema.Boolean),
	route: OpmRoute,
	width: Schema.Finite
})

export const Message = UiSchema.TaggedEnum({
	...chaptersMessages,
	Account: {
		generation: Schema.Natural,
		native: Schema.Boolean,
		offline: Schema.UndefinedOr(Schema.Boolean),
		result: AccountRead
	},
	Back: {},
	Chosen: {id: Schema.String},
	Image: {
		...chaptersMessages.Image,
		renderer: Schema.optionalKey(Schema.Natural),
		uri: Schema.optionalKey(Schema.String)
	},
	Layout: {height: Schema.Finite, width: Schema.Finite},
	PageAction: {...PageLocation, action: PageAction, uri: Schema.String},
	PageFile: {...PageLocation, network: Schema.Boolean, uri: Schema.UndefinedOr(Schema.String)},
	ReaderLayout: {spread: Schema.Boolean},
	Route: {route: OpmRoute},
	Select: {id: Schema.String}
})

export type Message = typeof Message.Type

type CoverRange = typeof CoverRange.Type
const CoverRange = Schema.Struct({first: Schema.Int, last: Schema.Int, revision: Schema.Int})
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

export function readyChapter(model: Model) {
	const target = targetOf(model.route)
	const page = model.reader?.page
	if (target === undefined || page === undefined || !HashSet.has(model.nativeLoaded, page)) return undefined
	// Only a manifest can put a chapter in the strip. Its prefetched art is not ready until that chapter is current.
	return {number: Option.getOrElse(model.reader?.inView ?? Option.none(), () => target.number), series: target.series}
}

// The choices in the series menu and the toolbar.

export function chapterParts(
	p: Component.PartsHelper<Message, {readonly now: DateTimeUtcFromFiniteMillis}, View.Elements>,
	model: Model
) {
	const viewer = AsyncResult.value(model.account)
	const target = targetOf(model.route)
	const reads = [model.account, model.catalogue, model.manifest, model.nextManifest, model.progress]
	const failed =
		(model.offline === undefined && Option.contains(readState([model.account]), 'failed')) ||
		(target === undefined && Option.contains(readState([model.catalogue]), 'failed'))
	const chapters = chaptersScreen(model, p.props.now, model.offline !== undefined || Option.isSome(viewer))
	return {
		...chapters,
		choose: p.part(chooseToolbar<Message>(Message.Chosen)),
		clearSearch: p.part((el, event: string) => el.on(event, Message.SearchText({series: chapters.series, text: ''}))),
		coverRange: p.part(
			(el, id: string, rows: readonly (readonly ChapterKey[])[], half: CoverHalf | Absent, shelf?: ChapterKey) =>
				el.on('windowChange', payload => {
					if (!Schema.is(CoverRange)(payload) || payload.revision !== 0 || payload.first < 0) return undefined
					const visible = pipe(
						rows,
						Array.drop(payload.first),
						Array.take(payload.last - payload.first + 1),
						Array.flatten
					)
					if (shelf === undefined) return Message.CoversVisible({...(half !== undefined && {half}), id, visible})
					return Message.CoversVisible({
						...(half !== undefined && {half}),
						id,
						visible: Array.dedupe([shelf, ...visible])
					})
				})
		),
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
		interactiveChapter: target !== undefined && keyOf(target) === model.interactiveChapter,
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
		pages: Array.map(chapters.pages, page => {
			const file = nativeFile(model, page.index, page.src)
			return {
				...page,
				file: file?.uri,
				nativeLoaded: HashSet.has(model.nativeLoaded, page.index),
				network: file?.network === true || model.offline !== undefined
			}
		}),
		pointer: p.part((el, event: string) =>
			el.on(
				event,
				payload =>
					Option.match(Schema.decodeUnknownOption(Pointer)(payload), {
						onNone: Function.constUndefined,
						onSome: press => {
							const place = {pointerId: press.pointerId, x: press.x, y: press.y}
							if (event === 'pointercancel') return Message.PointerCancel({pointerId: press.pointerId})
							if (event === 'pointerup') return Message.PointerUp(place)
							if (press.button === 0) return Message.PointerDown(place)
							return undefined
						}
					}),
				Boolean.match(event === 'pointerdown', {onFalse: Function.constUndefined, onTrue: Function.constant(CAPTURE)})
			)
		),
		readerGeneration: model.generation,
		readerLayout: p.part((el, inner: boolean) =>
			el.on('layout', payload => {
				if (!Schema.is(Layout)(payload)) return undefined
				return Message.ReaderLayout({spread: inner && payload.layout.width > payload.layout.height})
			})
		),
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
		signOut: model.offline ?? Option.exists(viewer, account => account.signOut),
		watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount))
	}
}

// The page measures its own size, which decides how many panes it draws.
export function resized(size: {readonly height: number; readonly width: number}) {
	return Message.Layout(size)
}

// A page's picture reports its shape once it loads, or none when it failed.
export function imaged(index: number, src: string, aspect: number) {
	return Message.Image({aspect, index, src})
}

export function visibleCovers(id: string, visible: readonly ChapterKey[]) {
	return Message.CoversVisible({id, visible})
}

export function coverSettled(id: ChapterKey, src: string) {
	return Message.CoverSettled({id, src})
}
