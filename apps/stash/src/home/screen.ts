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

import {HEADROOM, bars, timeFormat} from '@deslop/components/board'
import {blockingFailure} from '@deslop/runtime/client/live-stream'
import {AuthError} from '@deslop/runtime/shared/auth'
import {countFormat, dayOf} from '@deslop/runtime/shared/format'
import {Account} from '@deslop/runtime/shared/schema'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {Action, Refused, StashRoute} from '#reads'

import {NoteItem, NotesError, Page, RuleChange, TagName} from '#notes/contract.ts'
import {CaptureOffer, Clipboard, coverPath, openTarget, sourceLabelOf} from '#notes/shared.ts'
import {tagSpelling} from '#rules/shared.ts'

// How many bars each range draws: a slot per minute, five minutes, hour or day.
const SLOTS: Record<TimeFrame, {readonly count: number; readonly days: boolean}> = {
	'1h': {count: 12, days: false},
	'7d': {count: 7, days: true},
	'10m': {count: 10, days: false},
	'24h': {count: 24, days: false},
	'30d': {count: 30, days: true}
}

// The system colours tags are drawn in, in the order tags take them, neighbours far apart.
const TAG_COLORS = [0, 3, 7, 2, 1, 10, 4, 6, 9, 5, 11, 8]

type ReadFailure = typeof ReadFailure.Type
const ReadFailure = Schema.Union([
	AuthError,
	NotesError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
const ReadNotes = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(NoteItem.json)})

type Focus = typeof Focus.Type
// The rule a row of the feed opened its tag's page at.
const Focus = Schema.Struct({heading: Schema.String, rule: Schema.String})

// What the screen keeps: the reads, the search typed, the rule whose cited notes are listed, the rule the page opened at, the saves the share extension could not hand over, and what the last action said.
export type Model = typeof Model.Type
export const Model = Schema.Struct({
	account: AsyncResult.Schema({error: AuthError, success: Account}),
	citing: Schema.OptionFromUndefinedOr(Schema.String),
	feed: AsyncResult.Schema({error: ReadFailure, success: Schema.Array(RuleChange.json)}),
	focus: Schema.OptionFromUndefinedOr(Focus),
	hasListBehind: Schema.Boolean,
	notes: ReadNotes,
	page: AsyncResult.Schema({error: ReadFailure, success: Page}),
	pending: Schema.Boolean,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	refused: Schema.Array(Refused),
	route: StashRoute,
	search: Schema.Struct({result: ReadNotes, revision: Schema.Int, text: Schema.String})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: Model.fields.account},
	Back: {},
	Choose: {id: Schema.String},
	Cite: {key: Schema.String},
	ClearSearch: {},
	ClipboardAccepted: {input: Clipboard},
	Dropped: {offer: CaptureOffer},
	Feed: {result: Model.fields.feed},
	Notes: {result: Model.fields.notes},
	Open: {focus: Schema.OptionFromOptional(Focus), id: Schema.String},
	Page: {result: Model.fields.page, tag: Schema.String},
	Pasted: {input: Schema.OptionFromOptional(Clipboard), problem: Schema.OptionFromOptional(Schema.String)},
	Refused: {refused: Schema.Array(Refused)},
	Route: {route: StashRoute},
	Run: {action: Action},
	Search: {result: Model.fields.notes, revision: Schema.Int},
	SearchText: {text: Schema.String},
	Settled: {problem: Schema.OptionFromUndefinedOr(Schema.String)},
	Wake: {}
})

export function initialModel(route: StashRoute): Model {
	return {
		account: AsyncResult.initial(),
		citing: Option.none(),
		feed: AsyncResult.initial(),
		focus: Option.none(),
		hasListBehind: false,
		notes: AsyncResult.initial(),
		page: AsyncResult.initial(),
		pending: false,
		problem: Option.none(),
		refused: [],
		route,
		search: {result: AsyncResult.initial(), revision: 0, text: ''}
	}
}

export function changeSearch(model: Model, text: string): Model {
	if (String.trim(text) === String.trim(model.search.text)) return {...model, search: {...model.search, text}}
	return {...model, search: {result: AsyncResult.initial(), revision: model.search.revision + 1, text}}
}

export function valueOf<A>(read: AsyncResult.AsyncResult<readonly A[], unknown>) {
	return Option.getOrElse(AsyncResult.value(read), Array.empty<A>)
}

