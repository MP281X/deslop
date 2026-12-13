import {
	Array,
	Cause,
	DateTime,
	Duration,
	Equal,
	Function,
	Number,
	Option,
	Order,
	Record,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {UiSchema} from 'effect/ui'

import {HEADROOM, bars, momentOf} from '@deslop/components/board'
import {ageOf, countFormat, countOf, dayOf, inZone} from '@deslop/components/format'
import {blockingFailure} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {TIME_FRAME_DURATIONS, TimeFrame} from '@deslop/runtime/shared/time'

import {Action, Refused, StashRoute, problemText} from '#reads'

import {NoteId, NoteItem, NotesError, Page, RuleChange, TagItem, TagName} from '#notes/contract.ts'
import {CaptureOffer, Clipboard, captureTarget, coverPath, openTarget} from '#notes/shared.ts'
import {tagLabel} from '#rules/shared.ts'

// How many bars each range draws: a slot per minute, five minutes, hour or day.
const SLOTS: Record<TimeFrame, {readonly count: number; readonly days: boolean}> = {
	'1h': {count: 12, days: false},
	'7d': {count: 7, days: true},
	'10m': {count: 10, days: false},
	'24h': {count: 24, days: false},
	'30d': {count: 30, days: true}
}

type ReadFailure = typeof ReadFailure.Type
const ReadFailure = Schema.Union([
	AuthError,
	NotesError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
const ReadNotes = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(NoteItem.json)})
const ReadTags = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(TagItem)})

// How many saves the home lists under Recent, newest first.
const RECENT = 5

// A write on a note, and the note as it stood when asked: the note's row waits, dimmed, until the note changes or the write fails, so it never wakes for a moment before it goes.
type Waiting = typeof Waiting.Type
const Waiting = Schema.Struct({before: Schema.Option(NoteItem.json), id: NoteId, settled: Schema.Boolean})

// What the screen keeps: the reads, the search typed, the pictures kept on the device, the saves the share extension could not hand over, the writes in flight, how many writes ended and how the last one did, and what the last failed action said.
export type Model = typeof Model.Type
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	deleting: Schema.Option(NoteId),
	feed: AsyncResult.Schema({error: ReadFailure, success: Schema.Array(RuleChange.json)}),
	hasListBehind: Schema.Boolean,
	notes: ReadNotes,
	page: AsyncResult.Schema({error: ReadFailure, success: Page}),
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	route: StashRoute,
	savedSignOut: Schema.Boolean,
	search: Schema.Struct({result: ReadNotes, revision: Schema.Int, text: Schema.String}),
	tags: ReadTags,
	// The rows' pictures this device keeps, by their picture's key, as local files: the iPhone draws them offline and never sends its session to fetch them while drawing.
	thumbnails: Schema.Record(Schema.String, Schema.String),
	waiting: Schema.Array(Waiting),
	writes: Schema.Struct({count: Schema.Int, feedback: Schema.Literals(['error', 'success'])})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: Model.fields.account},
	AskDelete: {id: NoteId},
	Back: {},
	Choose: {id: TimeFrame},
	ConfirmDelete: {id: NoteId},
	DismissDelete: {},
	DismissedProblem: {},
	Dropped: {offer: CaptureOffer},
	Feed: {result: Model.fields.feed},
	Notes: {result: Model.fields.notes},
	Open: {tag: TagName},
	Page: {result: Model.fields.page, tag: Schema.String},
	Pasted: {input: Schema.OptionFromOptional(Clipboard), problem: Schema.OptionFromOptional(Schema.String)},
	Refused: {refused: Schema.Option(Schema.Array(Refused))},
	Route: {route: StashRoute},
	Run: {action: Action},
	SavedSignOut: {value: Schema.Boolean},
	Search: {result: Model.fields.notes, revision: Schema.Int},
	SearchText: {text: Schema.String},
	Settled: {action: Action, problem: Schema.OptionFromUndefinedOr(Schema.String)},
	Tags: {result: Model.fields.tags},
	Thumbnail: {file: Schema.String, key: Schema.String},
	Wake: {}
})

