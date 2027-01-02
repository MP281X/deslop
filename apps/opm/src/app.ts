import type {DateTime} from 'effect'
import {Array, Equal, Function, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {Command, Component, Router} from 'effect/ui'

import {screenProps, shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen, Session} from '@deslop/runtime/client/app-shell'
import {isLive} from '@deslop/runtime/client/live-stream'
import {goBack, openItem} from '@deslop/runtime/client/workspace'

import {RepairChapter, Save} from '#reads.ts'

import {
	Model,
	ReaderSize,
	catalogued,
	chapterToFollow,
	followed,
	initialModel,
	isChapter,
	manifested,
	newRenderer,
	opened,
	readerFor,
	repaired,
	withReader
} from '#chapters/screen.ts'
import {bookOf} from '#chapters/shared.ts'
import {DropPage, Lost, WaitToRetry, askAgain, pictureLost, retried} from '#downloads/screen.ts'
import {OpmRoute, libraryOf, sectionOf, targetOf} from '#library/screen.ts'
import {Message, chapterParts, chapterSubscriptions, shelfReads} from '#navigation/screen.ts'
import {
	chapterView,
	chaptersScreen,
	imageOf,
	replaced,
	reshaped,
	rested,
	settleTurn,
	settled,
	visibleSave
} from '#reader/screen.ts'

type Step = Component.Step<Model, Message, never, RepairChapter | Save>
type Now = {readonly props: {readonly now: DateTime.Utc; readonly session: Session}}

// Reading on into another chapter moves the address there in place, so a reload opens the chapter being read.
function follow(step: Step) {
	const chapter = chapterToFollow(step.model)
	const reader = Option.getOrUndefined(step.model.reader)
	if (Predicate.isUndefined(chapter) || Predicate.isUndefined(reader)) return step
	const search = {chapter: Option.some(chapter.number), series: Option.some(chapter.series)}
	return step
		.set(withReader(step.model, Struct.assign(reader, {following: [...reader.following, chapter.number]})))
		.run(Command.asNoop(Router.patchSearch(OpmRoute, libraryOf(step.model.route), search, {scroll: false})))
}

// Tells the server once of each picture that did not come, as soon as it listens.
function tell(step: Step) {
	const untold = Record.filter(step.model.lost, lost => !lost.told)
	if (!isLive(step.model.catalogue) || Record.isEmptyReadonlyRecord(untold)) return step
	const told = Record.map(step.model.lost, lost => Lost.make(Struct.assign(lost, {told: true})))
	return Array.reduce(Record.toEntries(untold), step.evolve({lost: told}), (next, entry) =>
		next.run(Command.asNoop(RepairChapter.make({chapter: entry[1].chapter, src: entry[0]})))
	)
}

function recordPage($: Now & Step, model: Model) {
	const shown = visibleSave(model)
	const next = $.set(shown.model)
	return Option.match(shown.turn, {
		onNone: () => next,
		onSome: turn => next.run(Command.asNoop(Save.make({generation: $.props.session.generation, turn})))
	})
}

// A picture that just failed is told of, and asked for again after a while if it has tries left.
function lose($: Now & Step, model: Model, src: string) {
	const step = tell(recordPage($, model))
	return pipe(
		Record.get(model.lost, src),
		Option.filter(lost => lost.state === 'waits' && model.lost !== $.model.lost),
		Option.match({
			onNone: () => step,
			onSome: lost =>
				step.run(
					Command.map(WaitToRetry.make({times: lost.times}), () => Message.PictureRetry({src, times: lost.times}))
				)
		})
	)
}

// A saved copy is drawn before the server answers. What the answer moves in it, such as a new chapter or one read on another device, fades to its place on the web, as the browser does a layout change.
function rearranged($: Now & Step, step: Step) {
	const [before, after] = Array.map([$.model, step.model], model =>
		Array.map(chaptersScreen(model, $.props.now).shelf.rows, Struct.get('id'))
	)
	return isChapter(step.model.route) ||
		Option.isNone(shelfReads($.model, $.props.session).shown) ||
		Equal.equals(before, after)
		? step
		: step.viewTransition(['design-layout'])
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Opm',
	props: screenProps(OpmRoute),
	restore: false
}).make({
	init: $ => initialModel($.props.route),
	parts: (p, model) => chapterParts(p, model, p.props),
	subscriptions: $ => chapterSubscriptions($.model),
	update: {
		// Back closes the chapter onto the section it was opened from, where the chapter shown before stays shown.
		Back: $ => {
			const search = {...libraryOf($.model.route).search, chapter: Option.none(), series: Option.none()}
			const list = OpmRoute.Library({params: {}, search})
			return $.evolve({behind: []}).run(goBack($.model.behind, route => !isChapter(route), list))
		},
		// It can say that the page shown is gone, which is all a turn to it waited for.
		Catalogue: ($, next) => tell(rearranged($, recordPage($, catalogued($.model, next.result)))),
		// The browser's Back goes to the section before.
		Choose: ($, next) => {
			const route = libraryOf($.model.route)
			if (sectionOf(route) === next.section && !isChapter(route)) return $
			const section = next.section === 'chapters' ? Option.none() : Option.some(next.section)
			const search = {chapter: Option.none(), section, series: Option.none()}
			return $.run(Command.asNoop(Router.patchSearch(OpmRoute, route, search, {history: 'push', scroll: false})))
		},
		CoverLost: ($, cover) => lose($, pictureLost($.model, cover), cover.src),
		Image: ($, image) => {
			const file = Record.get($.model.nativeFiles, image.src)
			if (image.renderer !== $.model.renderer || !Equal.equals(image.uri, file)) return $
			const model = imageOf($.model, image)
			if (image.aspect > 0) return recordPage($, reshaped($.model, model))
			const step = lose($, {...model, nativeFiles: Record.remove(model.nativeFiles, image.src)}, image.src)
			// A file that did not decode is dropped, to be downloaded again.
			return Option.match(image.uri, {onNone: () => step, onSome: uri => step.run(DropPage.make({uri}))})
		},
		Looked: ($, next) => $.set({...askAgain($.model, Function.constTrue), native: next.native}),
		Manifest: ($, next) => {
			const model = manifested($.model, next.key, next.result)
			const fresh = repaired(model, next.result)
			if (fresh !== model) return $.set(fresh)
			// A pager waiting at the edge turns into the chapter's first page once its pages come.
			const end = chapterView($.model)?.pages.length ?? 0
			return (chapterView(model)?.pages.length ?? 0) > end && Option.exists(model.reader, Struct.get('edge'))
				? follow(recordPage($, rested(model, end)))
				: $.set(model)
		},
		Open: ($, next) => {
			const search = {chapter: Option.some(next.chapter.number), series: Option.some(next.chapter.series)}
			return $.run(openItem(libraryOf($.model.route), isChapter, search))
		},
		PageFile: ($, page) => {
			// A pager built since asks for its own pages.
			if (page.renderer !== $.model.renderer) return $
			return Option.match(page.uri, {
				onNone: () => lose($, imageOf($.model, {...page, aspect: 0}), page.src),
				onSome: uri => $.evolve({nativeFiles: Record.set($.model.nativeFiles, page.src, uri)})
			})
		},
		PictureRetry: ($, next) => $.set(retried($.model, next)),
		Place: ($, place) => {
			const previous = targetOf($.model.route)
			const target = targetOf(place.route)
			const moved = followed($.model, place.route)
			if (Option.isSome(moved)) return $.evolve({...place, reader: moved})
			if (Equal.equals(previous, target)) return $.evolve(place)
			const model = opened({
				...newRenderer(askAgain($.model, lost => Equal.equals(lost.chapter, target))),
				...place,
				reader: readerFor(place.route),
				// The web measures each reader as it opens; the iPhone knows its screen's size at any time.
				readerSize: $.model.native ? $.model.readerSize : ReaderSize.make({})
			})
			return $.set(model).viewTransition([Predicate.isUndefined(previous) ? 'design-detail-in' : 'design-page'])
		},
		Progress: ($, next) => rearranged($, $.set(opened({...$.model, progress: next.result}))),
		ReaderLayout: ($, next) => {
			if (next.size.width <= 0 || next.size.height <= 0 || Equal.equals($.model.readerSize, next.size)) return $
			const resized = {...$.model, readerSize: next.size}
			return bookOf($.model.readerSize) !== bookOf(next.size) ||
				($.model.readerSize.width > 0 && Math.abs($.model.readerSize.width - next.size.width) > 1)
				? recordPage($, replaced(resized))
				: $.set(resized)
		},
		Search: ($, next) => {
			const search = {query: Option.liftPredicate(next.query, String.isNonEmpty)}
			return $.evolve({query: next.query}).run(
				Command.asNoop(Router.patchSearch(OpmRoute, libraryOf($.model.route), search, {scroll: false}))
			)
		},
		Settled: $ => recordPage($, settled($.model)),
		Turned: ($, next) => {
			const model = settleTurn($.model, next)
			return model === $.model ? $ : follow(recordPage($, model))
		}
	}
})

export type OpmScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const OpmApp = shellApp({name: 'OPM', route: OpmRoute, screen: Screen})
