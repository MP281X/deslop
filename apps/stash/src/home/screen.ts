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

import {ageOf, dayOf, inZone} from '@deslop/components/format'
import {focusTarget} from '@deslop/components/keys'
import {executableMark} from '@deslop/components/marks'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, readCause} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {Action, LoadPicture, Refused, ShareId, StashRoute, articleOf, queryOf} from '#reads'

import {artwork} from './artwork.gen.ts'
import {savedMatches} from './shared.ts'

import {NoteId, NoteItem, NotesError, TagName} from '#notes/contract.ts'
import {
	CaptureOffer,
	DroppedItem,
	captureTarget,
	coverPath,
	isYouTube,
	openTarget,
	FROM,
	Query,
	sourceOf
} from '#notes/shared.ts'
import {tagLabel} from '#rules/shared.ts'

const SITES: Readonly<Record<string, string>> = {
	'developer.chrome.com': 'Chrome',
	'nodejs.org': 'Node.js',
	'typescriptlang.org': 'TypeScript'
}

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
	// A delete: its note leaves every list at once, and comes back only if the delete fails.
	removal: Schema.Boolean,
	// Read again: its row reads Reading, undimmed, in the place it had, from the tap until the read it started lands, however soon the server answers.
	retry: Schema.Boolean,
	// A retried note was seen being read, so the next state that is not reading is where its read landed.
	seen: Schema.Boolean,
	settled: Schema.Boolean
}) {}

export type AskedFrom = typeof AskedFrom.Type
export const AskedFrom = Schema.Literals(['row', 'detail'])

// What the screen keeps: the reads, the search typed, the pictures kept on the device, the saves the share extension could not hand over, the writes in flight, how many writes ended and how the last one did, and what the last failed action said.
export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an effect/ui Model, whose evolve updates drop a class prototype
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	article: AsyncResult.Schema({error: ReadFailure, success: Schema.String}),
	// How many writes on notes were sent, each wait numbered by it.
	asked: Schema.Int,
	capturing: Schema.Option(NoteId),
	deleting: Schema.Option(NoteId),
	// Where Delete was asked, so its question grows out of that place alone: a row's swipe, or the open note's bar.
	deletingFrom: AskedFrom,
	// The shares whose delete is in flight, gone from the list until it fails.
	discarding: Schema.Array(ShareId),
	// A dropped link Stash already kept: its row says so in place, until the next drop or route.
	duplicate: Schema.Option(NoteId),
	// The note opened last, which the home keeps showing and marking after Back or a search while it is still there.
	lastOpen: Schema.Option(NoteId),
	// Whether the home's verdict shows what needs a look under it.
	lookOpen: Schema.Boolean,
	// One object per screen mounted, which keeps what its rows draw with.
	mounted: Schema.declare(Predicate.isObject),
	notes: ReadNotes,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	// A search typed on a note went back to the list, whose address takes the search once it lands.
	retyped: Schema.Boolean,
	route: StashRoute,
	savedSignOut: Schema.Boolean,
	search: Schema.Struct({result: ReadMatches, revision: Schema.Int, text: Schema.String}),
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
	AskDelete: {from: AskedFrom, id: NoteId},
	Back: {},
	// Escape in the web's search field, or leaving it empty.
	CloseSearch: {},
	// The viewer's close, a swipe down on the iPhone, Escape or a click outside the picture on the web.
	CloseViewer: {},
	ConfirmDelete: {id: NoteId},
	DismissDelete: {},
	DismissedProblem: {},
	DropRead: {input: Schema.OptionFromOptional(DroppedItem), problem: Schema.OptionFromOptional(Schema.String)},
	Dropped: {offer: CaptureOffer},
	// The tag rail's choice: one tag narrows the notes to it, none shows them all.
	Filter: {tag: Schema.Option(TagName)},
	// The app's mark: the notes with nothing open.
	Home: {},
	LoadPicture: {key: Schema.String},
	Notes: {result: Model.fields.notes},
	OpenArticle: {id: NoteId},
	// A note's original, opened outside Stash.
	OpenOriginal: {id: NoteId},
	// `/` on the web, which shows the search field and moves focus to it.
	OpenSearch: {},
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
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
	Thumbnail: {file: Schema.Option(Schema.String), key: Schema.String},
	// The home's verdict opens or closes what needs a look.
	ToggleLook: {},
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
		deleting: Option.none(),
		deletingFrom: 'row',
		discarding: [],
		duplicate: Option.none(),
		lastOpen: articleOf(route),
		lookOpen: false,
		mounted: {},
		notes: AsyncResult.initial(),
		problem: Option.none(),
		refused: [],
		retyped: false,
		route,
		savedSignOut: false,
		// A reload or a link keeps the search its address carries.
		search: {result: AsyncResult.initial(), revision: 0, text: Option.getOrElse(queryOf(route), Function.constant(''))},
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
		Remove: input => Option.some(input.id),
		Retry: input => Option.some(input.id)
	})
}