// Stash's pixel-art book, its icon, as a PNG both hosts can draw.
export const mark =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAtUExURQAAAAAAAAAAAAAAAH9hOvbXovj16ubDhP/tz7iSW9Csc8C9rZxUc9J+mQAAAKSL/r8AAAAEdFJOUwAtfWBUJdXKAAAAAWJLR0QAiAUdSAAAAAlwSFlzAAABIAAAASAAqP9mJQAAAAd0SU1FB+oLHQwdOHDcAfEAAAJMSURBVHja7Ze7UcNAFEUJXACacQMIOhAFMLAk5MvgBtyCKUHkEHggdIJjCBi34BbcC6uv9dkn7WpXK6/nnpDgnnevZXm4uAAAAAAAAAAAAAAAbWaMMQg60x855+M5PBfk6RljODwX1NLHcHgukKTbdXguINNtOTwX9KSbOzwXKKWbODwXaKQPc3gu6E1/Xi6XJg7vBQrpGUMdvgtmbPUax3Fv+mDH2Qhkjmb6MIcQCF7PQtByyAW6jkwgLeGjoO7QECSOux6BRonTFqis1Ap/ieO39TvrFSiVkF1/aoLuleTpAjVBTwny/OkEwVwqoFYi03UEZImu89dr4nswriAQzNl2u1JbiU7/3P3pCaifIFrwI/8ARhUEKeGNEGyVVqLTBaTgOorY03ZIiVMRhGGYCjRXqqcLfjn1FIkSt0y7RFPA+ZQC8SDprVSmf+33+0KwEO+i4NJOiaYg/ePEAo2VaumFYJG9rpMo4xJNQX6+eJuyiQWKK5VP5+FQCBb57wFj4VVgXIIQiHT2EEVTC/pXqnx7C0G5D7sP6YlUSzQFx/MZi7rS3Qm6V6q+n1PBcZ+uR0i5BK+/PnXOdyqgV0oE+UC76vdLbR+FEqVg0PlOBcRKFcGwffpKZAKD850KZCsVApN9Okskgg/D850KWiulAvN96BKlwOx8p4L6Sjz/f9V8H6IEr6Sbne9UUFmJ29xHVoLbPN+poFzp2+4+7RIbu+c7FWQrbazv0yxh/XyngmSlMfapOoKR0s9CUDrGSj8LAQAAAAAAAAAAIOcf4kv7OJPW1IkAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjlUMTI6Mjk6NTYrMDA6MDC3teQdAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI5VDEyOjI5OjU2KzAwOjAwxuhcoQAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yOVQxMjoyOTo1NiswMDowMJH9fX4AAAAASUVORK5CYII='

// The saves of a range as bars stacked by tag, each tag in its own colour and untagged saves in the neutral, the legend naming the colours from the busiest tag down, and the axis under them. The day ranges split into whole local days, the others into equal spans ending now.
export function chartOf(
	notes: readonly NoteItem[],
	range: TimeFrame,
	now: DateTime.Utc,
	color: (index: number) => string,
	neutral: string
) {
	const shape = SLOTS[range]
	const length = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / shape.count
	const start =
		-shape.count * length +
		(shape.days
			? pipe(
					DateTime.setZone(now, DateTime.zoneMakeLocal()),
					DateTime.startOf('day'),
					DateTime.add({days: 1}),
					DateTime.toEpochMillis
				)
			: Math.ceil(DateTime.toEpochMillis(now) / length) * length)
	function slotOf(note: NoteItem) {
		return Option.liftPredicate(
			Math.floor((DateTime.toEpochMillis(note.createdAt) - start) / length),
			index => index >= 0 && index < shape.count
		)
	}
	const placed = Array.filterMap(notes, note =>
		pipe(
			slotOf(note),
			Option.map(slot => ({slot, tag: Option.getOrElse(Array.head(note.tags), Function.constant(''))})),
			Result.fromOption(Function.constVoid)
		)
	)
	// Each tag's system colour, by its name's place among every tag the notes carry, so a tag keeps its colour in every range.
	const tags = pipe(
		notes,
		Array.flatMap(note => note.tags),
		Array.dedupe,
		Array.sort(Order.String)
	)
	const legend = pipe(
		placed,
		Array.groupBy(entry => entry.tag),
		Record.toEntries,
		Array.sort(
			Order.combine(
				Order.flip(Order.mapInput(Order.Number, (entry: readonly [string, readonly unknown[]]) => entry[1].length)),
				Order.mapInput(Order.String, (entry: readonly [string, readonly unknown[]]) => entry[0])
			)
		),
		Array.map(entry => ({
			color: pipe(
				tags,
				Array.findFirstIndex(tag => tag === entry[0]),
				Option.match({onNone: () => neutral, onSome: index => color(TAG_COLORS[index % TAG_COLORS.length] ?? 0)})
			),
			key: entry[0],
			tag: String.isEmpty(entry[0]) ? 'untagged' : entry[0]
		}))
	)
	const bySlot = Array.groupBy(placed, entry => `${entry.slot}`)
	const counts = Array.makeBy(shape.count, index =>
		pipe(
			bySlot,
			Record.get(`${index}`),
			Option.match({onNone: () => ({}), onSome: entries => Array.groupBy(entries, entry => entry.tag)})
		)
	)
	const totals = Array.map(counts, slot => Number.sumAll(Array.map(Record.values(slot), Array.length)))
	const most = Array.reduce(totals, 1, Number.max)
	const format = timeFormat(range)
	return {
		legend,
		// What a finger on the iPhone's chart reads for each slot.
		readouts: Array.map(
			totals,
			(total, x) => `${format.format(start + length * x)} · ${countFormat.format(total)} saved`
		),
		saved: placed.length,
		// Each save with every tag it carries, for the tags' own counts.
		saves: Array.filterMap(notes, note =>
			pipe(
				slotOf(note),
				Option.map(slot => ({slot, tags: note.tags})),
				Result.fromOption(Function.constVoid)
			)
		),
		slots: shape.count,
		ticks: Array.map([0, Math.floor((shape.count - 1) / 2), shape.count - 1], x => ({
			label: format.format(start + length * x),
			x
		})),
		totals,
		up: Array.flatMap(counts, (slot, x) =>
			bars(
				x,
				Array.map(legend, entry => ({
					color: entry.color,
					value: pipe(Record.get(slot, entry.key), Option.map(Array.length), Option.getOrElse(Function.constant(0)))
				})),
				most * HEADROOM,
				(totals[x] ?? 0) / most
			)
		)
	}
}

