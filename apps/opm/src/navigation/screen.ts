import {Array, Effect, HashMap, Option, Predicate, Schema, Stream, Struct, pipe} from 'effect'

import {Atom} from 'effect/reactivity'
import {Subscription, UiSchema} from 'effect/ui'
import type {Component, Mount, View} from 'effect/ui'

import {chooseRow, lostPicture} from '@deslop/components/model'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {isLive} from '@deslop/runtime/client/live-stream'
import {paneNotice, paneRead, screenReads} from '@deslop/runtime/client/pane'
import {hear, press, pressOn} from '@deslop/runtime/client/parts'
import {watchRead} from '@deslop/runtime/client/shell'
import {placeFields, watchPlace} from '@deslop/runtime/client/workspace'
import type {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {CatalogueRead, ManifestRead, OpmReads, ProgressRead} from '#reads.ts'

import {ChapterIdentity, ChapterKey, keyOf} from '#chapters/contract.ts'
import {ReaderSize, isMissing, manifestOf, nextTargetOf} from '#chapters/screen.ts'
import type {Model} from '#chapters/screen.ts'
import {PageLocation, downloadPage, fillChapter} from '#downloads/screen.ts'
import {OpmRoute, SectionId} from '#library/screen.ts'
import type {Library} from '#library/screen.ts'
import {chapterFillPages, chaptersScreen, isAsked, overdue, windowPages} from '#reader/screen.ts'

// What the pager reports once it rests: the key of its slot.
export class PagerSelection extends Schema.Class<PagerSelection, {readonly brand: unique symbol}>('opm/PagerSelection')(
	{from: Schema.String, page: Schema.Natural, placed: Schema.Natural, renderer: Schema.Natural}
) {}

// A page's picture as it loaded, or without a shape as it failed.
export class PageImage extends Schema.Class<PageImage, {readonly brand: unique symbol}>('opm/PageImage')({
	...PageLocation,
	aspect: Schema.Finite,
	uri: Schema.OptionFromOptionalKey(Schema.String)
}) {}

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Back: {},
	Catalogue: {result: CatalogueRead},
	Choose: {section: SectionId},
	CoverLost: {chapter: ChapterKey, gone: Schema.Boolean, src: Schema.String},
	Image: PageImage.fields,
	// Somebody opened the app, came back to it or pressed Retry, on a device that keeps files or not.
	Looked: {native: Schema.Boolean},
	Manifest: {key: ChapterKey, result: ManifestRead},
	Open: {chapter: ChapterKey},
	PageFile: {...PageLocation, gone: Schema.Boolean, uri: Schema.Option(Schema.String)},
	PictureRetry: {src: Schema.String, times: Schema.Natural},
	Place: placeFields(OpmRoute),
	Progress: {result: ProgressRead},
	ReaderLayout: {size: ReaderSize},
	Search: {query: Schema.String},
	Settled: {},
	Turned: PagerSelection.fields
})

export function chapterSubscriptions(model: Model) {
	const pages = windowPages(model)
	const fill = model.native ? chapterFillPages(model) : []
	const activeChapter = fill[0]?.chapter
	// The chapter the reader was opened on, not the address, which moves on as reading does; the next one; and those in reach, which may be repaired.
	const chapters = Array.dedupe([
		...Option.toArray(Option.map(model.reader, Struct.get('opened'))),
		...Array.map(Array.fromNullishOr(nextTargetOf(model)), keyOf),
		...Array.map(pages, Struct.get('chapter'))
	])
	return [
		watchPlace(OpmRoute, Message.Place),
		Subscription.make(
			'looks',
			Stream.unwrap(
				Effect.map(OpmReads, reads =>
					Stream.map(Atom.toStream(reads.looksAtom), () => Message.Looked(Struct.pick(reads, ['native'])))
				)
			)
		),
		watchRead('catalogue', OpmReads, reads => reads.chaptersAtom, Message.Catalogue),
		watchRead('progress', OpmReads, reads => reads.progressAtom, Message.Progress),
		...Array.map(chapters, key =>
			watchRead(
				`manifest:${ChapterIdentity.format(key)}`,
				OpmReads,
				reads => reads.manifestAtom(key),
				read => Message.Manifest({key, ...read})
			)
		),
		overdue(model) &&
			Subscription.make('settle', Stream.as(Stream.fromEffect(Effect.sleep('1 second')), Message.Settled())),
		...Array.map(
			pages,
			page =>
				model.native &&
				isAsked(model, page) &&
				Subscription.make(`page:${page.index}`, [model.renderer, page.src] as const, deps =>
					Stream.map(
						downloadPage({chapter: page.chapter, index: page.index, renderer: deps[0], src: deps[1]}),
						Message.PageFile
					)
				)
		),
		Predicate.isNotUndefined(activeChapter) &&
			Subscription.make(
				'chapter-fill',
				[model.renderer, ChapterIdentity.format(activeChapter), isLive(model.catalogue)] as const,
				() => Stream.map(fillChapter(fill), Message.CoverLost)
			)
	]
}

