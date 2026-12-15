import {
	HashSet,
	Equal,
	Array,
	Effect,
	Function,
	HashMap,
	Option,
	Order,
	Predicate,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Router, Subscription, UiSchema} from 'effect/ui'
import type {Mount, View, Component} from 'effect/ui'

import {Control, chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarAction} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {observeRead, readState} from '@deslop/runtime/client/shell'
import {savedNotice} from '@deslop/runtime/client/snapshot'
import {selection} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import type {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {OpmReads, watchManifest} from '#reads'

import {ChapterKey, ChapterIdentity, ReadingIntent, Series, keyOf} from '#chapters/contract.ts'
import {ReaderSize, chaptersFields, chaptersMessages, nextTargetOf} from '#chapters/screen.ts'
import {problemOf} from '#chapters/shared.ts'
import {nativeArtFields, PageLocation, downloadPage, nativeFile, pageAspect, pageRetries} from '#downloads/screen.ts'
import {MarkChoice, OpmRoute, libraryOf, resumeOf, resumeSeries, targetOf} from '#library/screen.ts'
import type {ChapterRow} from '#library/screen.ts'
import {registerChapters} from '#push/screen.ts'
import {chapterView, chaptersScreen, readingWindow, undrawnPages, windowOf} from '#reader/screen.ts'

export class Layout extends Schema.Class<Layout, {readonly brand: unique symbol}>('opm/Layout')({layout: ReaderSize}) {}

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
// The screen's model and messages: the chapters' part, and the page's own. The shell owns the clock and the sign-in.
export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- UiStruct.evolve rebuilds changed models as plain objects without a prototype
export const Model = Schema.Struct({
	...chaptersFields,
	account: AccountRead.pipe(Schema.withConstructorDefault(Effect.succeed(AsyncResult.initial()))),
	generation: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	hasListBehind: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// The series the open Duo showed before any tap, kept while it is listed.
	implicitSeries: Schema.Option(Series).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	...nativeArtFields,
	offline: Schema.OptionFromUndefinedOr(Schema.Boolean).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	reported: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty<string>()))),
	route: OpmRoute,
	// The last failed save the reader was told of, by its write's sequence.
	seenSave: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	// Each finished Read or Unread mark, and how the last one ended, for one haptic each.
	writes: Schema.Struct({count: Schema.Natural, feedback: Schema.Literals(['error', 'success'])}).pipe(
		Schema.withConstructorDefault(Effect.succeed({count: 0, feedback: 'success' as const}))
	)
})

// What a series' Back chooses: the home again.
export const LEAVE_SERIES = 'leave-series'
export const RESUME = 'resume'

// What the web detail's Back chooses: the list again.
export const LEAVE_CHAPTER = 'leave-chapter'

export type Step = typeof Step.Type
// What OPM's controls name besides a chapter's Read or Unread: a series or the way back from one or from a chapter's detail, or Back out of a chapter.
export const Step = Schema.Union([Series, Schema.Literals([LEAVE_SERIES, LEAVE_CHAPTER, 'back'])])

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...chaptersMessages,
	Account: {
		generation: Schema.Natural,
		native: Schema.Boolean,
		offline: Schema.OptionFromUndefinedOr(Schema.Boolean),
		result: AccountRead
	},
	Back: {},
	Chosen: {id: Step},
	Image: {...chaptersMessages.Image, renderer: Schema.Natural, uri: Schema.OptionFromOptionalKey(Schema.String)},
	Mark: {mark: MarkChoice},
	PageFile: {...PageLocation, network: Schema.Boolean, uri: Schema.OptionFromUndefinedOr(Schema.String)},
	PageRetry: {src: Schema.String},
	Preview: {chapter: ChapterKey},
	ReaderLayout: {size: ReaderSize},
	Route: {route: OpmRoute},
	SaveSeen: {sequence: Schema.Natural},
	Select: {chapter: Schema.Option(ChapterKey)}
})

// What a native picture reports once it loads: the size of its source.
export class Dimensions extends Schema.Class<Dimensions, {readonly brand: unique symbol}>('opm/Dimensions')({
	source: Schema.Struct({height: Schema.Finite, width: Schema.Finite})
}) {}

// What the native pager reports once it rests: the key of its slot.
export class PagerSelection extends Schema.Class<PagerSelection, {readonly brand: unique symbol}>('opm/PagerSelection')(
	chaptersMessages.Turned
) {}