type FeedRow = {
	readonly focus: Focus
	readonly key: string
	readonly kind: (typeof RuleChange.json.Type)['kind']
	readonly rule: string
	readonly tag: TagName
	readonly text: string
}

// Each day's new and changed rules in the range, newest day first, each under its tag.
export function feedOf(changes: readonly (typeof RuleChange.json.Type)[], range: TimeFrame, now: DateTime.Utc) {
	const since = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range])
	const zone = DateTime.zoneMakeLocal()
	const title = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short', weekday: 'short'})
	return pipe(
		changes,
		Array.filter(change => change.kind !== 'removed' && DateTime.isGreaterThanOrEqualTo(change.createdAt, since)),
		Array.sort(Order.flip(Order.mapInput(DateTime.Order, (change: typeof RuleChange.json.Type) => change.createdAt))),
		Array.groupBy(change => DateTime.formatIsoDate(DateTime.setZone(change.createdAt, zone))),
		Record.toEntries,
		Array.map(entry => ({
			key: entry[0],
			rows: Array.map(
				entry[1],
				change =>
					({
						focus: {heading: change.heading, rule: change.rule},
						key: `${change.tag}:${change.revision}:${change.position}`,
						kind: change.kind,
						rule: `${change.heading}: ${change.rule}`,
						tag: change.tag,
						text: `${change.tag} · ${change.heading}: ${change.rule}`
					}) satisfies FeedRow
			),
			title: title.format(DateTime.toEpochMillis(Array.headNonEmpty(entry[1]).createdAt))
		}))
	)
}

// A note as a row: its picture, title, and where and when it was saved; it opens the original post.
export function noteRow(note: NoteItem, now: DateTime.Utc) {
	return {
		id: note.id,
		line: `${sourceLabelOf(note)} · ${dayOf(note.createdAt, now)}`,
		link: openTarget(note),
		picture: Option.orElse(note.picture, () => Option.fromUndefinedOr(coverPath(note))),
		status: note.status,
		title: note.title
	}
}

// The tags a search names, whose pages lead its results: `#engineering` and `engineering` both find engineering's page, the tag spelled as typed first, then the busiest.
export function tagMatches(notes: readonly NoteItem[], query: string) {
	const spelled = tagSpelling(query)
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
		Array.map(match => ({line: `${countFormat.format(match.count)} notes`, tag: match.tag}))
	)
}

// The share of notes read whole, which the rail's ring shows while the old notes are read again.
export function readShare(notes: readonly NoteItem[]) {
	if (Array.isReadonlyArrayEmpty(notes)) return 1
	return Array.length(Array.filter(notes, note => note.read)) / notes.length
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

export function tagOfRowId(id: string) {
	return pipe(
		Option.liftPredicate(id, String.startsWith('tag:')),
		Option.map(String.slice('tag:'.length)),
		Option.filter(Schema.is(TagName))
	)
}

// The tags the saves of a range carry, the busiest first, each with its saves over the range or, once a slot is chosen, in that slot.
export function tagRows(
	saves: readonly {readonly slot: number; readonly tags: readonly TagName[]}[],
	slot: Option.Option<number>
) {
	return pipe(
		saves,
		Array.flatMap(save => Array.map(save.tags, tag => ({slot: save.slot, tag}))),
		Array.groupBy(entry => entry.tag),
		Record.values,
		Array.map(found => ({
			count: Option.match(slot, {
				onNone: () => found.length,
				onSome: at => Array.length(Array.filter(found, entry => entry.slot === at))
			}),
			tag: Array.headNonEmpty(found).tag,
			total: found.length
		})),
		Array.sort(
			Order.combine(
				Order.flip(Order.mapInput(Order.Number, (row: {readonly tag: TagName; readonly total: number}) => row.total)),
				Order.mapInput(Order.String, (row: {readonly tag: TagName; readonly total: number}) => row.tag)
			)
		)
	)
}
