import {
	DateTime,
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

import {chooseRow, chooseToolbar, lostPicture, searchEdit} from '@deslop/components/model'
import {Freshness, freshnessOf, headLine} from '@deslop/components/verdict'
import {observe} from '@deslop/runtime/client/atom'
import {blockingFailure, failedPane, readCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {selection} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import type {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {OpmReads, watchManifest} from '#reads'

import {ChapterKey, ChapterIdentity, ReadingIntent, keyOf} from '#chapters/contract.ts'
import {ReaderSize, chaptersFields, chaptersMessages, nextTargetOf, openedOf} from '#chapters/screen.ts'
import {problemOf} from '#chapters/shared.ts'
import {nativeArtFields, PageLocation, downloadPage, nativeFile, pageAspect, pageRetries} from '#downloads/screen.ts'
import {OpmRoute, SectionId, shelfOf, targetOf} from '#library/screen.ts'
import type {Library} from '#library/screen.ts'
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
	...nativeArtFields,
	offline: Schema.OptionFromUndefinedOr(Schema.Boolean).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// What the search looks for among both series' chapters, by number, name or series.
	query: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(''))),
	reported: Schema.HashSet(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(HashSet.empty<string>()))),
	route: OpmRoute,
	// The last failed save the reader was told of, by its write's sequence.
	seenSave: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
})

