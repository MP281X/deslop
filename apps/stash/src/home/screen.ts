import {
	Number,
	Array,
	DateTime,
	Duration,
	Cause,
	Equal,
	Function,
	Option,
	Order,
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

import {ageOf, countOf, dayOf, inZone} from '@deslop/components/format'
import {focusTarget} from '@deslop/components/keys'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {Action, LoadPicture, Refused, StashRoute, problemText} from '#reads'

import {artwork} from './artwork.gen.ts'

import {NoteId, NoteItem, NotesError, Page, RuleChange, TagItem, TagName} from '#notes/contract.ts'
import {
	CaptureOffer,
	Clipboard,
	captureTarget,
	coverPath,
	isYouTube,
	openTarget,
	Query,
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
export type ReadTags = typeof ReadTags.Type
export const ReadTags = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(TagItem)})

// The same revision can be visible in the list and the reader together.
export type Thumbnail = typeof Thumbnail.Type
export const Thumbnail = Schema.Union([Schema.Literal('failed'), Schema.Struct({file: Schema.String})])

// A write on a note, and the note as it stood when asked: the note's row waits, dimmed, until the note changes or the write fails, so it never wakes for a moment before it goes.
export class Waiting extends Schema.Class<Waiting, {readonly brand: unique symbol}>('stash/Waiting')({
	before: Schema.Option(NoteItem.json),
	id: NoteId,
	settled: Schema.Boolean
}) {}

// How the web lists saves: rows by default, or pictures when asked.
export type SavesView = typeof SavesView.Type
export const SavesView = Schema.Literals(['list', 'pictures'])

// What the screen keeps: the reads, the search typed, the pictures kept on the device, the saves the share extension could not hand over, the writes in flight, how many writes ended and how the last one did, and what the last failed action said.
export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an effect/ui Model, whose evolve updates drop a class prototype
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	article: AsyncResult.Schema({error: ReadFailure, success: Schema.String}),
	capturing: Schema.Option(NoteId),
	deleting: Schema.Option(NoteId),
	duplicate: Schema.Option(NoteId),
	feed: AsyncResult.Schema({error: ReadFailure, success: Schema.Array(RuleChange.json)}),
	hasListBehind: Schema.Boolean,
	notes: ReadNotes,
	page: AsyncResult.Schema({error: ReadFailure, success: Page}),
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	route: StashRoute,
	savedSignOut: Schema.Boolean,
	search: Schema.Struct({result: ReadNotes, revision: Schema.Int, text: Schema.String}),
	searchVisible: Schema.Boolean,
	tags: ReadTags,
	// The rows' pictures this device keeps, by their picture's key, as local files: the iPhone draws them offline and never sends its session to fetch them while drawing.
	thumbnails: Schema.Record(Schema.String, Thumbnail),
	view: SavesView,
	waiting: Schema.Array(Waiting),
	writes: Schema.Struct({count: Schema.Int, feedback: Schema.Literals(['error', 'success'])})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: Model.fields.account},
	Article: {id: NoteId, result: Model.fields.article},
	AskDelete: {id: NoteId},
	Back: {},
	Choose: {id: TimeFrame},
	ConfirmDelete: {id: NoteId},
	DismissDelete: {},
	DismissedProblem: {},
	Dropped: {offer: CaptureOffer},
	Feed: {result: Model.fields.feed},
	LoadPicture: {key: Schema.String},
	Notes: {result: Model.fields.notes},
	Open: {tag: TagName},
	OpenArticle: {id: NoteId},
	Page: {result: Model.fields.page, tag: Schema.String},
	Pasted: {input: Schema.OptionFromOptional(Clipboard), problem: Schema.OptionFromOptional(Schema.String)},
	// `/` on the web, which moves focus to the search field.
	PressedSearch: {},
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
	Route: {route: StashRoute},
	Run: {action: Action},
	SavedSignOut: {value: Schema.Boolean},
	Search: {result: Model.fields.notes, revision: Schema.Int},
	SearchText: {text: Schema.String},
	SearchVisible: {visible: Schema.Boolean},
	Settled: {action: Action, problem: Schema.OptionFromUndefinedOr(Schema.String), saved: Schema.Option(NoteId)},
	ShowAs: {view: SavesView},
	Tags: {result: Model.fields.tags},
	Thumbnail: {file: Schema.Option(Schema.String), key: Schema.String},
	Wake: {}
})

// The web's search field, which `/` focuses.
export const SearchField = focusTarget('StashSearch')