export function chapterSubscriptions(model: Model) {
	const target = targetOf(model.route)
	const next = nextTargetOf(model)
	const reading = chapterView(model)
	const neighbours = Predicate.isUndefined(reading)
		? []
		: pipe(
				windowOf(model, reading),
				Array.map(index => reading.pages[index]?.chapter),
				Array.dedupe,
				Array.flatMap(key =>
					Predicate.isUndefined(key) || (Predicate.isNotUndefined(target) && Equal.equals(keyOf(target), key))
						? []
						: Option.toArray(HashMap.get(model.library.entries, key))
				)
			)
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
						return Message.Account({generation, native: reads.native, offline: registry.get(reads.offline), result})
					})
				})
			)
		),
		Predicate.isNotUndefined(target) && watchManifest(target, Message.Manifest),
		...Array.map(neighbours, entry => watchManifest(keyOf(entry), Message.Manifest)),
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
		Predicate.isNotUndefined(next) && watchManifest(keyOf(next), Message.Manifest),
		...Array.map(readingWindow(model), page => {
			const attempt = pipe(model.attempts, HashMap.get(page.index), Option.getOrElse(Function.constant(0)))
			return Subscription.make(`page:${page.index}`, [model.renderer, page.src, attempt] as const, deps =>
				Stream.map(downloadPage({...page, attempt: deps[2], renderer: deps[0], src: deps[1]}), Message.PageFile)
			)
		}),
		// A web page that failed asks again by itself, as the iPhone's downloads do.
		...Array.map(undrawnPages(model), page =>
			Subscription.make(`retry:${page.index}`, page.src, src => Stream.as(pageRetries, Message.PageRetry({src})))
		),
		Subscription.make('push-registration', registerChapters),
		Predicate.isNotUndefined(target) &&
			// A manifest still on its way is not an unknown chapter.
			!AsyncResult.isInitial(model.manifest) &&
			Option.exists(model.reader, reader => Option.isNone(reader.page) && !reader.expired) &&
			Subscription.make('unknown-chapter', ChapterIdentity.format(target), () =>
				Stream.fromEffect(Effect.as(Effect.sleep('10 seconds'), Message.Expired({chapter: target})))
			)
	]
}

