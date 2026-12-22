import {
	Array,
	Cause,
	Equal,
	Equivalence,
	Filter,
	Function,
	HashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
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

import {PaneRead, READY} from '@deslop/components/panes'
import {openAfterDelete} from '@deslop/components/undo'
import {isDropped} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {Action, StashRoute, articleOf, navigation, parentOf, queryParam, tagOf} from '#reads'

import {
	Message,
	availablePicture,
	changeSearch,
	keptFile,
	paneOf,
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
import {ALREADY_SAVED, READING, libraryRow, lineOf, noteTone} from '#notes/screen.ts'
import {namedSize, picturesOf} from '#notes/shared.ts'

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

// The note the detail shows: the one chosen, else on the home the one opened last while the list still holds it, else the newest ready one, or the newest while none is, so the open Duo's second screen and the wide web's detail are the row the list selects. A search narrows it to what it found: no match leaves no detail, as the list says. The rail's tag narrows only the note the home opens on; a note opened by name always shows.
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
								Option.orElse(() => Array.head(listed)),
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

// The home, the same on every surface: its tags, and its notes in one list, newest first, a failed one in its place. The tag chosen narrows them in place; a search looks through every note and lists the tags it names, then its notes.
export function homeOf(model: Model, now: DateTime.Utc) {
	const all = shownNotes(model)
	const query = String.trim(model.search.text)
	const rail = tagRail(all, {query, tag: tagOf(model.route)})
	const notes = Option.match(rail.chosen, {onNone: () => all, onSome: tag => taggedNotes(all, tag)})
	const [refused, sending] = pipe(
		shownShares(model),
		Array.map(shareRow),
		Array.partition(Filter.fromPredicate(share => !share.sending))
	)
	return {
		listed: Array.map(notes, note => rowOf(model, note, now)),
		// Every note Stash holds, whatever the tag narrows the list to.
		notes: all,
		rail,
		// The shares Stash could not take, with why, and those still on their way.
		refused,
		results: String.isEmpty(query)
			? Option.none()
			: pipe(searchMatches(model), matches =>
					Option.some({
						read: paneOf(matches),
						rows: Array.map(valueOf(matches), note => rowOf(model, note, now)),
						tags: tagMatches(all, query)
					})
				),
		sending
	}
}

// The notes the home lists, in the order it shows them, which says which note follows a deleted one.
export function listedNotes(model: Model, now: DateTime.Utc) {
	const home = homeOf(model, now)
	const notes = HashMap.fromIterable(Array.map(home.notes, note => Tuple.make(note.id, note)))
	return pipe(
		home.results,
		Option.match({onNone: () => home.listed, onSome: results => results.rows}),
		Array.map(row => HashMap.get(notes, row.id)),
		Array.getSomes
	)
}

// What takes the place of the open note once it left the notes: the one that followed it, else the one before, else none. None at all while the open note is still there, or was not there before; one known to be `gone` is not, whatever a list read earlier says.
export function leftOpen(
	before: Model,
	after: Model,
	options: {readonly gone: Option.Option<string>; readonly now: DateTime.Utc}
) {
	return pipe(
		shownArticle(before),
		Option.filter(
			id =>
				Array.some(shownNotes(before), note => note.id === id) &&
				(Option.contains(options.gone, id) || !Array.some(shownNotes(after), note => note.id === id))
		),
		Option.map(id => Option.map(openAfterDelete(listedNotes(before, options.now), id), Struct.get('id')))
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
			// The one line under its headline, in words: who wrote it and where, and when it was saved, as `Lena Fischer on example.com, 24m ago`.
			meta: `${row.from}, ${row.when}`,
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
			// The shape of its own picture, once its text names it.
			size: Option.flatMap(availablePicture(model.thumbnails, row), src => namedSize(content, src)),
			summaryOnly: note.status === 'ready' && offline && Option.isNone(body),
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
	if (Option.contains(articleOf($.model.route), id)) {
		return $.set({...$.model, returns: Number.increment($.model.returns)})
	}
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

// The picture a note shows, by its key, the file the device keeps of it, and its site's icon.
type Pictured = {
	readonly file: Option.Option<string>
	readonly icon: ReturnType<typeof siteIcon>
	readonly key: Option.Option<string>
}

// Cheaper than comparing any two values, and a scroll compares thousands.
const sameText = Option.makeEquivalence(Equivalence.strictEqual<string>())

// A site's own icon, asked for once and kept for every note from there, unless it would not load.
function siteIcon(thumbnails: Model['thumbnails'], icon: Option.Option<string>) {
	return pipe(
		icon,
		Option.filter(wants => thumbnails[wants] !== 'failed'),
		Option.map(wants => ({kind: 'logo' as const, source: keptFile(thumbnails, wants), wants}))
	)
}

function makePhoneRow(row: ReturnType<typeof rowOf>, pictured: Pictured) {
	const stands = String.isEmpty(row.state)
	const from = Option.isSome(pictured.icon) ? row.facts : row.from
	return {
		...(stands ? {line: `${from}, ${row.since}`} : {line: row.state, rest: ` · ${row.detail}`}),
		fresh: row.fresh,
		id: noteRowId(row.id),
		label: Array.join([row.title, stands ? row.from : row.line, row.since], ', '),
		lineMark: pipe(
			pictured.icon,
			Option.filter(() => stands),
			Option.map(icon => ({...icon, source: Option.getOrUndefined(icon.source)})),
			Option.getOrUndefined
		),
		lineTone: Option.getOrUndefined(noteTone(row)),
		// Its picture, else the symbol of what it is.
		mark: {
			kind: 'picture' as const,
			source: Option.getOrUndefined(pictured.file),
			symbol: Option.isSome(pictured.key) ? ('photo' as const) : row.mark.symbol,
			wants: Option.getOrUndefined(pictured.key)
		},
		title: row.title
	}
}

// A note's row on the iPhone is kept until the note or a picture of its own changes, so one arriving among thousands draws one row.
const phoneRows = new WeakMap<
	ReturnType<typeof rowOf>,
	{readonly made: ReturnType<typeof makePhoneRow>; readonly pictured: Pictured}
>()

function phoneRowOf(row: ReturnType<typeof rowOf>, thumbnails: Model['thumbnails']) {
	const key = availablePicture(thumbnails, row)
	const pictured = {
		file: Option.flatMap(key, found => keptFile(thumbnails, found)),
		icon: siteIcon(thumbnails, row.icon),
		key
	} satisfies Pictured
	const known = phoneRows.get(row)
	if (
		Predicate.isNotUndefined(known) &&
		sameText(known.pictured.key, pictured.key) &&
		sameText(known.pictured.file, pictured.file) &&
		sameText(Option.map(known.pictured.icon, Struct.get('wants')), Option.map(pictured.icon, Struct.get('wants'))) &&
		sameText(
			Option.flatMap(known.pictured.icon, Struct.get('source')),
			Option.flatMap(pictured.icon, Struct.get('source'))
		)
	) {
		return known.made
	}
	const made = makePhoneRow(row, pictured)
	phoneRows.set(row, {made, pictured})
	return made
}

// The rows drawn last, with what they were drawn from.
const DRAWN = MutableRef.make<{
	readonly drawn: readonly ReturnType<typeof makePhoneRow>[]
	readonly rows: ReturnType<typeof homeOf>['listed']
	readonly thumbnails: Model['thumbnails']
}>({drawn: [], rows: [], thumbnails: {}})

// The notes as the iPhone lists them. Most redraws change no note and no picture, so thousands are looked through only when one did.
export function phoneRowsOf(rows: ReturnType<typeof homeOf>['listed'], thumbnails: Model['thumbnails']) {
	const last = MutableRef.get(DRAWN)
	if (
		last.thumbnails === thumbnails &&
		last.rows.length === rows.length &&
		Array.every(rows, (row, index) => row === last.rows[index])
	) {
		return last.drawn
	}
	const drawn = Array.map(rows, row => phoneRowOf(row, thumbnails))
	MutableRef.set(DRAWN, {drawn, rows, thumbnails})
	return drawn
}
