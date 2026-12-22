import {
	Array,
	Cause,
	Equal,
	Filter,
	Function,
	HashMap,
	HashSet,
	Option,
	Result,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Router} from 'effect/ui'
import type {Component} from 'effect/ui'

import {inZone} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {Freshness, headLine, verdictOf} from '@deslop/components/verdict'
import {isDropped} from '@deslop/runtime/client/live-stream'
import {isSavedRead, readFreshness} from '@deslop/runtime/client/snapshot'

import {Action, StashRoute, articleOf, navigation, parentOf, queryParam, tagOf} from '#reads'

import {
	Message,
	availablePicture,
	changeSearch,
	paneOf,
	rereadingNotes,
	searchMatches,
	settle,
	shareRow,
	shownNotes,
	shownShares,
	tagMatches,
	tagRail,
	valueOf
} from '#home/screen.ts'
import type {Model} from '#home/screen.ts'
import {NoteId, TagName} from '#notes/contract.ts'
import type {NoteItem} from '#notes/contract.ts'
import {ALREADY_SAVED, READING, libraryRow, lineOf, needsLook} from '#notes/screen.ts'
import {picturesOf} from '#notes/shared.ts'

// The id a note's row is selected by on the iPhone, so a share's row never opens a note.
export function noteRowId(id: NoteId) {
	return `note:${id}`
}

// What a tapped row opens: its note, or for a tag a search named, the notes that carry it.
export function selected(id: string): Option.Option<Message> {
	if (String.startsWith(id, 'tag:')) {
		return Option.map(Schema.decodeOption(TagName)(String.slice(id, 'tag:'.length)), tag => Message.ApplyTag({tag}))
	}
	return pipe(
		Option.liftPredicate(id, String.startsWith('note:')),
		Option.flatMap(found => Schema.decodeOption(NoteId)(String.slice(found, 'note:'.length))),
		Option.map(found => Message.OpenArticle({id: found}))
	)
}

// The notes a lone `#tag` narrows to, kept on the device, in their order.
function taggedNotes(notes: readonly NoteItem[], tag: TagName) {
	return Array.filter(notes, note => Array.some(note.tags, found => found === tag))
}

// What a finished search found, none while nothing is searched or the search still runs, so the detail keeps its note until the matches land.
function searchFound(model: Model) {
	if (String.isEmpty(String.trim(model.search.text))) return Option.none<readonly NoteItem[]>()
	return AsyncResult.value(searchMatches(model))
}

// The notes the search, else the rail's tag, leaves in the list: a tag counts while no search runs and a note still carries it, so a tag nothing holds never hides the list.
function narrowedNotes(model: Model) {
	const chosen = tagRail(shownNotes(model), {query: model.search.text, tag: tagOf(model.route)}).chosen
	return Option.getOrElse(searchFound(model), () =>
		Option.match(chosen, {onNone: () => shownNotes(model), onSome: tag => taggedNotes(shownNotes(model), tag)})
	)
}

// The search and tag an opened note keeps: those that list it, and none for a note they leave out, so the list beside it always has it.
function narrowingFor(model: Model, id: NoteId) {
	return Array.some(narrowedNotes(model), note => note.id === id)
		? {q: queryParam(model.search.text), tag: tagOf(model.route)}
		: {q: Option.none(), tag: Option.none()}
}

// The note the detail shows: the one chosen, else on the home the one opened last while the list still holds it, else the newest ready one, the list's first that opens, so the open Duo's second screen and the wide web's detail are the row the list selects. A search narrows it to what it found: no match leaves no detail, as the list says. The rail's tag narrows only the note the home opens on; a note opened by name always shows.
export function shownArticle(model: Model) {
	const listed = narrowedNotes(model)
	return pipe(
		articleOf(model.route),
		Option.filter(id => Option.isNone(searchFound(model)) || Array.some(listed, note => note.id === id)),
		Option.orElse(() =>
			StashRoute.isAnyOf(['Home'])(model.route)
				? pipe(
						model.lastOpen,
						Option.filter(id => Array.some(listed, note => note.id === id)),
						Option.orElse(() =>
							pipe(
								listed,
								Array.findFirst(note => note.status === 'ready'),
								Option.map(Struct.get('id'))
							)
						)
					)
				: Option.none<NoteId>()
		)
	)
}

// A note's row as every list draws it: one whose write waits reads as Reading, and a note Stash already had when it was dropped again says so first.
export function rowOf(model: Model, note: NoteItem, now: DateTime.Utc) {
	const row = libraryRow(note, now)
	const waiting = Array.findFirst(model.waiting, found => found.id === note.id)
	if (Option.isSome(waiting)) {
		return {
			...row,
			detail: row.facts,
			indicator: READING,
			line: lineOf(READING.label, row.facts),
			// A note read again keeps the reason its last read stopped, so the words under its state never change length while it reads.
			reason: pipe(
				waiting,
				Option.flatMap(Struct.get('before')),
				Option.match({onNone: () => row.reason, onSome: before => libraryRow(before, now).reason})
			),
			state: READING.label
		}
	}
	if (Option.contains(model.duplicate, note.id)) {
		return {...row, detail: row.line, line: lineOf(ALREADY_SAVED, row.line), state: ALREADY_SAVED}
	}
	return row
}

