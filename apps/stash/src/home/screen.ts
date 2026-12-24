import {
	Array,
	Cause,
	DateTime,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, UiSchema} from 'effect/ui'
import type {Component} from 'effect/ui'

import {ageOf, agoOf, dayOf, inZone} from '@deslop/components/format'
import {focusTarget} from '@deslop/components/keys'
import {LOADING, READY} from '@deslop/components/panes'
import {NO_DELETIONS, deletionsOf, isDeleting, rowsRead, shownRows} from '@deslop/components/undo'
import {blockingFailure, failedPane, readCause} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {Action, Fetched, LoadPictures, Refused, ShareId, StashRoute, WriteFailure, articleOf, queryOf} from '#reads'

import {savedMatches} from './shared.ts'

import {NoteId, NoteItem, NotesError, TagName, TagSymbols, tagSymbolOf} from '#notes/contract.ts'
import {
	CaptureOffer,
	DroppedItem,
	captureTarget,
	isYouTube,
	openTarget,
	FROM,
	Query,
	siteOf,
	sourceOf
} from '#notes/shared.ts'
import {tagLabel} from '#rules/shared.ts'

export type ReadFailure = typeof ReadFailure.Type
export const ReadFailure = Schema.Union([
	AuthError,
	NotesError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
export type ReadNotes = typeof ReadNotes.Type
export const ReadNotes = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(NoteItem.json)})
export type ReadMatches = typeof ReadMatches.Type
export const ReadMatches = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(NoteId)})

// The same revision can be visible in the list and the reader together.
export type Thumbnail = typeof Thumbnail.Type
export const Thumbnail = Schema.Union([Schema.Literal('failed'), Schema.Struct({file: Schema.String})])

// A write on a note, and the note as it stood when asked: the note's row waits, dimmed, until the note changes or the write fails, so it never wakes for a moment before it goes.
export class Waiting extends Schema.Class<Waiting, {readonly brand: unique symbol}>('stash/Waiting')({
	// Which write this is, so only its own reply answers it: a late reply to an earlier write on the same note leaves it alone.
	attempt: Schema.Int,
	before: Schema.Option(NoteItem.json),
	id: NoteId,
	// Read again: its row reads Reading, undimmed, in the place it had, from the tap until the read it started lands, however soon the server answers.
	retry: Schema.Boolean,
	// A retried note was seen being read, so the next state that is not reading is where its read landed.
	seen: Schema.Boolean,
	settled: Schema.Boolean
}) {}