export type Parts = Component.PartsHelper<Message, unknown, View.Elements>

function rowParts(p: Parts) {
	return {
		coverLost: pressOn(p, (cover: {chapter: ChapterKey; src: string}) => Message.CoverLost({...cover, gone: false})),
		open: pressOn(p, (chapter: ChapterKey) => Message.Open({chapter}))
	}
}
const cachedRowParts = new WeakMap<Library, ReturnType<typeof rowParts>>()

// A row is drawn again only when what it is given changes, so its handlers stay the same for as long as the screen's library does.
function rowPartsOf(p: Parts, library: Library) {
	const parts = cachedRowParts.get(library) ?? rowParts(p)
	cachedRowParts.set(library, parts)
	return parts
}

// The shelf stands on the chapters and the reading places, which decide what is pinned and what is new, so rows never regroup once drawn.
export function shelfReads(model: Model) {
	return screenReads([model.catalogue, model.progress], {app: 'OPM', noun: 'chapters'})
}

export function chapterParts(p: Parts, model: Model, now: DateTimeUtcFromFiniteMillis) {
	const shelf = shelfReads(model)
	const screen = chaptersScreen(model, now)
	const reader = screen.reader
	const manifest = Option.match(model.reader, {
		onNone: Array.empty<ManifestRead>,
		onSome: state => [manifestOf(model, state.opened)]
	})
	const pages = pipe(screen.turns, Array.flatMap(Struct.get('pages')), Array.filter(Struct.get('visible')))
	return {
		...shelf,
		...screen,
		choose: pressOn(p, (section: SectionId) => Message.Choose({section})),
		// The Duo's sidebar opens one series, or both.
		chooseSeries: p.part(
			chooseRow<Message>({
				open: id => Option.map(Schema.decodeUnknownOption(SectionId)(id), section => Message.Choose({section}))
			})
		),
		// The iPhone's grid names the chapter itself.
		grid: {
			coverLost: p.part(
				lostPicture(lost =>
					Option.map(Schema.decodeUnknownOption(ChapterKey)(lost.id), chapter =>
						Message.CoverLost({chapter, gone: lost.gone, src: lost.picture})
					)
				)
			),
			open: p.part(
				chooseRow<Message>({
					open: id => Option.map(Schema.decodeUnknownOption(ChapterKey)(id), chapter => Message.Open({chapter}))
				})
			)
		},
		notice: paneNotice([model.catalogue, ...manifest, model.progress], 'OPM'),
		pictured: hear(p, (image: PageImage) => Option.some(Message.Image(image))),
		// What the search looks for, across both series.
		query: model.query,
		readerLayout: hear(p, (size: ReaderSize) => Option.some(Message.ReaderLayout({size}))),
		// The system's edge swipe, as the reader's chrome or its navigation stack reports it.
		readerLeft: hear(p, () => Option.some(Message.Back())),
		readerProblem: Option.getOrUndefined(
			paneProblem(paneRead([model.progress, ...manifest], {app: 'OPM', noun: reader?.title ?? 'chapter'}))
		),
		readerSize: model.readerSize,
		reads: [...shelf.reads, ...HashMap.values(model.manifests)],
		renderer: model.renderer,
		// The server keeps answering for a number it has no pages for, so one that arrives opens by itself.
		routeMissing:
			(PaneRead.is('Ready')(shelf.read) && OpmRoute.isAnyOf(['NotFound'])(model.route)) ||
			(Option.exists(model.reader, state => Option.isNone(state.page)) && Array.some(manifest, isMissing)),
		// What a list row answers to.
		row: rowPartsOf(p, model.library),
		searchInput: hear(p, (query: string) => Option.some(Message.Search({query}))),
		selection: {back: press(p, Message.Back())},
		// An opened chapter, once the art of its turn is in sight.
		shown: Predicate.isUndefined(reader)
			? shelf.shown
			: Option.liftPredicate(
					manifest,
					() => !reader.held && Array.isReadonlyArrayNonEmpty(pages) && Array.every(pages, Struct.get('drawn'))
				),
		turned: hear(p, (turn: PagerSelection) => Option.some(Message.Turned(turn))),
		watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount))
	}
}