// The home, the same on every surface: the tag rail over its notes, its verdict over what needs a look only while something does, and its notes newest first with the shares still on their way on top. The rail's tag narrows the notes in place; a search keeps the verdict and lists what it found below it: the tags it names as filters, then its notes.
export function homeOf(model: Model, now: DateTime.Utc) {
	const all = shownNotes(model)
	const query = String.trim(model.search.text)
	const rail = tagRail(all, {query, tag: tagOf(model.route)})
	const notes = Option.match(rail.chosen, {onNone: () => all, onSome: tag => taggedNotes(all, tag)})
	const shares = Array.map(shownShares(model), shareRow)
	// A note needs a look by what Stash last stored, so one being read again keeps its place under the verdict, saying Reading, until the read lands, even while the server shows it being read.
	const rereading = HashSet.fromIterable(rereadingNotes(model))
	const [look, kept] = Array.partition(notes, note =>
		needsLook(libraryRow(note, now)) || HashSet.has(rereading, note.id)
			? Result.succeed(rowOf(model, note, now))
			: Result.fail(rowOf(model, note, now))
	)
	const rows = [...look, ...kept]
	const [refused, sending] = Array.partition(
		shares,
		Filter.fromPredicate(share => !share.sending)
	)
	const read = Array.countBy(rows, row => row.indicator === READING)
	return {
		// The line under its title only when it says something: how many notes are being read, and when the list is not current, when it last answered or that it is offline. Live and settled, the title stands alone.
		headLine: pipe(readFreshness(model.notes, {live: AsyncResult.isSuccess(model.notes)}), freshness => {
			const busy = read > 0 ? [`${read} ${String.toLowerCase(READING.label)}`] : []
			if (!Freshness.isAnyOf(['Live', 'Waiting'])(freshness)) return headLine(freshness, busy)
			return Array.join(busy, '')
		}),
		// What needs a look, under the verdict: reads that failed for good and shares Stash couldn't take.
		look: {notes: look, shares: refused},
		lookOpen: model.lookOpen,
		// Every note Stash holds, whatever the rail narrows the list to.
		notes: all,
		rail,
		results: String.isEmpty(query)
			? Option.none()
			: pipe(searchMatches(model), matches =>
					Option.some({
						read: paneOf(matches),
						rows: Array.map(valueOf(matches), note => rowOf(model, note, now)),
						tags: tagMatches(all, query)
					})
				),
		// The rest, newest first, the shares still on their way on top.
		rows: kept,
		sending,
		verdict: verdictOf([...Array.map(look, Struct.get('title')), ...Array.map(refused, Struct.get('title'))])
	}
}

// The notes the home lists, in the order it shows them, which says which note follows a deleted one.
export function listedNotes(model: Model, now: DateTime.Utc) {
	const home = homeOf(model, now)
	const notes = HashMap.fromIterable(Array.map(home.notes, note => Tuple.make(note.id, note)))
	return pipe(
		home.results,
		Option.match({onNone: () => [...home.look.notes, ...home.rows], onSome: results => results.rows}),
		Array.map(row => HashMap.get(notes, row.id)),
		Array.getSomes
	)
}

// An opened note shows its gist at once and its full text below it when it lands, so nothing above moves; the gist is all there is only when the text will not come.
export function reading(model: Model, now: DateTime.Utc) {
	const id = shownArticle(model)
	const item = Array.findFirst(shownNotes(model), note => Option.contains(id, note.id))
	const read = paneOf(model.notes)
	const body = AsyncResult.value(model.article)
	const offline =
		isSavedRead(model.notes) ||
		isSavedRead(model.article) ||
		(AsyncResult.isFailure(model.article) && isDropped(Cause.squash(model.article.cause)))
	// A note the notes lack is gone, a quiet state each platform words.
	const missing =
		PaneRead.is('Ready')(read) &&
		Option.exists(articleOf(model.route), open => !Array.some(valueOf(model.notes), note => note.id === open))
	const loaded = Option.match(item, {
		onNone: Function.constant(read),
		onSome: () => (offline || AsyncResult.isInitial(model.article) ? READY : paneOf(model.article, 'note'))
	})
	const article = Option.map(item, note => {
		const content = note.status === 'ready' ? Option.getOrElse(body, Function.constant('')) : ''
		const row = rowOf(model, note, now)
		const gist = String.trim(row.description)
		return {
			body: gist === String.trim(content) ? '' : content,
			// What it is about, the lede over its full text.
			gist: gist === String.trim(row.title) ? '' : gist,
			// The one line under its headline, in words: who wrote it and where, and when it was saved, as `Lena Fischer on example.com, saved 21 Dec at 09:12`.
			meta: `${String.isEmpty(row.byline) || row.byline === row.mark.label ? row.mark.label : `${row.byline} on ${row.mark.label}`}, saved ${row.day} at ${inZone(note.createdAt, 'minute')}`,
			note: row,
			// Its text may still land, and with it the shape of its picture.
			pending: note.status === 'ready' && !offline && Option.isNone(body),
			// Every picture it shows, its own first, as the viewer turns through them.
			pictures: pipe(
				availablePicture(model.thumbnails, row),
				Option.map(src => ({alt: row.title, size: Option.none(), src})),
				Option.toArray,
				Array.appendAll(picturesOf(content, row)),
				Array.dedupeWith((left, right) => left.src === right.src),
				// One that failed shows its words in the article, so the viewer leaves it out.
				Array.filter(found => model.thumbnails[found.src] !== 'failed')
			),
			summaryOnly: note.status === 'ready' && offline && Option.isNone(body) && !AsyncResult.isInitial(model.article),
			// Its tags in its head from the first frame, each narrowing the notes to it, so the text that lands under them never moves.
			tags: note.tags
		}
	})
	return {
		article,
		articleMissing: missing,
		articleOpen: Option.isSome(articleOf(model.route)),
		articleRead: loaded,
		// The open note's pictures while the viewer shows one, and where it stands among them; a picture the note no longer holds closes it.
		viewer: Option.flatMap(Option.all({found: article, src: model.viewing}), open =>
			pipe(
				open.found.pictures,
				Array.findFirstIndex(picture => picture.src === open.src),
				Option.map(index => ({index, pictures: open.found.pictures}))
			)
		)
	}
}
export const isDetail = StashRoute.isAnyOf(['Article'])