// What the screen keeps: the reads, the search typed, the pictures kept on the device, the saves the share extension could not hand over, the writes in flight, how many writes ended and how the last one did, and what the last failed action said.
export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an effect/ui Model, whose evolve updates drop a class prototype
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	article: AsyncResult.Schema({error: ReadFailure, success: Schema.String}),
	// How many writes on notes were sent, each wait numbered by it.
	asked: Schema.Int,
	capturing: Schema.Option(NoteId),
	// The note whose page was open when it was deleted, so Undo opens that page again, wherever the person went since.
	closed: Schema.Option(NoteId),
	// The notes deleted and not yet settled, and the one Undo offered.
	deletions: deletionsOf(NoteItem.json),
	// The shares whose delete is in flight, gone from the list until it fails.
	discarding: Schema.Array(ShareId),
	// A dropped link Stash already kept: its row says so in place, until the next drop or route.
	duplicate: Schema.Option(NoteId),
	// The note opened last, which the home keeps showing and marking after Back or a search while it is still there.
	lastOpen: Schema.Option(NoteId),
	// One object per screen mounted, which keeps what its rows draw with.
	mounted: Schema.declare(Predicate.isObject),
	notes: ReadNotes,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	// Counts the taps on the row of the note already open, which lead it to its top.
	returns: Schema.Int,
	// A search typed on a note went back to the list, whose address takes the search once it lands.
	retyped: Schema.Boolean,
	route: StashRoute,
	savedSignOut: Schema.Boolean,
	search: Schema.Struct({result: ReadMatches, revision: Schema.Int, text: Schema.String}),
	// The symbol each tag wears, as the organizer chose it.
	symbols: AsyncResult.Schema({error: ReadFailure, success: TagSymbols}),
	// The tags in the order they first stood in, so none moves under a finger as notes come and go.
	tags: Schema.Array(TagName),
	// The rows' pictures this device keeps, by their picture's key, as local files: the iPhone draws them offline and never sends its session to fetch them while drawing.
	thumbnails: Schema.Record(Schema.String, Thumbnail),
	// The open note's picture the viewer shows over everything, by its key, until it closes or the note goes.
	viewing: Schema.Option(Schema.String),
	waiting: Schema.Array(Waiting),
	writes: Schema.Struct({count: Schema.Int, feedback: Schema.Literals(['error', 'success'])})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: Model.fields.account},
	// A tag a search named or a note carries becomes the search's `#tag`.
	ApplyTag: {tag: TagName},
	Article: {id: NoteId, result: Model.fields.article},
	Back: {},
	// The note the open Duo shows by itself is being read, so it becomes the one chosen.
	Choose: {id: NoteId},
	// Escape in the web's search field, or leaving it empty.
	CloseSearch: {},
	// The viewer's close, a swipe down on the iPhone, Escape or a click outside the picture on the web.
	CloseViewer: {},
	// Deletes at once and offers Undo. `row` says it was asked of the note's row, which names it; the open note's own control stays in place as the next opens under it. `createdAt` is the save the control was drawn for.
	DeleteNote: {createdAt: Schema.DateTimeUtc, id: NoteId, row: Schema.Boolean},
	Deleted: {attempt: Schema.Int, failure: Schema.Option(WriteFailure)},
	DismissedProblem: {},
	DropRead: {input: Schema.OptionFromOptional(DroppedItem), problem: Schema.OptionFromOptional(Schema.String)},
	Dropped: {offer: CaptureOffer},
	// The tag rail's choice: one tag narrows the notes to it, none shows them all.
	Filter: {tag: Schema.Option(TagName)},
	// The pictures of the rows on screen, asked for together.
	LoadPictures: {keys: Schema.Array(Schema.String)},
	Notes: {result: Model.fields.notes},
	OpenArticle: {id: NoteId},
	// A note's original, opened outside Stash.
	OpenOriginal: {id: NoteId},
	// `/` on the web, which shows the search field and moves focus to it.
	OpenSearch: {},
	// The note opened in a deleted one's place has been on screen for a moment.
	OpenSettled: {},
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
	Restored: {attempt: Schema.Int, failure: Schema.Option(WriteFailure)},
	RetryPictures: {},
	Route: {route: StashRoute},
	Run: {action: Action},
	SavedSignOut: {value: Schema.Boolean},
	Search: {result: ReadMatches, revision: Schema.Int},
	SearchText: {text: Schema.String},
	Settled: {
		action: Action,
		attempt: Schema.Int,
		problem: Schema.OptionFromUndefinedOr(Schema.String),
		saved: Schema.Option(NoteId)
	},
	Symbols: {result: Model.fields.symbols},
	// Pictures that arrived, or could not be kept or drawn, since the last ones.
	Thumbnails: {fetched: Schema.Array(Fetched)},
	// Brings back the note deleted last.
	Undo: {attempt: Schema.Int},
	UndoExpired: {attempt: Schema.Int},
	// A retried note never seen being read stops reading after a while: the server may have answered with the note as it was.
	Unstick: {id: NoteId},
	// A picture of the open note tapped, or turned to in the viewer, which shows it over everything.
	ViewPicture: {src: Schema.String},
	Wake: {}
})

// The web's search field, which `/` shows and focuses.
export const SearchField = focusTarget('StashSearch')

export function initialModel(route: StashRoute): Model {
	return {
		account: AsyncResult.initial(),
		article: AsyncResult.initial(),
		asked: 0,
		capturing: Option.none(),
		closed: Option.none(),
		deletions: NO_DELETIONS,
		discarding: [],
		duplicate: Option.none(),
		lastOpen: articleOf(route),
		mounted: {},
		notes: AsyncResult.initial(),
		problem: Option.none(),
		refused: [],
		returns: 0,
		retyped: false,
		route,
		savedSignOut: false,
		// A reload or a link keeps the search its address carries.
		search: {result: AsyncResult.initial(), revision: 0, text: Option.getOrElse(queryOf(route), Function.constant(''))},
		symbols: AsyncResult.initial(),
		tags: [],
		thumbnails: {},
		viewing: Option.none(),
		waiting: [],
		writes: {count: 0, feedback: 'success'}
	}
}

