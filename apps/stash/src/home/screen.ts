import {
	Array,
	Cause,
	DateTime,
	Equal,
	Function,
	HashSet,
	Iterable,
	Number,
	Option,
	Order,
	Record,
	Result,
	Schema,
	String,
	Struct,
	Tuple,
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
import {blockingFailure, isDropped} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {Action, LoadPicture, Refused, StashRoute, problemText, queryOf, sourceTag, tagOf} from '#reads'

import {artwork} from './artwork.gen.ts'

import {NoteId, NoteItem, NotesError, Page, RuleChange, TagItem, TagName} from '#notes/contract.ts'
import {
	CaptureOffer,
	DroppedItem,
	captureTarget,
	coverPath,
	isYouTube,
	openTarget,
	Query,
	sourceOf
} from '#notes/shared.ts'
import {tagLabel} from '#rules/shared.ts'

const SITES: Readonly<Record<string, string>> = {
	'developer.chrome.com': 'Chrome',
	'nodejs.org': 'Node.js',
	'typescriptlang.org': 'TypeScript'
}

// The iPhone's estimate of a tag pill's parts, in points at the default text size: its padding and gap, its stacked previews, and each letter of its name.
const PILL = {gap: 8, letter: 7, padding: 20, previews: 30}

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
	// A delete takes its note out of the list as it is asked, and puts it back where it stood only if the write fails.
	removal: Schema.Boolean,
	settled: Schema.Boolean
}) {}

// What the home lists: every save, newest first, or every tag over its newest pictures; the toolbar switches between them.
export type HomeView = typeof HomeView.Type
export const HomeView = Schema.Literals(['saves', 'tags'])

// What the screen keeps: the reads, the search typed, the pictures kept on the device, the saves the share extension could not hand over, the writes in flight, how many writes ended and how the last one did, and what the last failed action said.
export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an effect/ui Model, whose evolve updates drop a class prototype
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	article: AsyncResult.Schema({error: ReadFailure, success: Schema.String}),
	capturing: Schema.Option(NoteId),
	deleting: Schema.Option(NoteId),
	duplicate: Schema.Option(NoteId),
	// The same note may be cited by several different rules. Only expanded citations read its body.
	excerpts: Schema.Record(NoteId, Schema.String),
	expanded: Schema.Record(Schema.String, NoteId),
	feed: AsyncResult.Schema({error: ReadFailure, success: Schema.Array(RuleChange.json)}),
	// Whether the web's list is on screen, so `/` opens a search only where it can show.
	listShown: Schema.Boolean,
	notes: ReadNotes,
	page: AsyncResult.Schema({error: ReadFailure, success: Page}),
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	returned: Schema.Option(NoteId),
	route: StashRoute,
	savedSignOut: Schema.Boolean,
	search: Schema.Struct({result: ReadNotes, revision: Schema.Int, text: Schema.String}),
	tags: ReadTags,
	// The rows' pictures this device keeps, by their picture's key, as local files: the iPhone draws them offline and never sends its session to fetch them while drawing.
	thumbnails: Schema.Record(Schema.String, Thumbnail),
	waiting: Schema.Array(Waiting),
	writes: Schema.Struct({count: Schema.Int, feedback: Schema.Literals(['error', 'success'])})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: Model.fields.account},
	Article: {id: NoteId, result: Model.fields.article},
	AskDelete: {id: NoteId},
	Back: {},
	// Escape in the web's search field, or leaving it empty.
	CloseSearch: {},
	ConfirmDelete: {id: NoteId},
	DismissDelete: {},
	DismissedProblem: {},
	DropRead: {input: Schema.OptionFromOptional(DroppedItem), problem: Schema.OptionFromOptional(Schema.String)},
	Dropped: {offer: CaptureOffer},
	Excerpt: {id: NoteId, text: Schema.String},
	Feed: {result: Model.fields.feed},
	ListShown: {shown: Schema.Boolean},
	LoadPicture: {key: Schema.String},
	Notes: {result: Model.fields.notes},
	Open: {tag: TagName},
	OpenArticle: {id: NoteId},
	// `/` on the web, which shows the search field and moves focus to it.
	OpenSearch: {},
	OpenSource: {id: NoteId, tag: TagName},
	Page: {result: Model.fields.page, tag: Schema.String},
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
	RetryPictures: {},
	Route: {route: StashRoute},
	Run: {action: Action},
	SavedSignOut: {value: Schema.Boolean},
	Search: {result: Model.fields.notes, revision: Schema.Int},
	SearchText: {text: Schema.String},
	Settled: {action: Action, problem: Schema.OptionFromUndefinedOr(Schema.String), saved: Schema.Option(NoteId)},
	ShowAs: {view: HomeView},
	Tags: {result: Model.fields.tags},
	Thumbnail: {file: Schema.Option(Schema.String), key: Schema.String},
	ToggleSource: {id: NoteId, key: Schema.String},
	Wake: {}
})