export function initialModel(route: StashRoute): Model {
	return {
		account: AsyncResult.initial(),
		article: AsyncResult.initial(),
		capturing: Option.none(),
		deleting: Option.none(),
		duplicate: Option.none(),
		feed: AsyncResult.initial(),
		hasListBehind: false,
		notes: AsyncResult.initial(),
		page: AsyncResult.initial(),
		problem: Option.none(),
		refused: [],
		route,
		savedSignOut: false,
		search: {result: AsyncResult.initial(), revision: 0, text: ''},
		searchVisible: false,
		tags: AsyncResult.initial(),
		thumbnails: {},
		view: 'list',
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

// Whether a note no longer stands as it did when its write was asked: changed, gone, or, for a capture, there at last.
function changed(waiting: Waiting, notes: readonly NoteItem[]) {
	const now = Array.findFirst(notes, note => note.id === waiting.id)
	return !Option.match(waiting.before, {
		onNone: () => Option.isNone(now),
		onSome: before => Option.exists(now, found => Equal.equals(found, before))
	})
}

// A write sent: its note's row waits from now. A second write on a note already waiting is not sent.
export function begin(model: Model, action: Action) {
	const capturing = Action.isAnyOf(['Capture'])(action) ? Option.some(action.id) : model.capturing
	return Option.match(writtenNote(action), {
		onNone: () => Option.some(model),
		onSome: id =>
			Array.some(model.waiting, found => found.id === id)
				? Option.none<Model>()
				: Option.some({
						...model,
						capturing,
						waiting: [
							...model.waiting,
							Waiting.make({before: Array.findFirst(valueOf(model.notes), note => note.id === id), id, settled: false})
						]
					} satisfies Model)
	})
}

// A write answered: a failure says why and wakes its row at once; a success keeps the row waiting until the note it changed arrives, then plays its haptic. A capture has no row to wait in.
export function settle(model: Model, action: Action, problem: Option.Option<string>) {
	const id = writtenNote(action)
	const isWrite = !Action.isAnyOf(['OpenLink'])(action)
	const feedback = Option.isSome(problem) ? 'error' : 'success'
	// A deleted share leaves its row only once its file is gone, so a failed delete keeps it listed.
	const gone = Action.isAnyOf(['Discard'])(action) && Option.isNone(problem) ? Option.some(action.id) : Option.none()
	return {
		...model,
		problem: Option.orElse(problem, () => model.problem),
		refused: Array.filter(model.refused, share => !Option.contains(gone, share.id)),
		waiting: Array.filterMap(model.waiting, found => {
			if (!Option.contains(id, found.id)) return Result.succeed(found)
			if (Option.isSome(problem) || Action.isAnyOf(['Capture'])(action) || changed(found, valueOf(model.notes))) {
				return Result.failVoid
			}
			return Result.succeed(Waiting.make({before: found.before, id: found.id, settled: true}))
		}),
		writes: isWrite ? {count: Number.increment(model.writes.count), feedback} : model.writes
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

// New notes arrived: a row whose write was answered stops waiting once its note changed.
export function landed(model: Model, notes: Model['notes']) {
	const listed = Option.getOrElse(AsyncResult.value(notes), Array.empty<NoteItem>)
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
		waiting: Array.filter(model.waiting, found => !found.settled || !changed(found, listed))
	} satisfies Model
}

// The notes whose rows wait on a write.
export function waitingNotes(model: Model) {
	return Array.map(model.waiting, Struct.get('id'))
}

// Whether any write is still unanswered, which sign-out waits for.
export function writing(model: Model) {
	return Array.some(model.waiting, found => !found.settled)
}

// Source marks are bundled. Never send a saved URL to an icon service.
function sourceMark(link: Option.Option<string>, options: {readonly photo: boolean}) {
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
			return {label: host, symbol: 'link' as const}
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

// A save's day with its weekday, as "Sun 13 Dec", and its year before this one.
export function savedDay(at: DateTime.Utc, now: DateTime.Utc) {
	const day = dayOf(at, now)
	return day === inZone(at, 'day') ? inZone(at, 'weekday') : day
}

export function noteRow(note: NoteItem, now: DateTime.Utc) {
	const link = openTarget(note)
	const photo = Option.isSome(note.file)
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
		// Where the save is from and who posted it, as "TikTok · lena.makes".
		byline: Array.join([mark.label, ...Option.toArray(author)], ' · '),
		cover,
		// The day it was saved, as "13 Dec".
		day: dayOf(note.createdAt, now),
		description: note.summary,
		// Saved within the last day.
		fresh: pipe(note.createdAt, DateTime.distance(now), Duration.isLessThan(Duration.days(1))),
		id: note.id,
		line: ageOf(note.createdAt, now),
		link,
		mark,
		picture,
		saved: savedDay(note.createdAt, now),
		title:
			photo && note.status !== 'ready'
				? `Photo · ${dayOf(note.createdAt, now)} ${inZone(note.createdAt, 'second')}`
				: Option.getOrElse(caption(note.title), () => (Option.isSome(link) ? 'Saved Link' : mark.label))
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
		title: Option.isSome(link) ? 'Shared Link' : share.text
	}
}

// The tags a search names, whose pages lead its results: `#engineering` and `engineering` both find engineering's page, and `c++` finds c++, the tag spelled as typed first, then the busiest.
export function tagMatches(notes: readonly NoteItem[], query: string) {
	const spelled = tagLabel(query)
	// Lone punctuation such as `-` finds no tag, as it finds no note.
	if (String.isEmpty(spelled) || Query.isBlank(Query.parse(query))) {
		return []
	}
	return pipe(
		notes,
		Array.flatMap(Struct.get('tags')),
		Array.filter(String.includes(spelled)),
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
		Array.map(match => ({line: countOf(match.count, 'note', 'notes'), tag: match.tag}))
	)
}

// How a pane's read stands: waiting for its first answer, failed with nothing to show and why, or ready. A refusal is the shell's, so Retry answers only an outage, and an outage after a first answer leaves the last one on screen.
export function paneOf(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return Option.match(blockingFailure(read), {
		onNone: () => (Option.isNone(AsyncResult.value(read)) ? LOADING : READY),
		onSome: cause =>
			PaneRead.Failed({message: problemText(cause), retry: !isDeniedCause(cause) && !needsSignInCause(cause)})
	})
}

// The id a tag's row is selected by, so rows of other kinds in the list never open a page.
export function tagRowId(tag: TagName) {
	return `tag:${tag}`
}

// The symbol the organizer stored for a tag, when the home has read it.
export function storedSymbolOfTag(tags: readonly TagItem[], tag: TagName) {
	return pipe(
		tags,
		Array.findFirst(found => found.name === tag),
		Option.flatMap(Struct.get('symbol'))
	)
}

export function tagOfRowId(id: string) {
	return pipe(
		Option.liftPredicate(id, String.startsWith('tag:')),
		Option.map(String.slice('tag:'.length)),
		Option.filter(Schema.is(TagName))
	)
}