export function changeSearch(model: Model, text: string): Model {
	if (String.trim(text) === String.trim(model.search.text)) return {...model, search: {...model.search, text}}
	return {
		...model,
		capturing: Option.none<NoteId>(),
		search: {result: AsyncResult.initial(), revision: Number.increment(model.search.revision), text}
	}
}

export function valueOf<A>(read: AsyncResult.AsyncResult<readonly A[], unknown>) {
	return Option.getOrElse(AsyncResult.value(read), Array.empty<A>)
}

// The note a write acts on; opening a link writes nothing, and a share is not a note yet.
function writtenNote(action: Action) {
	return Action.match(action, {
		Capture: input => Option.some(input.id),
		Discard: () => Option.none<NoteId>(),
		OpenLink: () => Option.none<NoteId>(),
		Retry: input => Option.some(input.id)
	})
}

// Whether two readings of a note left it read the same: a repeat share that only moves its original link, or tags rebalanced apart from any read, is no read.
const sameRead = Schema.toEquivalence(
	NoteItem.json.mapFields(Struct.pick(['failure', 'issue', 'picture', 'retryAt', 'status', 'summary', 'title']))
)

// Whether the server is reading a note now.
export function isReading(note: NoteItem) {
	return note.status === 'organizing'
}

// Whether a retried note's read is over: gone, or no longer reading once it was seen reading or came back changed.
function readLanded(waiting: Waiting, notes: readonly NoteItem[]) {
	return pipe(
		notes,
		Array.findFirst(note => note.id === waiting.id),
		Option.match({
			onNone: Function.constTrue,
			onSome: now =>
				!isReading(now) && (waiting.seen || !Option.exists(waiting.before, before => sameRead(before, now)))
		})
	)
}

// A write sent: its note's row waits from now. A second write on a note already waiting is not sent.
export function begin(model: Model, action: Action) {
	const capturing = Action.isAnyOf(['Capture'])(action) ? Option.some(action.id) : model.capturing
	// A new drop leaves the last one's mark on the note it found.
	const duplicate = Action.isAnyOf(['Capture'])(action) ? Option.none<NoteId>() : model.duplicate
	return Option.match(writtenNote(action), {
		// A share being deleted leaves the list at once, and a second delete of it is not sent; a failed delete brings it back.
		onNone: () => {
			if (!Action.isAnyOf(['Discard'])(action)) return Option.some(model)
			if (Array.contains(model.discarding, action.id)) return Option.none<Model>()
			return Option.some({...model, discarding: [...model.discarding, action.id]} satisfies Model)
		},
		onSome: id =>
			Array.some(model.waiting, found => found.id === id)
				? Option.none<Model>()
				: Option.some({
						...model,
						asked: Number.increment(model.asked),
						capturing,
						duplicate,
						waiting: [
							...model.waiting,
							Waiting.make({
								attempt: Number.increment(model.asked),
								before: Array.findFirst(valueOf(model.notes), note => note.id === id),
								id,
								retry: Action.isAnyOf(['Retry'])(action),
								seen: false,
								settled: false
							})
						]
					} satisfies Model)
	})
}

