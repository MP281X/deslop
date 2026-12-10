import {
	Array,
	Cause,
	DateTime,
	Duration,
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
import {countFormat} from '@deslop/components/format'
import {blockingFailure} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {TIME_FRAME_DURATIONS, TimeFrame} from '@deslop/runtime/shared/time'

import {Action, Refused, StashRoute} from '#reads'

import {NoteItem, NotesError, Page, RuleChange, TagItem, TagName} from '#notes/contract.ts'
import {CaptureOffer, Clipboard, coverPath, openTarget} from '#notes/shared.ts'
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

// What the screen keeps: the reads, the search typed, the saves the share extension could not hand over, and what the last action said.
export type Model = typeof Model.Type
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	feed: AsyncResult.Schema({error: ReadFailure, success: Schema.Array(RuleChange.json)}),
	hasListBehind: Schema.Boolean,
	notes: ReadNotes,
	page: AsyncResult.Schema({error: ReadFailure, success: Page}),
	pending: Schema.Boolean,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	route: StashRoute,
	search: Schema.Struct({result: ReadNotes, revision: Schema.Int, text: Schema.String}),
	tags: ReadTags
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: Model.fields.account},
	Back: {},
	Choose: {id: TimeFrame},
	ClipboardAccepted: {input: Clipboard},
	Dropped: {offer: CaptureOffer},
	Feed: {result: Model.fields.feed},
	Notes: {result: Model.fields.notes},
	Open: {tag: TagName},
	Page: {result: Model.fields.page, tag: Schema.String},
	Pasted: {input: Schema.OptionFromOptional(Clipboard), problem: Schema.OptionFromOptional(Schema.String)},
	Refused: {refused: Schema.Array(Refused)},
	Route: {route: StashRoute},
	Run: {action: Action},
	Search: {result: Model.fields.notes, revision: Schema.Int},
	SearchText: {text: Schema.String},
	Settled: {problem: Schema.OptionFromUndefinedOr(Schema.String)},
	Tags: {result: Model.fields.tags},
	Wake: {}
})

export function initialModel(route: StashRoute): Model {
	return {
		account: AsyncResult.initial(),
		feed: AsyncResult.initial(),
		hasListBehind: false,
		notes: AsyncResult.initial(),
		page: AsyncResult.initial(),
		pending: false,
		problem: Option.none(),
		refused: [],
		route,
		search: {result: AsyncResult.initial(), revision: 0, text: ''},
		tags: AsyncResult.initial()
	}
}

export function changeSearch(model: Model, text: string): Model {
	if (String.trim(text) === String.trim(model.search.text)) return {...model, search: {...model.search, text}}
	return {...model, search: {result: AsyncResult.initial(), revision: model.search.revision + 1, text}}
}

export function valueOf<A>(read: AsyncResult.AsyncResult<readonly A[], unknown>) {
	return Option.getOrElse(AsyncResult.value(read), Array.empty<A>)
}

// A count with its noun: "1 note", "3 notes".
export function countOf(count: number, singular: string, plural: string) {
	return `${countFormat.format(count)} ${count === 1 ? singular : plural}`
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

// A note as a row: its picture, title, and the one-line description the organizer wrote for it; it opens the original post.
export function noteRow(note: NoteItem) {
	return {
		description: note.summary,
		id: note.id,
		link: openTarget(note),
		picture: Option.orElse(note.picture, () => Option.fromUndefinedOr(coverPath(note))),
		title: note.title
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

// Notes whose read failed, each waiting for Retry.
export function failedOf(notes: readonly NoteItem[]) {
	return Array.filter(notes, note => note.status === 'failed')
}

// Notes still being read and tagged.
export function organizingOf(notes: readonly NoteItem[]) {
	return Array.filter(notes, note => note.status === 'organizing')
}

// How a pane's read stands: waiting for its first answer, failed with nothing to show, or ready. A refusal is the shell's, and an outage after a first answer leaves the last one on screen.
export function paneOf(read: AsyncResult.AsyncResult<unknown, unknown>, label: string) {
	if (Option.isSome(blockingFailure(read))) {
		return {loading: false, problem: Option.some(`Couldn’t load ${label}`), retry: true}
	}
	return {loading: Option.isNone(AsyncResult.value(read)), problem: Option.none<string>(), retry: false}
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