export function initialModel(route: StashRoute): Model {
	return {
		account: AsyncResult.initial(),
		deleting: Option.none(),
		feed: AsyncResult.initial(),
		hasListBehind: false,
		notes: AsyncResult.initial(),
		page: AsyncResult.initial(),
		problem: Option.none(),
		refused: [],
		route,
		savedSignOut: false,
		search: {result: AsyncResult.initial(), revision: 0, text: ''},
		tags: AsyncResult.initial(),
		thumbnails: {},
		waiting: [],
		writes: {count: 0, feedback: 'success'}
	}
}

export function changeSearch(model: Model, text: string): Model {
	if (String.trim(text) === String.trim(model.search.text)) return {...model, search: {...model.search, text}}
	return {...model, search: {result: AsyncResult.initial(), revision: model.search.revision + 1, text}}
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
	return Option.match(writtenNote(action), {
		onNone: () => Option.some(model),
		onSome: id =>
			Array.some(model.waiting, found => found.id === id)
				? Option.none<Model>()
				: Option.some({
						...model,
						waiting: [
							...model.waiting,
							{before: Array.findFirst(valueOf(model.notes), note => note.id === id), id, settled: false}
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
			return Result.succeed({...found, settled: true})
		}),
		writes: isWrite ? {count: model.writes.count + 1, feedback} : model.writes
	} satisfies Model
}

// New notes arrived: a row whose write was answered stops waiting once its note changed.
export function landed(model: Model, notes: Model['notes']) {
	const listed = Option.getOrElse(AsyncResult.value(notes), Array.empty<NoteItem>)
	return {
		...model,
		deleting: Option.filter(model.deleting, id =>
			Array.some(listed, note => note.id === id && note.status === 'failed')
		),
		notes,
		waiting: Array.filter(model.waiting, found => !found.settled || !changed(found, listed))
	} satisfies Model
}

// The notes whose rows wait on a write.
export function waitingNotes(model: Model) {
	return Array.map(model.waiting, found => found.id)
}

// Whether any write is still unanswered, which sign-out waits for.
export function writing(model: Model) {
	return Array.some(model.waiting, found => !found.settled)
}

// The saves of a range as bars, and the axis under them. The day ranges split into whole local days, so a day across a clock change keeps its own saves; the others into equal spans ending now.
export function chartOf(notes: readonly NoteItem[], range: TimeFrame, now: DateTime.Utc, color: string) {
	const shape = SLOTS[range]
	const length = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / shape.count
	// Where each slot starts, then where the last one ends.
	const edges = Array.makeBy(shape.count + 1, index =>
		shape.days
			? pipe(
					DateTime.setZone(now, DateTime.zoneMakeLocal()),
					DateTime.startOf('day'),
					DateTime.add({days: index + 1 - shape.count}),
					DateTime.toEpochMillis
				)
			: (Math.ceil(DateTime.toEpochMillis(now) / length) + index - shape.count) * length
	)
	const placed = Array.filterMap(notes, note =>
		pipe(
			Array.findLastIndex(edges, edge => edge <= DateTime.toEpochMillis(note.createdAt)),
			Option.filter(slot => slot < shape.count),
			Result.fromOption(Function.constVoid)
		)
	)
	const totals = Array.makeBy(shape.count, x => Array.length(Array.filter(placed, slot => slot === x)))
	const most = Array.reduce(totals, 1, Number.max)
	function moment(x: number) {
		return momentOf(range, length, edges[x] ?? 0)
	}
	return {
		// What a finger on the chart reads for each slot.
		readouts: Array.map(totals, (total, x) => `${moment(x)} · ${countFormat.format(total)} saved`),
		saved: placed.length,
		slots: shape.count,
		ticks: Array.map([0, Math.floor((shape.count - 1) / 2), shape.count - 1], x => ({label: moment(x), x})),
		totals,
		up: Array.flatMap(totals, (total, x) => bars(x, [{color, value: total}], most * HEADROOM))
	}
}

// The URL includes the picture revision. The device requests just its path and keeps the file by revision.
function pictureOf(note: NoteItem) {
	return Option.orElse(note.picture, () => Option.fromUndefinedOr(coverPath(note)))
}

// A note as a row: its picture, title, the one-line description the organizer wrote for it, and where it is from and how long ago it was saved, as `youtube.com · 2d`; it opens the original post. Without a picture it is marked by what it is: a photo, a note without a link, or its site's initial, never an icon fetched from elsewhere.
export function noteRow(note: NoteItem, now: DateTime.Utc) {
	const link = openTarget(note)
	// The site a link is on, as people say it: `youtube.com`, never `www.youtube.com`.
	const host = Option.flatMap(link, found =>
		Option.map(Option.liftThrowable((value: string) => new URL(value))(found), url =>
			String.replace(url.hostname, /^www\./u, '')
		)
	)
	const picture = pictureOf(note)
	const title = String.isEmpty(note.title) ? Option.getOrElse(link, Function.constant(note.title)) : note.title
	const linked = Option.isSome(link) ? ('link' as const) : ('doc.text' as const)
	return {
		description: note.summary,
		fallback: Option.isSome(note.file)
			? {initial: Option.none<string>(), symbol: 'photo' as const}
			: {initial: pipe(host, Option.flatMap(String.charAt(0)), Option.map(String.toUpperCase)), symbol: linked},
		host,
		id: note.id,
		line: Array.join([...Option.toArray(host), ageOf(note.createdAt, now)], ' · '),
		link,
		picture,
		// Until the organizer names a photo, distinguish it by its local save time.
		title:
			Option.isSome(note.file) && note.status !== 'ready'
				? `Photo · ${dayOf(note.createdAt, now)} ${inZone(note.createdAt, 'second')}`
				: title
	}
}

// The newest saves read and tagged, which the home lists so the last save is a tap away.
export function recentOf(notes: readonly NoteItem[]) {
	return pipe(
		notes,
		Array.filter(note => note.status === 'ready'),
		Array.take(RECENT)
	)
}

// A share Stash has not taken, named by the link it holds without its scheme, else by what was shared, over why Stash refused it for good, that it is being sent again, or that its first upload is still under way.
export function shareRow(share: Refused) {
	const sending = Option.isSome(share.sending)
	return {
		id: share.id,
		line: sending ? 'Sending' : Option.getOrElse(share.refusal, Function.constant('Not sent · retrying')),
		sending,
		title: pipe(
			Option.fromUndefinedOr(captureTarget(share.text)),
			Option.map(String.replace(/^https?:\/\/(?:www\.)?/iu, '')),
			Option.getOrElse(() => share.text)
		)
	}
}

// The tags a search names, whose pages lead its results: `#engineering` and `engineering` both find engineering's page, and `c++` finds c++, the tag spelled as typed first, then the busiest.
export function tagMatches(notes: readonly NoteItem[], query: string) {
	const spelled = tagLabel(query)
	if (String.isEmpty(spelled)) return []
	return pipe(
		notes,
		Array.flatMap(note => note.tags),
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

// Notes whose read failed.
export function failedOf(notes: readonly NoteItem[]) {
	return Array.filter(notes, note => note.status === 'failed')
}

// Notes still being read and tagged.
export function organizingOf(notes: readonly NoteItem[]) {
	return Array.filter(notes, note => note.status === 'organizing')
}

// How a pane's read stands: waiting for its first answer, failed with nothing to show and why, or ready. A refusal is the shell's, and an outage after a first answer leaves the last one on screen.
export function paneOf(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return Option.match(blockingFailure(read), {
		onNone: () => ({loading: Option.isNone(AsyncResult.value(read)), problem: Option.none<string>(), retry: false}),
		onSome: cause => ({loading: false, problem: Option.some(problemText(cause)), retry: true})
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
		Option.flatMap(found => found.symbol)
	)
}

export function tagOfRowId(id: string) {
	return pipe(
		Option.liftPredicate(id, String.startsWith('tag:')),
		Option.map(String.slice('tag:'.length)),
		Option.filter(Schema.is(TagName))
	)
}

// The pictures of the rows on screen, which a device that keeps them fetches first: what needs a look, the saves being read, the newest, the search's results and the shown tag's notes; and the key they are asked for again by when they change.
export function shownPictures(model: Model, tag: Option.Option<TagName>) {
	const notes = valueOf(model.notes)
	return pipe(
		[
			...failedOf(notes),
			...organizingOf(notes),
			...recentOf(notes),
			...(String.isNonEmpty(String.trim(model.search.text)) ? valueOf(model.search.result) : []),
			...Option.match(tag, {
				onNone: Array.empty<NoteItem>,
				onSome: shown => Array.filter(notes, note => Array.contains(note.tags, shown))
			})
		],
		Array.filterMap(note => Result.fromOption(pictureOf(note), Function.constVoid)),
		Array.dedupe,
		shown => ({key: Array.join(shown, '\n'), shown})
	)
}