// A write answered: a failure says why and wakes its row at once; a capture has no row to wait in; a retry keeps reading until its read lands, which may already have happened.
export function settle(
	model: Model,
	reply: {readonly action: Action; readonly attempt: number; readonly problem: Option.Option<string>}
) {
	const action = reply.action
	const problem = reply.problem
	const id = writtenNote(action)
	const isWrite = !Action.isAnyOf(['OpenLink'])(action)
	const feedback = Option.isSome(problem) ? 'error' : 'success'
	// A deleted share leaves the shares once its file is gone, and `discarding` keeps it hidden until a read of the shares omits it too; a failed delete shows it again.
	const gone = Action.isAnyOf(['Discard'])(action) && Option.isNone(problem) ? Option.some(action.id) : Option.none()
	// A reply answers only the write that asked it: one whose note was deleted meanwhile, or an earlier one, answers nothing.
	function answers(found: Waiting) {
		return Option.contains(id, found.id) && found.attempt === reply.attempt
	}
	// Once the server was seen reading a retried note, the read's outcome is what its row shows, not a failed reply.
	const heard =
		Option.isNone(id) ||
		Array.some(model.waiting, found => answers(found) && !(Option.isSome(problem) && found.retry && found.seen))
	return {
		...model,
		discarding:
			Action.isAnyOf(['Discard'])(action) && Option.isSome(problem)
				? Array.filter(model.discarding, share => share !== action.id)
				: model.discarding,
		problem: heard ? Option.orElse(problem, () => model.problem) : model.problem,
		refused: Array.filter(model.refused, share => !Option.contains(gone, share.id)),
		waiting: Array.filterMap(model.waiting, found => {
			if (!answers(found)) return Result.succeed(found)
			if ((Option.isSome(problem) && !found.seen) || !found.retry || readLanded(found, valueOf(model.notes))) {
				return Result.failVoid
			}
			return Result.succeed(
				Waiting.make({
					attempt: found.attempt,
					before: found.before,
					id: found.id,
					retry: found.retry,
					seen: found.seen,
					settled: true
				})
			)
		}),
		writes: isWrite && heard ? {count: Number.increment(model.writes.count), feedback} : model.writes
	} satisfies Model
}

// Asks again for every picture of the notes that failed, also those a scroll left behind, so on a bad connection all of them are kept in the end. Any other that failed is forgotten, so an article that still shows it draws it again.
export function retryPictures($: Component.Step<Model, Message, never>) {
	const lost = pipe(
		Option.getOrElse(AsyncResult.value($.model.notes), Array.empty<NoteItem>),
		Array.flatMap(note => Array.getSomes([note.picture, note.icon])),
		Array.dedupe,
		Array.filter(key => $.model.thumbnails[key] === 'failed')
	)
	const next = $.evolve({
		thumbnails: Record.filter($.model.thumbnails, (result, key) => result !== 'failed' || Array.contains(lost, key))
	})
	return Array.isReadonlyArrayEmpty(lost) ? next : next.run(Command.asNoop(LoadPictures.make({keys: lost})))
}

export function loadPictures($: Component.Step<Model, Message, never>, keys: readonly string[]) {
	const missing = Array.filter(keys, key => !Record.has($.model.thumbnails, key))
	return Array.isReadonlyArrayEmpty(missing) ? $.model : $.run(Command.asNoop(LoadPictures.make({keys: missing})))
}

export function keptFile(thumbnails: Model['thumbnails'], key: string) {
	return pipe(
		Record.get(thumbnails, key),
		Option.filter(result => result !== 'failed'),
		Option.map(Struct.get('file'))
	)
}

// Keeps the pictures that arrived. One that fails while the viewer shows it closes the viewer for good, so a retry never reopens it unasked.
export function fetchedPictures(model: Model, fetched: readonly Fetched[]) {
	return {
		thumbnails: {
			...model.thumbnails,
			...Record.fromIterableWith(fetched, picture => [
				picture.key,
				Option.match(picture.file, {onNone: Function.constant('failed' as const), onSome: file => ({file})})
			])
		},
		viewing: Option.filter(
			model.viewing,
			shown => !Array.some(fetched, picture => picture.key === shown && Option.isNone(picture.file))
		)
	}
}

// A tag of the rail and how many notes carry it.
export type TagCount = {readonly count: number; readonly tag: TagName}

// Every tag and how many notes carry it, the most used first, then by name, counted once per list.
const counts = new WeakMap<readonly NoteItem[], readonly TagCount[]>()

