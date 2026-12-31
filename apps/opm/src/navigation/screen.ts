import {HashSet, Equal, Array, Effect, Function, HashMap, Option, Predicate, Schema, Stream, Struct, pipe} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'
import {Router, Subscription, UiSchema} from 'effect/ui'
import type {Mount, View, Component} from 'effect/ui'

import {chooseRow, lostPicture} from '@deslop/components/model'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {paneNotice, paneRead} from '@deslop/runtime/client/pane'
import {AccountRead, observeRead} from '@deslop/runtime/client/shell'
import {placeFields, watchPlace} from '@deslop/runtime/client/workspace'
import type {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {CatalogueRead, ManifestRead, OpmReads, ProgressRead, watchManifest} from '#reads.ts'

import {ChapterKey, keyOf} from '#chapters/contract.ts'
import {ReaderSize, isUnknown, nextTargetOf, openedOf} from '#chapters/screen.ts'
import type {Model} from '#chapters/screen.ts'
import {PageLocation, downloadPage, pageAspect, pageRetries} from '#downloads/screen.ts'
import {OpmRoute, SectionId, targetOf} from '#library/screen.ts'
import type {Library} from '#library/screen.ts'
import {chaptersScreen, overdue, pageGone, windowPages} from '#reader/screen.ts'

export class Layout extends Schema.Class<Layout, {readonly brand: unique symbol}>('opm/Layout')({layout: ReaderSize}) {}

// What the native pager reports once it rests: the key of its slot.
export class PagerSelection extends Schema.Class<PagerSelection, {readonly brand: unique symbol}>('opm/PagerSelection')(
	{from: Schema.String, page: Schema.Natural, placed: Schema.Natural, renderer: Schema.Natural}
) {}

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {generation: Schema.Natural, native: Schema.Boolean, offline: Schema.Boolean, result: AccountRead},
	Back: {},
	Catalogue: {catalogue: CatalogueRead},
	Chosen: {id: SectionId},
	CoverFailed: {gone: Schema.Boolean, id: ChapterKey, src: Schema.String},
	Image: {...PageLocation, aspect: Schema.Finite, uri: Schema.OptionFromOptionalKey(Schema.String)},
	Manifest: {key: ChapterKey, result: ManifestRead},
	PageFile: {...PageLocation, refused: Schema.Boolean, uri: Schema.OptionFromUndefinedOr(Schema.String)},
	PictureRetry: {src: Schema.String},
	Place: placeFields(OpmRoute),
	Progress: {progress: ProgressRead},
	ReaderLayout: {size: ReaderSize},
	Route: {route: OpmRoute},
	Searched: {query: Schema.String},
	Select: {chapter: Schema.Option(ChapterKey)},
	Settled: {},
	Turned: PagerSelection.fields
})

// What a native picture reports once it loads: the size of its source.
export class Dimensions extends Schema.Class<Dimensions, {readonly brand: unique symbol}>('opm/Dimensions')({
	source: Schema.Struct({height: Schema.Finite, width: Schema.Finite})
}) {}

// A native view's event as a message, none where its payload does not decode.
function heard<A>(schema: Schema.ConstraintDecoder<A>, message: (value: A) => Message) {
	return (payload: unknown) =>
		pipe(Schema.decodeUnknownOption(schema)(payload), Option.map(message), Option.getOrUndefined)
}

export function chapterSubscriptions(model: Model) {
	// The chapter the reader was opened on, not the address, which moves on as reading does.
	const target = openedOf(model)
	const next = nextTargetOf(model)
	const pages = windowPages(model)
	const neighbours = pipe(
		pages,
		Array.map(Struct.get('chapter')),
		Array.dedupe,
		Array.filter(chapter => !Equal.equals(target, chapter))
	)
	return [
		Router.subscription(OpmRoute, model.route, route => Message.Route({route})),
		watchPlace(OpmRoute, Message.Place),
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
		...Array.map(neighbours, chapter => watchManifest(chapter, Message.Manifest)),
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
						Stream.map(Atom.toStream(reads.progressViewAtom), progress => Message.Progress({progress}))
					)
				)
			)
		),
		Predicate.isNotUndefined(next) && watchManifest(keyOf(next), Message.Manifest),
		overdue(model) &&
			Subscription.make('settle', Stream.as(Stream.fromEffect(Effect.sleep('1 second')), Message.Settled())),
		// A page that failed asks again by itself, as a download on the iPhone and as its picture on the web; one that is gone never.
		...Array.map(pages, page => {
			if (pageGone(model, page)) return false
			if (!model.native) {
				return (
					!HashSet.has(model.loaded, page.index) &&
					Subscription.make(`retry:${page.index}`, page.src, src => Stream.as(pageRetries, Message.PictureRetry({src})))
				)
			}
			const attempt = pipe(model.attempts, HashMap.get(page.index), Option.getOrElse(Function.constant(0)))
			return Subscription.make(`page:${page.index}`, [model.renderer, page.src, attempt] as const, deps =>
				Stream.map(
					downloadPage({attempt: deps[2], index: page.index, renderer: deps[0], src: deps[1]}),
					Message.PageFile
				)
			)
		})
	]
}