export type Step = typeof Step.Type
export const Step = Schema.Union([SectionId, Schema.Literal('back')])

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

	PageFile: {...PageLocation, network: Schema.Boolean, uri: Schema.OptionFromUndefinedOr(Schema.String)},
	PageRetry: {src: Schema.String},

	ReaderLayout: {size: ReaderSize},
	Route: {route: OpmRoute},
	SaveSeen: {sequence: Schema.Natural},
	Searched: {query: Schema.String},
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
	// The strip's own chapter, not the address, which moves on as reading does.
	const target = openedOf(model)
	const next = nextTargetOf(model)
	const reading = chapterView(model)
	const neighbours = Predicate.isUndefined(reading)
		? []
		: pipe(
				windowOf(model, reading),
				Array.map(index => reading.pages[index]?.chapter),
				Array.dedupe,
				Array.flatMap(key =>
					Predicate.isUndefined(key) || Equal.equals(target, key)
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

// The catalogue's freshness: live while it streams or before its first answer, the time of the copy shown while it is away, else offline.
function liveness(read: Model['catalogue']) {
	if (AsyncResult.isInitial(read) || (AsyncResult.isSuccess(read) && !isSavedRead(read))) {
		return {live: true, updated: Option.none<DateTime.Utc>()}
	}
	return {
		live: false,
		updated: AsyncResult.isFailure(read)
			? Option.map(read.previousSuccess, success => DateTime.makeUnsafe(success.timestamp))
			: Option.none<DateTime.Utc>()
	}
}

export type Parts = Component.PartsHelper<Message, {readonly now: DateTimeUtcFromFiniteMillis}, View.Elements>

function rowParts(p: Parts) {
	return {
		coverFailed: p.part((el, event: string, id: ChapterKey, src: string) =>
			el.on(event, Message.CoverFailed({id, src}))
		),
		select: p.part((el, event: string, id: string) =>
			el.on(event, Message.Select({chapter: Schema.decodeUnknownOption(ChapterKey)(id)}))
		)
	}
}
const cachedRowParts = new WeakMap<Library, ReturnType<typeof rowParts>>()

// A row is drawn again only when what it is given changes, so its handlers stay the same for as long as the screen's library does.
function rowPartsOf(p: Parts, library: Library) {
	const cached = cachedRowParts.get(library)
	if (Predicate.isNotUndefined(cached)) return cached
	const parts = rowParts(p)
	cachedRowParts.set(library, parts)
	return parts
}

export function chapterParts(p: Parts, model: Model) {
	const viewer = AsyncResult.value(model.account)
	const target = targetOf(model.route)
	const reads = [model.account, model.catalogue, model.manifest, model.nextManifest, model.progress]
	// The read that failed with nothing to show, and why, as the chapters' pane says it: Reconnecting… only while a dropped connection opens again by itself; Retry asks at once.
	const failure = pipe(
		[
			...(Option.isNone(model.offline) ? [model.account] : []),
			...(Predicate.isUndefined(target) ? [model.catalogue] : [])
		],
		Array.findFirst(read => blockingFailure<unknown, unknown>(read)),
		Option.map(cause => failedPane(cause, {app: 'OPM', noun: 'chapters', why: readCause(cause, 'OPM')}))
	)
	const failed = Option.isSome(failure)
	const freshness = freshnessOf(liveness(model.catalogue))
	const chapters = chaptersScreen(model, p.props.now, {viewer: Option.isSome(model.offline) || Option.isSome(viewer)})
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
	return {
		...chapters,
		// The chapter a native list's selection opens.
		chapterChosen: p.part(
			chooseRow<Message>({
				open: id => Option.some(Message.Select({chapter: Schema.decodeUnknownOption(ChapterKey)(id)}))
			})
		),
		choose: p.part(chooseToolbar(Step, choice => Message.Chosen({id: choice.id}))),
		// The Duo's sidebar opens one series, or both.
		chooseSeries: p.part(
			chooseRow<Message>({
				open: id => Option.map(Schema.decodeUnknownOption(SectionId)(id), series => Message.Chosen({id: series}))
			})
		),
		// A cover of the iPhone's grid that did not load.
		coverLost: p.part(
			lostPicture<Message>(lost =>
				Option.map(Schema.decodeUnknownOption(ChapterKey)(lost.id), id => Message.CoverFailed({id, src: lost.picture}))
			)
		),
		failed,
		// The art URLs that failed, for the index's covers and the reader's pages alike.
		failedArt: model.failed,
		failure,
		// The line under the title only when the catalogue is not current: when it last answered, or offline. Live, the title stands alone.
		headLine: Freshness.isAnyOf(['Live', 'Waiting'])(freshness) ? '' : headLine(freshness, []),
		// What the saved copy on screen says about its age, once the live read stopped waiting.
		notice: pipe(
			[model.catalogue, model.manifest, model.progress],
			Array.findFirst(savedNotice),
			Option.getOrUndefined
		),
		// The chapters on screen are the copy saved on this device, as the account is not admitted.
		offline: Option.isSome(model.offline),
		// Whose library is on screen, so a split mounted in this one's place resumes a column only for the same account; none until the account is read.
		owner: pipe(viewer, Option.map(Struct.get('id')), Option.getOrElse(Function.constant(''))),
		// What the search looks for, across both series.
		query: model.query,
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
		// A chapters read that failed is what the page shows, before a route it does not answer.
		routeMissing: OpmRoute.isAnyOf(['NotFound'])(model.route) && !failed,
		// What a list row answers to: its cover failing, and a press that opens it.
		row: rowPartsOf(p, model.library),
		saveAlert: Option.map(issue, place => ({
			cause: Option.getOrElse(problemOf(place), Function.constant('Try again.')),
			title: ReadingIntent.match(place.intent, {
				Finish: finish => `Couldn’t save chapter ${finish.chapter.number}`,
				Mark: mark => `Couldn’t mark chapter ${mark.chapter.number} ${mark.read ? 'read' : 'unread'}`,
				Resume: resume => `Couldn’t save chapter ${resume.chapter.number}`,
				Turn: turn => `Couldn’t save chapter ${turn.chapter.number}`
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
		// Each edit of the search.
		searchInput: p.part(searchEdit(query => Message.Searched({query}))),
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
		// The section's list: the chapter to pick up, then what is new, then the rest; or what a search found.
		shelf: shelfOf(chapters.shelves, chapters.section, model.query),
		signedIn: signedIn({account: AsyncResult.value(model.account), saved: Option.contains(model.offline, true)}),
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
		watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount))
	}
}

// The reader measures its own size, which decides whether it pairs pages into spreads.
export function readerSized(size: {readonly height: number; readonly width: number}) {
	return Message.ReaderLayout({size: ReaderSize.make(size)})
}

// A page's picture reports its shape once it loads, or none when it failed.
export function imaged(index: number, src: string, aspect: number, renderer: number) {
	return Message.Image({aspect, index, renderer, src, uri: Option.none()})
}