function tagCounts(notes: readonly NoteItem[]) {
	const known = counts.get(notes)
	if (Predicate.isNotUndefined(known)) return known
	const counted = pipe(
		notes,
		Array.flatMap(Struct.get('tags')),
		Array.groupBy(Function.identity),
		Record.values,
		Array.map(found => ({count: found.length, tag: Array.headNonEmpty(found)}) satisfies TagCount),
		Array.sort(
			Order.combine(
				Order.flip(Order.mapInput(Order.Number, (entry: TagCount) => entry.count)),
				Order.mapInput(Order.String, (entry: TagCount) => entry.tag)
			)
		)
	)
	counts.set(notes, counted)
	return counted
}

// New notes arrived: a retried note stops waiting once its read landed, and a deleted note stays hidden until the read drops it.
export function landed(model: Model, notes: Model['notes']) {
	const listed = Option.getOrElse(AsyncResult.value(notes), Array.empty<NoteItem>)
	const waiting = Array.filterMap(model.waiting, found => {
		if (!found.retry) return Result.succeed(found)
		const next = Waiting.make({
			attempt: found.attempt,
			before: found.before,
			id: found.id,
			retry: true,
			seen: found.seen || Array.some(listed, note => note.id === found.id && isReading(note)),
			settled: found.settled
		})
		return found.settled && readLanded(next, listed) ? Result.failVoid : Result.succeed(next)
	})
	return {
		...model,
		deletions: Option.match(AsyncResult.value(notes), {
			onNone: () => model.deletions,
			onSome: read =>
				rowsRead(
					model.deletions,
					// To a delete, a later save of the same link is not its note: that one is gone, so the later save shows once Undo is no longer offered.
					Array.filter(
						read,
						note =>
							!Array.some(
								model.deletions.items,
								item => item.row.id === note.id && DateTime.isLessThan(item.row.createdAt, note.createdAt)
							)
					),
					() => Option.getOrUndefined(AsyncResult.value(model.notes)) !== read
				)
		}),
		notes,
		tags: Array.union(model.tags, Array.map(tagCounts(listed), Struct.get('tag'))),
		waiting
	} satisfies Model
}

// The notes whose rows wait, dimmed, on a write; a retried note reads Reading instead.
export function waitingNotes(model: Model) {
	return Array.filterMap(model.waiting, found => (found.retry ? Result.failVoid : Result.succeed(found.id)))
}

// The notes being read again since Read again, each keeping its place and its Read again, disabled, until the read lands.
export function rereadingNotes(model: Model) {
	return Array.filterMap(model.waiting, found => (found.retry ? Result.succeed(found.id) : Result.failVoid))
}

// The retried notes the server has answered but never shown being read, each given a while before it stops reading.
export function unseenRetries(model: Model) {
	return Array.filterMap(model.waiting, found =>
		found.retry && found.settled && !found.seen ? Result.succeed(found.id) : Result.failVoid
	)
}

// A retried note never seen being read stops reading: its row shows the note as the server last listed it.
export function unstuck(model: Model, id: NoteId) {
	return Array.filter(model.waiting, found => !(found.id === id && found.retry && found.settled && !found.seen))
}

// Every list's notes, web and iPhone alike: without the deleted, and with an undone one back in its place.
export function shownNotes(model: Model) {
	return shownRows(model.deletions, valueOf(model.notes))
}

// The notes a search matches among those listed, newest first: by the ids the server found, or offline by the kept summaries.
export function searchMatches(model: Model): Model['notes'] {
	const query = String.trim(model.search.text)
	if (isSavedRead(model.notes)) return AsyncResult.success(savedMatches(shownNotes(model), query))
	return AsyncResult.map(model.search.result, ids => {
		const found = HashSet.fromIterable(ids)
		return Array.filter(shownNotes(model), note => HashSet.has(found, note.id))
	})
}

// What a delete or its Undo leaves once answered: why it failed, and its haptic.
export function written(model: Model, problem: Option.Option<string>) {
	return {
		problem: Option.orElse(problem, () => model.problem),
		writes: {
			count: Number.increment(model.writes.count),
			feedback: Option.isSome(problem) ? ('error' as const) : ('success' as const)
		}
	}
}