// The web's search field, which `/` shows and focuses.
export const SearchField = focusTarget('StashSearch')

export function viewOf(route: StashRoute): HomeView {
	if (StashRoute.isAnyOf(['Home'])(route)) return Option.isSome(route.search.view) ? 'tags' : 'saves'
	return Option.isSome(tagOf(route)) || Option.isSome(sourceTag(route)) ? 'tags' : 'saves'
}

export function initialModel(route: StashRoute): Model {
	return {
		account: AsyncResult.initial(),
		article: AsyncResult.initial(),
		capturing: Option.none(),
		deleting: Option.none(),
		duplicate: Option.none(),
		excerpts: {},
		expanded: {},
		feed: AsyncResult.initial(),
		listShown: false,
		notes: AsyncResult.initial(),
		page: AsyncResult.initial(),
		problem: Option.none(),
		refused: [],
		returned: Option.none(),
		route,
		savedSignOut: false,
		// A reload or a link keeps the search its address carries.
		search: {result: AsyncResult.initial(), revision: 0, text: Option.getOrElse(queryOf(route), Function.constant(''))},
		tags: AsyncResult.initial(),
		thumbnails: {},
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

// The notes as listed or found, without those a delete is still taking away.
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

// A write sent: its note's row waits from now, and a deleted note leaves the list at once. A second write on a note already waiting is not sent.
export function begin(model: Model, action: Action) {
	const capturing = Action.isAnyOf(['Capture'])(action) ? Option.some(action.id) : model.capturing
	return Option.match(writtenNote(action), {
		onNone: () => Option.some(model),
		onSome: id => {
			if (Array.some(model.waiting, found => found.id === id)) return Option.none<Model>()
			const waiting = [
				...model.waiting,
				Waiting.make({
					before: Array.findFirst(valueOf(model.notes), note => note.id === id),
					id,
					removal: Action.isAnyOf(['Remove'])(action),
					settled: false
				})
			]
			return Option.some({
				...model,
				capturing,
				deleting: Option.filter(model.deleting, asked => asked !== id),
				notes: withoutRemoved(model.notes, waiting),
				waiting
			} satisfies Model)
		}
	})
}

// A write answered: a failure says why and wakes its row at once; a success keeps the row waiting until the note it changed arrives, then plays its haptic. A capture has no row to wait in. A retry can already have failed identically when the next update arrives.
export function settle(model: Model, action: Action, problem: Option.Option<string>) {
	const id = writtenNote(action)
	const isWrite = !Action.isAnyOf(['OpenLink'])(action)
	const feedback = Option.isSome(problem) ? 'error' : 'success'
	// A deleted share leaves its row only once its file is gone, so a failed delete keeps it listed.
	const gone = Action.isAnyOf(['Discard'])(action) && Option.isNone(problem) ? Option.some(action.id) : Option.none()
	const failed = Array.findFirst(
		model.waiting,
		found => found.removal && Option.isSome(problem) && Option.contains(id, found.id)
	)
	return {
		...model,
		// A failed delete puts its note back in the place the list orders it by, newest first.
		notes: pipe(
			failed,
			Option.flatMap(Struct.get('before')),
			Option.match({
				onNone: () => model.notes,
				onSome: note =>
					AsyncResult.map(model.notes, listed =>
						Array.some(listed, found => found.id === note.id)
							? listed
							: Array.sort(
									[...listed, note],
									Order.flip(Order.mapInput(DateTime.Order, (found: NoteItem) => found.createdAt))
								)
					)
			})
		),
		problem: Option.orElse(problem, () => model.problem),
		refused: Array.filter(model.refused, share => !Option.contains(gone, share.id)),
		waiting: Array.filterMap(model.waiting, found => {
			if (!Option.contains(id, found.id)) return Result.succeed(found)
			// A delete already took its note out of the shown list, so only a landed list that omits it ends the wait; until then a late list cannot bring it back.
			if (
				Option.isSome(problem) ||
				Action.isAnyOf(['Capture', 'Retry'])(action) ||
				(!found.removal && changed(found, valueOf(model.notes)))
			) {
				return Result.failVoid
			}
			return Result.succeed(Waiting.make({before: found.before, id: found.id, removal: found.removal, settled: true}))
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

// New notes arrived: a row whose write was answered stops waiting once its note changed, and a note being deleted stays out of the list.
export function landed(model: Model, notes: Model['notes']) {
	const listed = Option.getOrElse(AsyncResult.value(notes), Array.empty<NoteItem>)
	const waiting = Array.filter(model.waiting, found => !found.settled || !changed(found, listed))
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
		notes: withoutRemoved(notes, waiting),
		thumbnails:
			AsyncResult.isSuccess(notes) && !AsyncResult.isSuccess(model.notes) ? retryPictures(model) : model.thumbnails,
		waiting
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

// Resolve the device zone once per clock tick, including after a change of zone.
const zones = new WeakMap<DateTime.Utc, DateTime.TimeZone.Named>()

function localDay(at: DateTime.Utc, now: DateTime.Utc) {
	const zone = zones.get(now) ?? DateTime.zoneMakeLocal()
	zones.set(now, zone)
	return dayOf(DateTime.setZone(at, zone), now)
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
		id: note.id,
		line: ageOf(note.createdAt, now),
		link,
		mark,
		picture,
		title:
			photo && note.status !== 'ready'
				? `Photo · ${day} ${inZone(note.createdAt, 'second')}`
				: Option.getOrElse(caption(note.title), () => (Option.isSome(link) ? 'Saved Link' : mark.label))
	}
}

// On a failed document picture, try the independently kept original cover before the source mark.
export function availablePicture(thumbnails: Model['thumbnails'], note: ReturnType<typeof noteRow>) {
	return Array.findFirst(Array.getSomes([note.picture, note.cover]), key => thumbnails[key] !== 'failed')
}

// A tag's newest saves with a picture to show, newest first, at most `count`: its stacked previews in the tag list and in a save's tag pills.
export function tagPreviews(
	notes: readonly NoteItem[],
	thumbnails: Model['thumbnails'],
	options: {readonly count: number; readonly now: DateTime.Utc; readonly tag: TagName}
) {
	return pipe(
		notes,
		Iterable.filter(
			note =>
				(Option.isSome(note.picture) || Option.isSome(note.coverRevision)) && Array.contains(note.tags, options.tag)
		),
		Iterable.map(note => noteRow(note, options.now)),
		Iterable.filter(row => Option.isSome(availablePicture(thumbnails, row))),
		Iterable.take(options.count),
		Array.fromIterable
	)
}

// A save's tag pills set in lines no wider than `budget`, in order: a pill joins the line while it fits, else starts the next, where a long name wraps on its own. SwiftUI has no flowing row, so this stands in for one.
export function pillLines<A extends {readonly previews: readonly unknown[]; readonly tag: string}>(
	pills: readonly A[],
	budget: number
) {
	const [, placed] = Array.mapAccum(pills, {line: -1, width: Infinity}, (at, pill) => {
		const width =
			PILL.padding +
			String.length(pill.tag) * PILL.letter +
			(Array.isReadonlyArrayNonEmpty(pill.previews) ? PILL.previews : 0)
		const next =
			at.width + PILL.gap + width <= budget
				? {line: at.line, width: at.width + PILL.gap + width}
				: {line: Number.increment(at.line), width}
		return Tuple.make(next, {line: next.line, pill})
	})
	return Array.isReadonlyArrayNonEmpty(placed)
		? pipe(
				placed,
				Array.groupWith((first, second) => first.line === second.line),
				Array.map(Array.map(Struct.get('pill')))
			)
		: []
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
		Array.map(Struct.get('tag'))
	)
}

// How a pane's read stands: waiting for its first answer, failed with nothing to show and why, or ready. Live subscriptions reopen automatically. A failure after a first answer leaves the last value on screen.
export function paneOf(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return Option.match(blockingFailure(read), {
		onNone: () => (Option.isNone(AsyncResult.value(read)) ? LOADING : READY),
		onSome: cause =>
			PaneRead.Failed({message: isDropped(Cause.squash(cause)) ? 'Reconnecting…' : problemText(cause), retry: false})
	})
}

// The id a tag's row is selected by, so rows of other kinds in the list never open a page.
export function tagRowId(tag: TagName) {
	return `tag:${tag}`
}

export function tagOfRowId(id: string) {
	return pipe(
		Option.liftPredicate(id, String.startsWith('tag:')),
		Option.map(String.slice('tag:'.length)),
		Option.filter(Schema.is(TagName))
	)
}