export type Parts = Component.PartsHelper<Message, {readonly now: DateTimeUtcFromFiniteMillis}, View.Elements>

function rowParts(p: Parts) {
	return {
		coverFailed: p.part((el, event: string, id: ChapterKey, src: string) =>
			el.on(event, Message.CoverFailed({gone: false, id, src}))
		),
		// The same of the iPhone's grid, which names the chapter itself, and the chapter a tap there opens.
		coverLost: p.part(
			lostPicture(lost =>
				Option.map(Schema.decodeUnknownOption(ChapterKey)(lost.id), id =>
					Message.CoverFailed({gone: lost.gone, id, src: lost.picture})
				)
			)
		),
		open: p.part(
			chooseRow<Message>({
				open: id => Option.some(Message.Select({chapter: Schema.decodeUnknownOption(ChapterKey)(id)}))
			})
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
	const target = targetOf(model.route)
	const reads = [model.account, model.catalogue, model.manifest, model.nextManifest, model.progress]
	const read = paneRead(
		[
			...(model.offline ? [] : [model.account]),
			...(Predicate.isUndefined(target) ? [model.catalogue, model.progress] : [])
		],
		{app: 'OPM', noun: 'chapters'}
	)
	const notice = Option.getOrUndefined(paneNotice([model.catalogue, model.manifest, model.progress], 'OPM'))
	const screen = chaptersScreen(model, p.props.now)
	const pages = pipe(screen.turns, Array.flatMap(Struct.get('pages')), Array.filter(Struct.get('visible')))
	return {
		...screen,
		choose: p.part((el, event: string, id: SectionId) => el.on(event, Message.Chosen({id}))),
		// The Duo's sidebar opens one series, or both.
		chooseSeries: p.part(
			chooseRow<Message>({
				open: id => Option.map(Schema.decodeUnknownOption(SectionId)(id), series => Message.Chosen({id: series}))
			})
		),
		failure: Option.liftPredicate(read, PaneRead.isAnyOf(['Failed', 'Outdated'])),
		// What the saved copy on screen says about its age, once the live read stopped waiting.
		notice,
		// The chapters on screen are the copy saved on this device, as the account is not admitted.
		offline: model.offline,
		// What the search looks for, across both series.
		query: model.query,
		// The reader's edge swipe, as the shared chrome reports it: a synthesized one never starts the system's, so this goes back.
		readerBack: p.part((el, event: string) =>
			el.on(event, payload => (Predicate.hasProperty(payload, 'readerBack') ? Message.Back() : undefined))
		),
		readerLayout: p.part((el, event: string) =>
			el.on(
				event,
				heard(Layout, found => Message.ReaderLayout({size: found.layout}))
			)
		),
		// The reader's page in the navigation stack: the system's edge swipe pops it, which goes back.
		readerPath: p.part((el, event: string) =>
			el.on(event, payload => {
				if (!Predicate.hasProperty(payload, 'path') || !Array.isArray(payload.path)) return undefined
				return Array.isReadonlyArrayEmpty(payload.path) ? Message.Back() : undefined
			})
		),
		readerProblem: Option.getOrUndefined(
			paneProblem(paneRead([model.progress, model.manifest], {app: 'OPM', noun: screen.reader?.title ?? 'chapter'}))
		),
		readerSize: model.readerSize,
		reads,
		renderer: model.renderer,
		// A chapters read that failed or is still asked for is what the page shows, before a route it does not answer.
		routeMissing: PaneRead.is('Ready')(read) && (OpmRoute.isAnyOf(['NotFound'])(model.route) || isUnknown(model)),
		// What a list row answers to: its cover failing, and a press that opens it.
		row: rowPartsOf(p, model.library),
		// Each edit of the search.
		searchInput: p.part((el, event: string) =>
			el.on(
				event,
				heard(Schema.Struct({value: Schema.String}), edit => Message.Searched({query: edit.value}))
			)
		),
		selection: {back: p.part((el, event: string) => el.on(event, Message.Back()))},
		shape: p.part((el, event: string, page: {index: number; renderer: number; src: string; uri: string}) => {
			const image = {...page, uri: Option.some(page.uri)}
			return el.on(
				event,
				event === 'error'
					? Message.Image({...image, aspect: 0})
					: heard(Dimensions, found =>
							Message.Image({...image, aspect: pageAspect(found.source.width, found.source.height)})
						)
			)
		}),
		// An opened chapter, once the art of its turn is in sight.
		shown: Predicate.isUndefined(screen.reader)
			? Option.liftPredicate([model.catalogue, model.progress], () => PaneRead.is('Ready')(read) && !screen.waiting)
			: Option.liftPredicate(
					[model.manifest],
					() =>
						screen.reader?.held === false &&
						Array.isReadonlyArrayNonEmpty(pages) &&
						Array.every(pages, Struct.get('drawn'))
				),
		turned: p.part((el, event: string) => el.on(event, heard(PagerSelection, Message.Turned))),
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