// New shares read: a deleted one stays hidden while a read started before its delete still lists it.
export function landedShares(model: Model, refused: readonly Refused[]) {
	const listed = HashSet.fromIterable(Array.map(refused, Struct.get('id')))
	return {...model, discarding: Array.filter(model.discarding, id => HashSet.has(listed, id)), refused} satisfies Model
}

export function shownShares(model: Model) {
	const discarding = HashSet.fromIterable(model.discarding)
	return Array.filter(model.refused, share => !HashSet.has(discarding, share.id))
}

// Whether any write is still unanswered, which sign-out waits for.
export function writing(model: Model) {
	return Array.some(model.waiting, found => !found.settled) || isDeleting(model.deletions)
}

// Where a link is from, in words, and the symbol that stands for it where it has no picture. The notes view names a save's source with the same words.
export function sourceMark(link: Option.Option<string>, options: {readonly photo: boolean}) {
	return Option.match(link, {
		onNone: () => ({
			label: options.photo ? 'Photo' : 'Note',
			symbol: options.photo ? ('photo' as const) : ('doc.text' as const)
		}),
		onSome: href => {
			const site = sourceOf(href)
			if (site === 'X' || site === 'TikTok') return {label: site, symbol: 'link' as const}
			return {label: isYouTube(href) ? 'YouTube' : siteOf(href), symbol: 'link' as const}
		}
	})
}

// Resolve the device zone and its day once per clock tick, including after a change of zone.
const days = new WeakMap<DateTime.Utc, {readonly day: string; readonly zone: DateTime.TimeZone.Named}>()

function localClock(now: DateTime.Utc) {
	const known = days.get(now)
	if (Predicate.isNotUndefined(known)) return known
	const zone = DateTime.zoneMakeLocal()
	const local = DateTime.setZone(now, zone)
	const clock = {day: `${DateTime.zoneToString(zone)} ${DateTime.formatIsoDate(local)}`, zone}
	days.set(now, clock)
	return clock
}

// The device's day and zone, which every date a row shows depends on.
export function localToday(now: DateTime.Utc) {
	return localClock(now).day
}

// Saved within the last day: its row carries the new mark and ends on its age rather than its day.
function isFresh(at: DateTime.Utc, now: DateTime.Utc) {
	return Duration.toHours(DateTime.distance(at, now)) < 24
}

// When a note was saved, as the iPhone's list says it: `now`, `24 min` or `2 h` within a day, then `Yesterday`, else its `day`, as `20 Dec`.
function savedSince(at: DateTime.Utc, now: DateTime.Utc, day: string) {
	const distance = DateTime.distance(at, now)
	const minutes = Math.floor(Duration.toMinutes(distance))
	if (minutes < 1) return 'now'
	if (minutes < 60) return `${minutes}\u00a0min`
	if (isFresh(at, now)) return `${Math.floor(minutes / 60)}\u00a0h`
	if (minutes >= 48 * 60) return day
	const zone = localClock(now).zone
	const yesterday = pipe(now, DateTime.setZone(zone), DateTime.subtract({days: 1}))
	return DateTime.formatIsoDate(DateTime.setZone(at, zone)) === DateTime.formatIsoDate(yesterday) ? 'Yesterday' : day
}