export function chapterParts(
	p: Component.PartsHelper<Message, {readonly now: DateTimeUtcFromFiniteMillis}, View.Elements>,
	model: Model
) {
	const viewer = AsyncResult.value(model.account)
	const target = targetOf(model.route)
	const reads = [model.account, model.catalogue, model.manifest, model.nextManifest, model.progress]
	const failed =
		(Option.isNone(model.offline) && Option.contains(readState([model.account]), 'failed')) ||
		(Predicate.isUndefined(target) && Option.contains(readState([model.catalogue]), 'failed'))
	const chapters = chaptersScreen(model, p.props.now, {
		shown: model.implicitSeries,
		viewer: Option.isSome(model.offline) || Option.isSome(viewer)
	})
	const issue = pipe(
		HashMap.values(model.places),
		Array.fromIterable,
		Array.filter(place => place.sequence > model.seenSave && Option.isSome(problemOf(place))),
		Array.match({
			onEmpty: Option.none,
			onNonEmpty: places =>
				Option.some(
					Array.min(
						places,
						Order.mapInput(Order.Number, place => place.sequence)
					)
				)
		})
	)
	const picked = Option.flatMap(libraryOf(model.route).search.selected, number =>
		Array.findFirst(chapters.chapters.rows, row => row.data.number === number)
	)
	// The chapter to pick up first, of every series.
	const resume = Option.flatMap(resumeSeries(chapters.shelves), series => resumeOf(chapters.shelves[series]))
	const openResume = Option.map(resume, chapter => Message.Select({chapter: Option.some(chapter.identity)}))
	return {
		...chapters,
		// The chapter a native list's selection opens.
		chapterChosen: p.part(
			chooseRow<Message>({
				open: id => Option.some(Message.Select({chapter: Schema.decodeUnknownOption(ChapterKey)(id)}))
			})
		),
		choose: p.part(
			chooseToolbar(Schema.Union([Step, MarkChoice, Schema.Literal(RESUME)]), choice => {
				if (choice.id === RESUME) return Option.getOrUndefined(openResume)
				return Predicate.isString(choice.id) ? Message.Chosen({id: choice.id}) : Message.Mark({mark: choice.id})
			})
		),
		coverFailed: p.part((el, event: string, id: ChapterKey, src: string) =>
			el.on(event, Message.CoverFailed({id, src}))
		),
		// The series a native list's selection opens, or the way back from one.
		directory: {
			chosen: p.part(
				chooseRow<Message>({
					back: Message.Chosen({id: LEAVE_SERIES}),
					open: id =>
						id === RESUME
							? openResume
							: Option.match(Schema.decodeUnknownOption(Series)(id), {
									onNone: () => Option.some(Message.Select({chapter: Schema.decodeUnknownOption(ChapterKey)(id)})),
									onSome: series => Option.some(Message.Chosen({id: series}))
								})
				})
			),
			selection: Option.filter(libraryOf(model.route).search.series, () => Predicate.isUndefined(target))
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
		// What the saved copy on screen says about its age, once the live read stopped waiting.
		notice: pipe(
			[model.catalogue, model.manifest, model.progress],
			Array.findFirst(savedNotice),
			Option.getOrUndefined
		),
		// The chapters on screen are the copy saved on this device, as the account is not admitted.
		offline: Option.isSome(model.offline),
		// The chapter the web's detail shows: the one chosen in the list, else the one to pick up, beside the list where there is room.
		// Whose library is on screen, so a split mounted in this one's place resumes a column only for the same account; none until the account is read.
		owner: pipe(viewer, Option.map(Struct.get('id')), Option.getOrElse(Function.constant(''))),
		preview: {chapter: Option.orElse(picked, () => resumeOf(chapters.chapters.rows)), chosen: Option.isSome(picked)},
		// Where a chapter's row in the web list leads: its detail.
		previewHref: (row: ChapterRow) =>
			OpmRoute.print(
				OpmRoute.Library({
					params: {},
					search: {chapter: Option.none(), selected: Option.some(row.data.number), series: Option.some(chapters.series)}
				})
			),
		previewed: p.part((el, event: string, id: ChapterKey) => el.on(event, Message.Preview({chapter: id}))),
		// The reader's edge swipe, as the shared chrome reports it: a synthesized one never starts the system's, so this goes back.
		readerBack: p.part((el, event: string) =>
			el.on(event, payload => (Predicate.hasProperty(payload, 'readerBack') ? Message.Chosen({id: 'back'}) : undefined))
		),
		readerLayout: p.part((el, event: string) =>
			el.on(event, payload =>
				pipe(
					Schema.decodeUnknownOption(Layout)(payload),
					Option.map(layout => Message.ReaderLayout({size: layout.layout})),
					Option.getOrUndefined
				)
			)
		),
		// The reader's page in the navigation stack: the system's edge swipe pops it, which goes back.
		readerPath: p.part((el, event: string) =>
			el.on(event, payload => {
				if (!Predicate.hasProperty(payload, 'path') || !Array.isArray(payload.path)) return undefined
				return Array.isReadonlyArrayEmpty(payload.path) ? Message.Chosen({id: 'back'}) : undefined
			})
		),
		readerSize: model.readerSize,
		reads,
		renderer: model.renderer,
		resume,
		// A chapters read that failed is what the page shows, before a route it does not answer.
		routeMissing: OpmRoute.isAnyOf(['NotFound'])(model.route) && !failed,
		saveAlert: Option.map(issue, place => ({
			cause: Option.getOrElse(problemOf(place), Function.constant('Try again.')),
			title: ReadingIntent.match(place.intent, {
				Finish: finish => `Couldn’t Save Chapter ${finish.chapter.number}`,
				Mark: mark => `Couldn’t Mark Chapter ${mark.chapter.number} ${mark.read ? 'Read' : 'Unread'}`,
				Turn: turn => `Couldn’t Save Chapter ${turn.chapter.number}`
			})
		})),
		saveSeen: p.part((el, event: string) =>
			el.on(
				event,
				Message.SaveSeen({
					sequence: Option.match(issue, {onNone: () => model.seenSave, onSome: place => place.sequence})
				})
			)
		),
		selection: selection(p, {
			back: Message.Back(),
			id: Option.map(Option.fromUndefinedOr(target), ChapterIdentity.format),
			open: Predicate.isNotUndefined(target),
			select: id => Message.Select({chapter: Schema.decodeUnknownOption(ChapterKey)(id)})
		}),
		shape: p.part((el, event: string, index: number, src: string, renderer: number, uri: string) =>
			el.on(event, payload => {
				if (event === 'error') {
					return Message.Image({aspect: 0, index, renderer, src, uri: Option.some(uri)})
				}
				return pipe(
					Schema.decodeUnknownOption(Dimensions)(payload),
					Option.map(size =>
						Message.Image({
							aspect: pageAspect(size.source.width, size.source.height),
							index,
							renderer,
							src,
							uri: Option.some(uri)
						})
					),
					Option.getOrUndefined
				)
			})
		),
		signOut: Option.getOrElse(model.offline, () => Option.exists(viewer, Struct.get('signOut'))),
		turned: p.part((el, event: string) =>
			el.on(event, payload =>
				pipe(Schema.decodeUnknownOption(PagerSelection)(payload), Option.map(Message.Turned), Option.getOrUndefined)
			)
		),
		// Each slot of the pager, with the files its pages were downloaded to.
		turns: Array.map(chapters.turns, turn => ({
			...turn,
			pages: Array.map(turn.pages, page => {
				const file = nativeFile(model, page.index, page.src)
				return {
					...page,
					downloadFailed: Option.exists(file, found => Option.isNone(found.uri)),
					file: Option.flatMap(file, Struct.get('uri')),
					offline: Option.isSome(model.offline)
				}
			})
		})),
		watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount)),
		writes: model.writes
	}
}

// Sign out wherever it is available.
export function toolbarOf(screen: {readonly busy: boolean; readonly signOut: boolean}) {
	return screen.signOut
		? [
				Control.cases.Command.make({
					disabled: screen.busy,
					id: 'sign-out',
					label: 'Sign out',
					symbol: Option.some('rectangle.portrait.and.arrow.right')
				})
			]
		: Array.empty<ToolbarAction>()
}

// The reader measures its own size, which decides whether it pairs pages into spreads.
export function readerSized(size: {readonly height: number; readonly width: number}) {
	return Message.ReaderLayout({size: ReaderSize.make(size)})
}

// A page's picture reports its shape once it loads, or none when it failed.
export function imaged(index: number, src: string, aspect: number, renderer: number) {
	return Message.Image({aspect, index, renderer, src, uri: Option.none()})
}