// Whether two readings of a note say the same, field by field: the copy a write keeps is a plain record, never the listed instance.
const sameNote = Schema.toEquivalence(NoteItem.json)

// Whether two readings of a note left it read the same: a repeat share that only moves its original link, or tags rebalanced apart from any read, is no read.
const sameRead = Schema.toEquivalence(
	NoteItem.json.mapFields(
		Struct.pick(['coverRevision', 'failure', 'issue', 'pictures', 'reread', 'retryAt', 'status', 'summary', 'title'])
	)
)

// Whether a note no longer stands as it did when its write was asked: changed, gone, or, for a capture, there at last.
function changed(waiting: Waiting, notes: readonly NoteItem[]) {
	const now = Array.findFirst(notes, note => note.id === waiting.id)
	return !Option.match(waiting.before, {
		onNone: () => Option.isNone(now),
		onSome: before => Option.exists(now, found => sameNote(found, before))
	})
}

// The notes as listed or found, without those a delete is still taking away. A failed delete drops its wait, so the note is back where the read lists it.
export function withoutRemoved(notes: Model['notes'], waiting: readonly Waiting[]) {
	const removed = HashSet.fromIterable(
		Array.filterMap(waiting, found => (found.removal ? Result.succeed(found.id) : Result.failVoid))
	)
	if (HashSet.size(removed) === 0) return notes
	return AsyncResult.map(
		notes,
		Array.filter(note => !HashSet.has(removed, note.id))
	)
}

// Whether the server is reading a note now: a first read, or a kept copy being read again.
export function isReading(note: NoteItem) {
	return note.status === 'organizing' || note.reread === 'reading'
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

// A write sent: its note's row waits from now, and a deleted note leaves the list at once. A second write on a note already waiting is not sent, except a delete of a note being read again, which takes over its wait.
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
			Array.some(model.waiting, found => found.id === id && !(found.retry && Action.isAnyOf(['Remove'])(action)))
				? Option.none<Model>()
				: Option.some({
						...model,
						asked: Number.increment(model.asked),
						capturing,
						deleting: Option.filter(model.deleting, asked => asked !== id),
						duplicate,
						waiting: [
							...Array.filter(model.waiting, found => found.id !== id),
							Waiting.make({
								attempt: Number.increment(model.asked),
								before: Array.findFirst(valueOf(model.notes), note => note.id === id),
								id,
								removal: Action.isAnyOf(['Remove'])(action),
								retry: Action.isAnyOf(['Retry'])(action),
								seen: false,
								settled: false
							})
						]
					} satisfies Model)
	})
}

// A write answered: a failure says why and wakes its row at once; a success keeps the row waiting until the note it changed arrives, then plays its haptic. A capture has no row to wait in. A retry keeps reading until its read lands, which may already have happened.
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
	// A reply answers only the write that asked it: a read again a delete took over, or an earlier one, answers nothing.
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
			// A delete already took its note out of the shown list, so only a landed list that omits it ends the wait; until then a late list cannot bring it back.
			if (
				(Option.isSome(problem) && !(found.retry && found.seen)) ||
				Action.isAnyOf(['Capture'])(action) ||
				(found.retry ? readLanded(found, valueOf(model.notes)) : !found.removal && changed(found, valueOf(model.notes)))
			) {
				return Result.failVoid
			}
			return Result.succeed(
				Waiting.make({
					attempt: found.attempt,
					before: found.before,
					id: found.id,
					removal: found.removal,
					retry: found.retry,
					seen: found.seen,
					settled: true
				})
			)
		}),
		writes: isWrite && heard ? {count: Number.increment(model.writes.count), feedback} : model.writes
	} satisfies Model
}

