import {Array, Boolean, Effect, Function, HashMap, HashSet, Number, Option, Schema, Stream, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Router, Subscription, UiSchema} from 'effect/ui'
import type {Mount, View, Component} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
import type {Absent, ToolbarAction} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {observeRead, readState, selection} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import type {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {OpmReads, watchManifest} from '#reads'

import {ChapterKey, keyOf} from '#chapters/contract.ts'
import {chaptersFields, chaptersMessages, emptyPositions, nextTargetOf} from '#chapters/screen.ts'
import {SeriesResumes, bookOf} from '#chapters/shared.ts'
import {NativeArt, PageAction, PageLocation, downloadPage, nativeFile, pageAspect} from '#downloads/screen.ts'
import {OpmRoute, libraryOf, listedOf, placeOf, targetOf} from '#library/screen.ts'
import {registerChapters} from '#push/screen.ts'
import {chaptersScreen, readingWindow} from '#reader/screen.ts'

type Layout = typeof Layout.Type
const Layout = Schema.Struct({layout: Schema.Struct({height: Schema.Finite, width: Schema.Finite})})

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
// The screen's model and messages: the chapters' part, and the page's own. The shell owns the clock and the sign-in.
export type Model = typeof Model.Type
export const Model = Schema.Struct({
	...chaptersFields,
	account: AccountRead,
	generation: Schema.Natural,
	hasListBehind: Schema.Boolean,
	height: Schema.Finite,
	innerReader: Schema.Boolean,
	interactiveChapter: Schema.optionalKey(ChapterKey),
	listHidden: Schema.Boolean,
	...NativeArt.fields,
	offline: Schema.UndefinedOr(Schema.Boolean),
	readerSize: Layout.fields.layout,
	resumes: SeriesResumes,
	route: OpmRoute,
	width: Schema.Finite
})

export const Message = UiSchema.TaggedEnum({
	...chaptersMessages,
	Account: {
		generation: Schema.Natural,
		native: Schema.Boolean,
		offline: Schema.UndefinedOr(Schema.Boolean),
		result: AccountRead,
		resumes: SeriesResumes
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
	ReaderLayout: {innerReader: Schema.Boolean, size: Layout.fields.layout, spread: Schema.Boolean},
	Route: {route: OpmRoute},
	Select: {id: Schema.String}
})

export type Message = typeof Message.Type

type CoverRange = typeof CoverRange.Type
const CoverRange = Schema.Struct({first: Schema.Int, last: Schema.Int, revision: Schema.Int})
type Dimensions = typeof Dimensions.Type
// What a native picture reports once it loads: the size of its source.
const Dimensions = Schema.Struct({source: Schema.Struct({height: Schema.Finite, width: Schema.Finite})})

type PagerSelection = typeof PagerSelection.Type
// What the native pager reports once it rests: the key of its slot.
const PagerSelection = Schema.Struct({selection: Schema.String})

type SearchValue = typeof SearchValue.Type
const SearchValue = Schema.Struct({value: Schema.String})

export function readyChapter(model: Model) {
	const target = targetOf(model.route)
	const page = model.reader?.page
	if (target === undefined || page === undefined) return undefined
	if (!HashSet.has(model.loaded, page) || (model.native && !HashSet.has(model.nativeLoaded, page))) return undefined
	// Only a manifest can put a chapter in the strip. Its prefetched art is not ready until that chapter is current.
	return {number: Option.getOrElse(model.reader?.inView ?? Option.none(), () => target.number), series: target.series}
}

export function chapterSubscriptions(model: Model) {
	const target = targetOf(model.route)
	const next = nextTargetOf(model)
	return [
		Router.subscription(OpmRoute, model.route, route => Message.Route({route})),
		Subscription.make(
			'account',
			Stream.unwrap(
				Effect.gen(function* () {
					const reads = yield* OpmReads
					const registry = yield* AtomRegistry.AtomRegistry
					return observeRead(reads.account, result => {
						const generation = registry.get(reads.credentials)
						return Message.Account({
							generation,
							native: reads.native,
							offline: registry.get(reads.offline),
							result,
							resumes: reads.resumes(generation)
						})
					})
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
		...Array.map(readingWindow(model), page =>
			Subscription.make(`page:${page.index}`, [model.renderer, page.src] as const, deps =>
				Stream.map(downloadPage({...page, renderer: deps[0], src: deps[1]}), Message.PageFile)
			)
		),
		Subscription.make('push-registration', registerChapters),
		target !== undefined &&
			model.reader !== undefined &&
			model.reader.page === undefined &&
			!model.reader.expired &&
			Subscription.make('unknown-chapter', keyOf(target), () =>
				Stream.fromEffect(Effect.as(Effect.sleep('10 seconds'), Message.Expired({chapter: target})))
			)
	]
}

// A page with the file it was downloaded to.
function filed<Page extends {index: number; src: string}>(model: Model, page: Page) {
	const file = nativeFile(model, page.index, page.src)
	return {
		...page,
		file: file?.uri,
		nativeLoaded: HashSet.has(model.nativeLoaded, page.index),
		network: file?.network === true || model.offline !== undefined
	}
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
	// The chapter open or, at the home, the one the reader is in, for the ring and the header.
	const inChapter = Option.getOrUndefined(model.reader?.inView ?? Option.none()) ?? target?.number
	// The saved page is unknown until the progress read arrives, not the first.
	const reading = Option.getOrUndefined(
		Option.map(
			placeOf(
				model.library,
				chapters.series,
				{
					places: model.places,
					positions: Option.getOrUndefined(AsyncResult.value(model.progress))?.positions ?? emptyPositions
				},
				inChapter ?? model.resumes[chapters.series]
			),
			found => ({
				...found,
				page: Boolean.match(AsyncResult.isSuccess(model.progress), {
					onFalse: Function.constUndefined,
					onTrue: () => found.page
				})
			})
		)
	)
	return {
		...chapters,
		choose: p.part(chooseToolbar<Message>(Message.Chosen)),
		clearSearch: p.part((el, event: string) => el.on(event, Message.SearchText({series: chapters.series, text: ''}))),
		coverFailed: p.part((el, event: string, id: ChapterKey, src: string) =>
			el.on(event, Message.CoverFailed({id, src}))
		),
		coverRange: p.part((el, id: string, rows: readonly (readonly ChapterKey[])[]) =>
			el.on('windowChange', payload => {
				if (!Schema.is(CoverRange)(payload) || payload.first < 0) return undefined
				return Message.CoversVisible({
					id,
					visible: pipe(rows, Array.drop(payload.first), Array.take(payload.last - payload.first + 1), Array.flatten)
				})
			})
		),
		failed,
		// The art URLs that failed, for the index's covers and the reader's pages alike.
		failedArt: model.failed,
		// Where a chapter's row opens, for the web's links.
		href: (id: ChapterKey) =>
			pipe(
				model.library.entries,
				HashMap.get(id),
				Option.map(chapter =>
					OpmRoute.print(
						OpmRoute.Library({
							params: {},
							search: {...libraryOf(model.route).search, chapter: chapter.number, series: chapter.series}
						})
					)
				),
				Option.getOrUndefined
			),
		// The reader fills the open Duo, where the rail carries the series.
		innerReader: model.innerReader,
		interactiveChapter: target !== undefined && keyOf(target) === model.interactiveChapter,
		listed: listedOf(model.route),
		native: model.native,
		// The chapters on screen are the copy saved on this device, as the account cannot be reached.
		offline: model.offline !== undefined,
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

		readerGeneration: model.generation,
		readerLayout: p.part((el, inner: boolean) =>
			el.on('layout', payload => {
				if (!Schema.is(Layout)(payload)) return undefined
				return Message.ReaderLayout({innerReader: inner, size: payload.layout, spread: inner && bookOf(model)})
			})
		),
		readerSize: model.readerSize,
		reading,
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
		retryChapter: p.part((el, event: string, next: boolean) => el.on(event, Message.RetryChapter({next}))),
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
		tapped: p.part((el, event: string) => el.on(event, Message.Tapped())),
		turned: p.part((el, event: string) =>
			el.on(event, payload =>
				pipe(
					Schema.decodeUnknownOption(PagerSelection)(payload),
					Option.flatMap(found => Number.parse(found.selection)),
					Option.filter(Schema.is(Schema.Natural)),
					Option.map(page => Message.Turned({page})),
					Option.getOrUndefined
				)
			)
		),
		// Each slot of the pager, with the files its pages were downloaded to.
		turns: Array.map(chapters.turns, turn => ({
			...turn,
			held: Array.map(turn.held, page => filed(model, page)),
			pages: Array.map(turn.pages, page => filed(model, page))
		})),
		watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount))
	}
}

// Back where a chapter or the list of every chapter is open, and Sign out wherever it is available.
export function toolbarOf(screen: {
	readonly busy: boolean
	readonly listed: boolean
	readonly reader: unknown
	readonly signOut: boolean
}): readonly ToolbarAction[] {
	return Array.filter(
		[
			(screen.reader !== undefined || screen.listed) && {id: 'back', label: 'Back', symbol: 'chevron.left'},
			screen.signOut && {
				disabled: screen.busy,
				id: 'sign-out',
				label: 'Sign out',
				symbol: 'rectangle.portrait.and.arrow.right'
			}
		] satisfies readonly (ToolbarAction | boolean)[],
		action => action !== false
	)
}

// The page measures its own size, which decides how many panes it draws.
export function readerSized(size: {readonly height: number; readonly width: number}) {
	return Message.ReaderLayout({innerReader: false, size, spread: false})
}

export function resized(size: {readonly height: number; readonly width: number}) {
	return Message.Layout(size)
}

// The pager of the web page rests on the turn that starts at this page.
export function turned(page: number) {
	return Message.Turned({page})
}

// A page's picture reports its shape once it loads, or none when it failed.
export function imaged(index: number, src: string, aspect: number) {
	return Message.Image({aspect, index, src})
}

export function visibleCovers(id: string, visible: readonly ChapterKey[]) {
	return Message.CoversVisible({id, visible})
}

export function coverFailed(id: ChapterKey, src: string) {
	return Message.CoverFailed({id, src})
}

export function coverSettled(id: ChapterKey, src: string) {
	return Message.CoverSettled({id, src})
}