// A different note's body starts unread.
export function showing(model: Model, next: Model) {
	return Equal.equals(shownArticle(next), shownArticle(model)) ? next : {...next, article: AsyncResult.initial()}
}

// Shows another note in a deleted one's place, or a note Undo brought back: an open one gives its page to it, and with none left goes back to the list; on the home it is the one shown beside the list. A note whose page closed with it opens its page again. One that a search typed or a tag chosen since leaves out clears both, so the list beside it has it; so does a note Undo brought back while a search still runs, whose matches may leave it out.
export function showInstead($: Component.Step<Model, Message, never>, next: Model, id: Option.Option<NoteId>) {
	const opened = {...next, lastOpen: id, viewing: Option.none<string>()}
	const searching = String.isNonEmpty(String.trim(opened.search.text)) && Option.isNone(searchFound(opened))
	const leftOut = Option.exists(
		id,
		found =>
			!Array.some(narrowedNotes(opened), note => note.id === found) ||
			(searching && !Array.some(shownNotes($.model), note => note.id === found))
	)
	const shown = leftOut ? changeSearch(opened, '') : opened
	const reopens = Option.exists($.model.closed, closed => Option.contains(id, closed))
	if (!isDetail($.model.route) && !reopens) {
		if (!leftOut || !StashRoute.isAnyOf(['Home'])($.model.route)) return $.set(showing($.model, shown))
		const route = StashRoute.Home({search: {q: Option.none(), tag: Option.none()}})
		return $.set(showing($.model, {...shown, route})).run(
			Command.asNoop(
				Router.patchSearch(
					StashRoute,
					$.model.route,
					{q: undefined, tag: undefined},
					{history: 'replace', scroll: false}
				)
			)
		)
	}
	const route = Option.match(id, {
		onNone: () => parentOf($.model.route),
		onSome: found => StashRoute.Article({params: {id: found}, search: narrowingFor(shown, found)})
	})
	return $.set(showing($.model, {...shown, route})).run(
		navigation.issue(Option.isSome(id) ? 'select' : 'back', $.model.route, route)
	)
}

export function openArticle($: Component.Step<Model, Message, never>, id: NoteId) {
	if (Option.contains(articleOf($.model.route), id)) return $.set($.model)
	const route = StashRoute.Article({params: {id}, search: narrowingFor($.model, id)})
	return $.run(navigation.issue('select', $.model.route, route))
}

export function back($: Component.Step<Model, Message, never>) {
	return $.run(navigation.issue('back', $.model.route, parentOf($.model.route)))
}

// A drop answered: a link Stash already kept marks its row in place, where the list shows it, and nothing else moves.
export function settled($: Component.Step<Model, Message, never>, input: Extract<Message, {_tag: 'Settled'}>) {
	const next = $.set(settle($.model, input))
	if (!Action.isAnyOf(['Capture'])(input.action) || !Option.contains($.model.capturing, input.action.id)) {
		return next
	}
	const done = next.evolve({capturing: Option.none()})
	if (Option.contains(input.saved, input.action.id)) return done
	// A link Stash already kept opens its note, marked as already saved, wherever its row sits.
	const marked = done.evolve({duplicate: input.saved})
	return Option.match(input.saved, {onNone: () => marked, onSome: id => openArticle(marked, id)})
}

// The label over a note's gist when only the gist was kept for offline reading.
export const OFFLINE_SUMMARY = 'Offline · Summary'
