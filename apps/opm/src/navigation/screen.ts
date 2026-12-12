import {Array, Effect, Function, HashMap, HashSet, Number, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Router, Subscription, UiSchema} from 'effect/ui'
import type {Mount, View, Component} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarActionOptions} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {observeRead, readState} from '@deslop/runtime/client/shell'
import {selection} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import type {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {OpmReads, watchManifest} from '#reads'

import {ChapterKey, Series, keyOf} from '#chapters/contract.ts'
import {ReaderSize, chaptersFields, chaptersMessages, emptyPositions, nextTargetOf} from '#chapters/screen.ts'
import {SeriesResumes} from '#chapters/shared.ts'
import {NativeArt, PageLocation, downloadPage, nativeFile, pageAspect, pageRetries} from '#downloads/screen.ts'
import {MarkChoice, OpmRoute, libraryOf, placeOf, targetOf} from '#library/screen.ts'
import {registerChapters} from '#push/screen.ts'
import {chaptersScreen, failedSave, inChapterOf, readingWindow, undrawnPages} from '#reader/screen.ts'

type Layout = typeof Layout.Type
const Layout = Schema.Struct({layout: ReaderSize})

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
// The screen's model and messages: the chapters' part, and the page's own. The shell owns the clock and the sign-in.
export type Model = typeof Model.Type
export const Model = Schema.Struct({
	...chaptersFields,
	account: AccountRead,
	generation: Schema.Natural,
	hasListBehind: Schema.Boolean,
	// The series the open Duo showed before any tap, kept while it is listed.
	implicitSeries: Schema.Option(Series),
	...NativeArt.fields,
	offline: Schema.OptionFromUndefinedOr(Schema.Boolean),
	resumes: SeriesResumes,
	route: OpmRoute,
	// The last failed save the reader was told of, by its write's sequence.
	seenSave: Schema.Natural,
	// Each finished Read or Unread mark, and how the last one ended, for one haptic each.
	writes: Schema.Struct({count: Schema.Natural, feedback: Schema.Literals(['error', 'success'])})
})

// What a series' Back chooses: the home again.
export const LEAVE_SERIES = 'leave-series'

// What OPM's controls name besides a chapter's Read or Unread: a series or the way back from one, Back out of a chapter, or a page turn.
type Step = typeof Step.Type
const Step = Schema.Union([Series, Schema.Literals([LEAVE_SERIES, 'back', 'next-page', 'previous-page'])])

export const Message = UiSchema.TaggedEnum({
	...chaptersMessages,
	Account: {
		generation: Schema.Natural,
		native: Schema.Boolean,
		offline: Schema.OptionFromUndefinedOr(Schema.Boolean),
		result: AccountRead,
		resumes: SeriesResumes
	},
	Back: {},
	Chosen: {id: Step},
	Image: {
		...chaptersMessages.Image,
		renderer: Schema.OptionFromOptionalKey(Schema.Natural),
		uri: Schema.OptionFromOptionalKey(Schema.String)
	},
	Mark: {mark: MarkChoice},
	PageFile: {...PageLocation, network: Schema.Boolean, uri: Schema.OptionFromUndefinedOr(Schema.String)},
	PageRetry: {src: Schema.String},
	ReaderLayout: {size: ReaderSize},
	Route: {route: OpmRoute},
	SaveSeen: {},
	Select: {id: ChapterKey}
})

export type Message = typeof Message.Type

type Dimensions = typeof Dimensions.Type
// What a native picture reports once it loads: the size of its source.
const Dimensions = Schema.Struct({source: Schema.Struct({height: Schema.Finite, width: Schema.Finite})})

type PagerSelection = typeof PagerSelection.Type
// What the native pager reports once it rests: the key of its slot.
const PagerSelection = Schema.Struct({selection: Schema.String})

export function readyChapter(model: Model) {
	const target = targetOf(model.route)
	const page = Option.getOrUndefined(Option.flatMap(model.reader, reader => reader.page))
	if (target === undefined || page === undefined) return Option.none()
	if (!HashSet.has(model.loaded, page) || (model.native && !HashSet.has(model.nativeLoaded, page))) return Option.none()
	// Only a manifest can put a chapter in the strip. Its prefetched art is not ready until that chapter is current.
	return Option.some({
		number: pipe(
			model.reader,
			Option.flatMap(reader => reader.inView),
			Option.getOrElse(() => target.number)
		),
		series: target.series
	})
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
		...Array.map(readingWindow(model), page => {
			const attempt = pipe(model.attempts, HashMap.get(page.src), Option.getOrElse(Function.constant(0)))
			return Subscription.make(`page:${page.index}`, [model.renderer, page.src, attempt] as const, deps =>
				Stream.map(downloadPage({...page, attempt: deps[2], renderer: deps[0], src: deps[1]}), Message.PageFile)
			)
		}),
		// A web page that failed asks again by itself, as the iPhone's downloads do.
		...Array.map(undrawnPages(model), page =>
			Subscription.make(`retry:${page.index}`, page.src, src => Stream.as(pageRetries, Message.PageRetry({src})))
		),
		Subscription.make('push-registration', registerChapters),
		target !== undefined &&
			// A manifest still on its way is not an unknown chapter.
			!AsyncResult.isInitial(model.manifest) &&
			Option.exists(model.reader, reader => Option.isNone(reader.page) && !reader.expired) &&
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
		// The page's download failed and asks again by itself.
		downloadFailed: Option.exists(file, found => Option.isNone(found.uri)),
		file: Option.flatMap(file, found => found.uri),
		nativeLoaded: HashSet.has(model.nativeLoaded, page.index),
		// The account cannot be reached, so a page with no copy on the phone cannot come until the network does.
		offline: Option.isSome(model.offline)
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
		(Option.isNone(model.offline) && Option.contains(readState([model.account]), 'failed')) ||
		(target === undefined && Option.contains(readState([model.catalogue]), 'failed'))
	const chapters = chaptersScreen(model, p.props.now, {
		shown: model.implicitSeries,
		viewer: Option.isSome(model.offline) || Option.isSome(viewer)
	})
	// The chapter open or, at the home, the one the reader is in, for the ring and the header.
	const inChapter = inChapterOf(model)
	// The saved page is unknown until the progress read arrives, not the first.
	const reading = Option.getOrUndefined(
		Option.map(
			placeOf(
				model.library,
				chapters.series,
				{
					canMark: false,
					places: model.places,
					positions: Option.getOrUndefined(AsyncResult.value(model.progress))?.positions ?? emptyPositions
				},
				Option.orElse(inChapter, () => model.resumes[chapters.series])
			),
			found => ({...found, page: AsyncResult.isSuccess(model.progress) ? found.page : undefined})
		)
	)
	return {
		...chapters,
		// The chapter a native list's selection opens.
		chapterChosen: p.part(chooseRow<Message>({open: id => Option.some(Message.Select({id: ChapterKey.make(id)}))})),
		choose: p.part(
			chooseToolbar(Schema.Union([Step, MarkChoice]), choice =>
				Predicate.isString(choice.id) ? Message.Chosen({id: choice.id}) : Message.Mark({mark: choice.id})
			)
		),
		coverFailed: p.part((el, event: string, id: ChapterKey, src: string) =>
			el.on(event, Message.CoverFailed({id, src}))
		),
		// The series a native list's selection opens, or the way back from one.
		directory: {
			chosen: p.part(
				chooseRow<Message>({
					back: Message.Chosen({id: LEAVE_SERIES}),
					open: id => Option.map(Schema.decodeUnknownOption(Series)(id), series => Message.Chosen({id: series}))
				})
			),
			selection: Option.filter(libraryOf(model.route).search.series, () => target === undefined)
		},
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
							search: {
								...libraryOf(model.route).search,
								chapter: Option.some(chapter.number),
								series: Option.some(chapter.series)
							}
						})
					)
				),
				Option.getOrUndefined
			),
		// The chapters on screen are the copy saved on this device, as the account cannot be reached.
		offline: Option.isSome(model.offline),
		// The reader's edge swipe, as the shared chrome reports it: a synthesized one never starts the system's, so this goes back.
		readerBack: p.part((el, event: string) =>
			el.on(event, payload => (Predicate.hasProperty(payload, 'readerBack') ? Message.Chosen({id: 'back'}) : undefined))
		),
		readerGeneration: model.generation,
		readerLayout: p.part((el, event: string) =>
			el.on(event, payload => {
				if (!Schema.is(Layout)(payload)) return undefined
				return Message.ReaderLayout({size: payload.layout})
			})
		),
		// The reader's page in the navigation stack: the system's edge swipe pops it, which goes back.
		readerPath: p.part((el, event: string) =>
			el.on(event, payload => {
				if (!Predicate.hasProperty(payload, 'path') || !Array.isArray(payload.path)) return undefined
				return Array.isReadonlyArrayEmpty(payload.path) ? Message.Chosen({id: 'back'}) : undefined
			})
		),
		readerSize: model.readerSize,
		reading,
		reads,
		readyChapter: readyChapter(model),
		renderer: model.renderer,
		// A chapters read that failed is what the page shows, before a route it does not answer.
		routeMissing: OpmRoute.isAnyOf(['NotFound'])(model.route) && !failed,
		// A turn whose place could not be saved, told once while the reader is open; its alert's OK has seen it.
		saveAlert: pipe(
			Option.fromUndefinedOr(target === undefined ? undefined : failedSave(model, chapters.series)),
			Option.filter(failure => failure.sequence > model.seenSave),
			Option.map(failure => failure.cause)
		),
		saveSeen: p.part((el, event: string) => el.on(event, Message.SaveSeen())),
		selection: selection(p, {
			back: Message.Back(),
			id: Option.map(Option.fromUndefinedOr(target), keyOf),
			open: target !== undefined,
			select: id => Message.Select({id: ChapterKey.make(id)})
		}),
		shape: p.part((el, event: string, index: number, src: string, renderer: number, uri: string) =>
			el.on(event, payload => {
				if (event === 'error') {
					return Message.Image({aspect: 0, index, renderer: Option.some(renderer), src, uri: Option.some(uri)})
				}
				return pipe(
					Schema.decodeUnknownOption(Dimensions)(payload),
					Option.map(size =>
						Message.Image({
							aspect: pageAspect(size.source.width, size.source.height),
							index,
							renderer: Option.some(renderer),
							src,
							uri: Option.some(uri)
						})
					),
					Option.getOrUndefined
				)
			})
		),
		signOut: Option.getOrElse(model.offline, () => Option.exists(viewer, account => account.signOut)),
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
		watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount)),
		writes: model.writes
	}
}

// Sign out wherever it is available.
export function toolbarOf(screen: {
	readonly busy: boolean
	readonly signOut: boolean
}): readonly ToolbarActionOptions[] {
	return screen.signOut
		? [{disabled: screen.busy, id: 'sign-out', label: 'Sign out', symbol: 'rectangle.portrait.and.arrow.right'}]
		: []
}

// The reader measures its own size, which decides whether it pairs pages into spreads.
export function readerSized(size: {readonly height: number; readonly width: number}) {
	return Message.ReaderLayout({size})
}

// The pager of the web page rests on the turn that starts at this page.
export function turned(page: number) {
	return Message.Turned({page})
}

// A page's picture reports its shape once it loads, or none when it failed.
export function imaged(index: number, src: string, aspect: number) {
	return Message.Image({aspect, index, renderer: Option.none(), src, uri: Option.none()})
}