export function noteRow(note: NoteItem, now: DateTime.Utc) {
	const link = openTarget(note)
	const photo = Option.isSome(note.file)
	const day = dayOf(DateTime.setZone(note.createdAt, localClock(now).zone), now)
	const fresh = isFresh(note.createdAt, now)
	const mark = sourceMark(link, {photo})
	// Only the listing's own saved, revisioned pictures (including generated video stills) can be requested.
	const prefix = `/api/notes/${note.id}/pictures/`
	const picture = Option.filter(
		note.picture,
		path =>
			String.startsWith(path, prefix) &&
			Option.isSome(String.match(String.slice(path, prefix.length), /^\d{1,4}(?:\?v=\.read-[a-zA-Z0-9]+)?$/u))
	)
	// Older sites were saved with their address as the author.
	const author = pipe(
		note.author,
		Option.map(String.trim),
		Option.filter(
			name =>
				String.isNonEmpty(name) &&
				!Array.some(Array.getSomes([link, note.url]), href =>
					String.includes(`${new URL(href).hostname}/`, `${name}/`)
				) &&
				Option.isNone(String.match(name, /^https?:\/\//iu))
		)
	)
	// Only the listing's own kept icons can be requested, never an address a note brings.
	const icon = Option.filter(note.icon, String.startsWith('/api/icons/'))
	const from = pipe(
		author,
		Option.filter(name => name !== mark.label),
		Option.match({
			onNone: () => ({short: mark.label, whole: mark.label}),
			onSome: name => ({short: name, whole: `${name} on ${mark.label}`})
		})
	)
	return {
		author,
		// The day it was saved, as "13 Dec".
		day,
		description: note.summary,
		// Who posted it, under its title, where its site's icon says the rest: `lena.makes`, else `lena.makes on X`, or the site alone, as `example.com`.
		facts: Option.isSome(icon) ? from.short : from.whole,
		// When it was saved as its row ends: `now`, `2 h`, or `13 Dec`.
		figure: fresh ? ageOf(note.createdAt, now) : day,
		// Saved within the last day, which its row marks as new.
		fresh,
		// Who posted it and where, in words, as `lena.makes on X`.
		from: from.whole,
		// Its site's own icon, by its key.
		icon,
		id: note.id,
		link,
		mark,
		picture,
		// This very save, as Delete names it: saved again, a link keeps its id but not its time.
		save: `${note.id}:${DateTime.toEpochMillis(note.createdAt)}`,
		since: savedSince(note.createdAt, now, day),
		title:
			photo && note.status !== 'ready'
				? `Photo · ${day} ${inZone(DateTime.setZone(note.createdAt, localClock(now).zone), 'second')}`
				: pipe(
						Option.some(String.trim(note.title)),
						// New shares use the URL as the provisional title.
						Option.filter(
							text =>
								String.isNonEmpty(text) &&
								Option.isNone(String.match(text, /^(?:https?:\/\/|(?:[\w-]+\.)+[a-z]{2,}(?:[/?#:]|$))/iu))
						),
						Option.orElse(() =>
							Option.map(link, href => String.replace(href, /^https?:\/\/(?:www\.)?|\/?(?:[?#].*)?$/giu, ''))
						),
						Option.getOrElse(Function.constant(mark.label))
					),
		// When it was saved, in words: `24m ago` within a day, else `13 Dec`.
		when: fresh ? String.uncapitalize(agoOf(note.createdAt, now)) : day
	}
}

// A note's picture, unless it would not load.
export function availablePicture(thumbnails: Model['thumbnails'], note: ReturnType<typeof noteRow>) {
	return Option.filter(note.picture, key => thumbnails[key] !== 'failed')
}

// A note's site icon, unless it would not load.
export function availableIcon(thumbnails: Model['thumbnails'], note: ReturnType<typeof noteRow>) {
	return Option.filter(note.icon, key => thumbnails[key] !== 'failed')
}

// The picture a list says would not load, by its key: it names one the device never got by that, and one it keeps by its file.
export function lostKey(thumbnails: Model['thumbnails'], picture: string) {
	return Array.findFirst(
		Record.keys(thumbnails),
		key => key === picture || Option.contains(keptFile(thumbnails, key), picture)
	)
}

export function shareRow(share: Refused) {
	const sending = Option.isSome(share.sending)
	const link = Option.fromUndefinedOr(captureTarget(share.text))
	return {
		id: share.id,
		line: sending ? 'Sending' : Option.getOrElse(share.refusal, Function.constant('Not sent · retrying')),
		mark: sourceMark(link, {photo: share.text === 'Photo'}),
		sending,
		title: Option.match(link, {
			onNone: () => share.text,
			onSome: href => String.replace(href, /^https?:\/\/(?:www\.)?|\/?(?:[?#].*)?$/giu, '')
		})
	}
}

// The word a search is being typed in: its last, a plain word or a `#tag` still being spelled, never a `from:` source.
function typedWord(query: string) {
	return pipe(
		String.split(String.trim(query), /\s+/u),
		Array.last,
		Option.filter(word => String.isNonEmpty(word) && !String.startsWith(String.toLowerCase(word), FROM))
	)
}

// The tags the word being typed names, which a search offers as filters ahead of its notes: `eng` finds engineering, and `c++` finds c++, the tag spelled as typed first, then the busiest; a tag the search already filters by is not offered again.
export function tagMatches(notes: readonly NoteItem[], query: string) {
	const chosen = HashSet.fromIterable(Query.parse(query).tags)
	return Option.match(typedWord(query), {
		onNone: Array.empty<TagName>,
		onSome: word => {
			const spelled = tagLabel(word)
			// Lone punctuation such as `-` finds no tag, as it finds no note.
			if (String.isEmpty(spelled) || Query.isBlank(Query.parse(word))) return []
			return pipe(
				notes,
				Array.flatMap(Struct.get('tags')),
				Array.filter(tag => String.includes(tag, spelled) && !HashSet.has(chosen, tag)),
				Array.groupBy(Function.identity),
				Record.values,
				Array.map(found => ({count: found.length, tag: Array.headNonEmpty(found)})),
				Array.sort(
					pipe(
						Order.Boolean,
						Order.mapInput((match: {readonly count: number; readonly tag: TagName}) => match.tag === spelled),
						Order.combine(
							Order.mapInput(Order.Number, (match: {readonly count: number; readonly tag: TagName}) => match.count)
						),
						Order.flip
					)
				),
				Array.map(Struct.get('tag'))
			)
		}
	})
}

// The symbol a tag wears: the organizer's, or the one its name says until that is read.
export function symbolOf(model: Model, tag: TagName) {
	return pipe(
		AsyncResult.value(model.symbols),
		Option.flatMap(symbols => Record.get(symbols, tag)),
		Option.getOrElse(() => tagSymbolOf(tag))
	)
}

// The tags over the list, the most used first, then by name, as they stood when Stash opened: each a tap from narrowing the notes to it, the one chosen marked, chosen only while a note carries it. None while a search runs, which looks through every note, or with fewer than two tags to choose between and none chosen, so a chosen tag always keeps All in reach.
export function tagRail(
	notes: readonly NoteItem[],
	options: {readonly order: readonly TagName[]; readonly query: string; readonly tag: Option.Option<TagName>}
) {
	const searching = String.isNonEmpty(String.trim(options.query))
	const places = Record.fromEntries(Array.map(options.order, (tag, at) => [tag, at]))
	// One not seen before stands after them.
	const tags = Array.sortWith(tagCounts(notes), entry => places[entry.tag] ?? options.order.length, Order.Number)
	const chosen = Option.filter(options.tag, tag => !searching && Array.some(tags, entry => entry.tag === tag))
	return {chosen, tags: !searching && (tags.length > 1 || Option.isSome(chosen)) ? tags : Array.empty<TagCount>()}
}

// The search once a tag becomes its filter: the word being typed gives way to `#tag`, a `#` word only to a tag that completes it, so `#eng` becomes `#engineering` while `#cooking` keeps its place beside `#design`; the rest of the search stays, and the tag is never named twice.
export function withTag(query: string, tag: TagName) {
	const words = String.split(String.trim(query), /\s+/u)
	return pipe(
		Option.exists(typedWord(query), word => !String.startsWith(word, '#') || String.includes(tag, tagLabel(word)))
			? Array.dropRight(words, 1)
			: words,
		Array.filter(word => String.isNonEmpty(word) && String.toLowerCase(word) !== `#${tag}`),
		Array.append(`#${tag}`),
		Array.join(' ')
	)
}

// How a pane's read stands: waiting for its first answer, failed with nothing to show and why, or ready. Live subscriptions reopen automatically. A failure after a first answer leaves the last value on screen.
export function paneOf(read: AsyncResult.AsyncResult<unknown, unknown>, noun = 'notes') {
	return Option.match(blockingFailure(read), {
		onNone: () => (Option.isNone(AsyncResult.value(read)) ? LOADING : READY),
		onSome: cause => failedPane(cause, {app: 'Stash', noun, why: readCause(cause, 'Stash')})
	})
}