export function retryPictures(model: Model) {
	return Record.filter(model.thumbnails, result => result !== 'failed')
}

export function loadPicture($: Component.Step<Model, Message, never>, input: Extract<Message, {_tag: 'LoadPicture'}>) {
	if (Record.has($.model.thumbnails, input.key)) return $.model
	return $.run(Command.map(LoadPicture.make({key: input.key}), file => Message.Thumbnail({file, key: input.key})))
}

export function keptFile(thumbnails: Model['thumbnails'], key: string) {
	return pipe(
		Record.get(thumbnails, key),
		Option.filter(result => result !== 'failed'),
		Option.map(Struct.get('file'))
	)
}

export function fetchedPicture(model: Model, input: Extract<Message, {_tag: 'Thumbnail'}>) {
	const result: Thumbnail = Option.match(input.file, {
		onNone: Function.constant('failed' as const),
		onSome: file => ({file})
	})
	return {...model.thumbnails, [input.key]: result}
}

// New notes arrived: a row whose write was answered stops waiting once its note changed, a retried note once its read landed, and a deleted note stays hidden until the read drops it.
export function landed(model: Model, notes: Model['notes']) {
	const listed = Option.getOrElse(AsyncResult.value(notes), Array.empty<NoteItem>)
	const ids = HashSet.fromIterable(Array.map(listed, Struct.get('id')))
	const waiting = Array.filterMap(model.waiting, found => {
		if (found.retry) {
			const next = Waiting.make({
				attempt: found.attempt,
				before: found.before,
				id: found.id,
				removal: false,
				retry: true,
				seen: found.seen || Array.some(listed, note => note.id === found.id && isReading(note)),
				settled: found.settled
			})
			return found.settled && readLanded(next, listed) ? Result.failVoid : Result.succeed(next)
		}
		const kept = found.removal ? HashSet.has(ids, found.id) : !changed(found, listed)
		return !found.settled || kept ? Result.succeed(found) : Result.failVoid
	})
	return {
		...model,
		deleting: Option.filter(model.deleting, id =>
			Array.some(
				listed,
				note =>
					note.id === id &&
					note.status !== 'organizing' &&
					Array.some(valueOf(model.notes), prior => prior.id === id && prior.status === note.status)
			)
		),
		notes,
		thumbnails:
			AsyncResult.isSuccess(notes) && !AsyncResult.isSuccess(model.notes) ? retryPictures(model) : model.thumbnails,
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

// Every list's notes and shares, web and iPhone alike: without those a delete is taking away.
export function shownNotes(model: Model) {
	return valueOf(withoutRemoved(model.notes, model.waiting))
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
	return Array.some(model.waiting, found => !found.settled)
}

// Source marks are bundled. Never send a saved URL to an icon service. The notes view names a save's source with the same words.
export function sourceMark(link: Option.Option<string>, options: {readonly photo: boolean}) {
	return Option.match(link, {
		onNone: () => ({
			label: options.photo ? 'Photo' : 'Note',
			symbol: options.photo ? ('photo' as const) : ('doc.text' as const)
		}),
		onSome: href => {
			const site = sourceOf(href)
			if (site === 'X') return {label: site, pale: true, source: artwork.x}
			if (site === 'TikTok') return {label: site, pale: true, source: artwork.tiktok}
			if (isYouTube(href)) return {label: 'YouTube', source: artwork.youtube}
			const host = String.replace(new URL(href).hostname, /^www\./u, '')
			if (host === 'github.com' || host === 'gist.github.com') {
				return {label: 'GitHub', pale: true, source: artwork.github}
			}

			return pipe(
				Record.get(SITES, host),
				Option.flatMap(name => Option.map(executableMark(name), source => ({label: name, source}))),
				Option.getOrElse(() => ({label: host, symbol: 'link' as const}))
			)
		}
	})
}

// New shares use the URL as the provisional title and older sites often saved the hostname as author.
function caption(value: string) {
	return Option.liftPredicate(
		String.trim(value),
		text =>
			String.isNonEmpty(text) &&
			Option.isNone(String.match(text, /^(?:https?:\/\/|(?:[\w-]+\.)+[a-z]{2,}(?:[/?#:]|$))/iu))
	)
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

function localDay(at: DateTime.Utc, now: DateTime.Utc) {
	return dayOf(DateTime.setZone(at, localClock(now).zone), now)
}

// Saved within the last day: its row carries the new mark and ends on its age rather than its day.
function isFresh(at: DateTime.Utc, now: DateTime.Utc) {
	return Duration.toHours(DateTime.distance(at, now)) < 24
}

// When a note was saved, as its row's trailing figure: its age within a day, as `now` or `2 h`, else its day, as `13 Dec`.
function savedFigure(at: DateTime.Utc, now: DateTime.Utc) {
	return isFresh(at, now) ? ageOf(at, now) : localDay(at, now)
}

export function noteRow(note: NoteItem, now: DateTime.Utc) {
	const link = openTarget(note)
	const photo = Option.isSome(note.file)
	const day = localDay(note.createdAt, now)
	const mark = sourceMark(link, {photo})
	const cover = Option.fromUndefinedOr(coverPath(note))
	// Only the listing's own saved, revisioned pictures (including generated video stills) can be requested.
	const prefix = `/api/notes/${note.id}/pictures/`
	const picture = pipe(
		note.picture,
		Option.filter(
			path =>
				String.startsWith(path, prefix) &&
				Option.isSome(String.match(String.slice(path, prefix.length), /^\d{1,4}(?:\?v=\.read-[a-zA-Z0-9]+)?$/u))
		),
		Option.orElse(() => cover)
	)
	const author = Option.flatMap(note.author, caption)
	return {
		author,
		// Who posted it, as "lena.makes"; the source is carried by its mark.
		byline: Option.getOrElse(author, Function.constant('')),
		cover,
		// The day it was saved, as "13 Dec".
		day,
		description: note.summary,
		// Where it is from, the fact its row's line holds once it is read: a site's domain, as `example.com`, or for a post on a known platform who posted it, as `lena.makes`. Its tags stand in the rail over the list and in the open note.
		facts: Predicate.hasProperty(mark, 'source') ? Option.getOrElse(author, () => mark.label) : mark.label,
		// When it was saved as its row ends: `now`, `2 h`, or `13 Dec`.
		figure: savedFigure(note.createdAt, now),
		// Saved within the last day, which its row marks as new.
		fresh: isFresh(note.createdAt, now),
		id: note.id,
		link,
		mark,
		picture,
		title:
			photo && note.status !== 'ready'
				? `Photo · ${day} ${inZone(DateTime.setZone(note.createdAt, localClock(now).zone), 'second')}`
				: Option.getOrElse(caption(note.title), () =>
						Option.match(link, {
							onNone: () => mark.label,
							onSome: href => String.replace(href, /^https?:\/\/(?:www\.)?|\/?(?:[?#].*)?$/giu, '')
						})
					)
	}
}

// On a failed document picture, try the independently kept original cover before the source mark.
export function availablePicture(thumbnails: Model['thumbnails'], note: ReturnType<typeof noteRow>) {
	return Array.findFirst(Array.getSomes([note.picture, note.cover]), key => thumbnails[key] !== 'failed')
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

// The tags over the list, the most used first, then by name: each a tap from narrowing the notes to it, the one chosen marked, chosen only while a note carries it. None while a search runs, which looks through every note, or with fewer than two tags to choose between and none chosen, so a chosen tag always keeps All in reach.
export function tagRail(
	notes: readonly NoteItem[],
	options: {readonly query: string; readonly tag: Option.Option<TagName>}
) {
	const searching = String.isNonEmpty(String.trim(options.query))
	const tags = tagCounts(notes)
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
		onSome: cause => PaneRead.Failed({cause: readCause(cause, 'Stash'), noun})
	})
}
