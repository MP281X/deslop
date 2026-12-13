import {Array, DateTime, Function, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

import type {AsyncResult} from 'effect/reactivity'

import type {BarPart} from '@deslop/components/board'
import {HEADROOM, bars} from '@deslop/components/board'
import {countFormat} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {isHome, rangeOf, readValue} from '#reads'
import type {AuthRoute, Reader} from '#reads'

import type {SignedAccount} from '#identity/contract.ts'
import type {ListedScreen, Model} from '#identity/screen.ts'
import {problem} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {activityOf} from '#sessions/screen.ts'
import {SLOTS, SLOT_MINUTES, browserOf, deviceOf} from '#sessions/shared.ts'

const MINUTE = 60_000
// A device's colour, kept the same whichever devices a person has: Apple's full system colours, by index.
const DEVICE_COLORS: Readonly<Record<string, number>> = {Android: 7, Linux: 10, Mac: 3, Windows: 8, iPad: 4, iPhone: 0}
const BROWSER_COLOR = 11
const NONE = {allowed: 0, denied: 0}

// What the refused half of every chart is drawn in.
export const DENIED_COLOR = 9

export type Count = {readonly allowed: number; readonly denied: number}

export type BoardRow = {
	readonly address: string
	readonly browser: ReturnType<typeof browserOf>
	readonly color: number
	readonly counts: readonly Count[]
	readonly current: boolean
	readonly device: string
	readonly id: SessionId
	readonly seen: Option.Option<string>
}

// A session leads with its browser and the device it runs on.
export function sessionName(session: BoardRow) {
	if (session.device === 'Browser') return session.browser
	return `${session.browser} · ${session.device}`
}

// Under its name, that this is the device in hand, such as “This iPhone”, and when it last did anything; its IP stays in the detail. A session with neither has no line.
export function sessionLine(session: BoardRow, sent: Count) {
	return pipe(
		[
			Option.liftPredicate(
				session.device === 'Browser' ? 'This browser' : `This ${session.device}`,
				() => session.current
			),
			session.seen,
			Option.liftPredicate(`${countFormat.format(sent.denied)} denied`, () => sent.denied > 0)
		],
		Array.getSomes,
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
		Option.map(Array.join(' · '))
	)
}

export type Board = {
	readonly devices: readonly {readonly allowed: readonly number[]; readonly color: number}[]
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	readonly moments: readonly Count[]
	readonly rows: readonly BoardRow[]
	// One slot's length in milliseconds, for the time axis.
	readonly slot: number
	readonly slots: number
}

function sum(counts: readonly Count[]) {
	return {
		allowed: Number.sumAll(Array.map(counts, count => count.allowed)),
		denied: Number.sumAll(Array.map(counts, count => count.denied))
	}
}

export function totalOf(count: Count) {
	return count.allowed + count.denied
}

function colorIndex(device: string) {
	return pipe(
		DEVICE_COLORS,
		Record.get(device),
		Option.getOrElse(() => BROWSER_COLOR)
	)
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < board.slots)
}

// One request count over a span of slots: those a finger is on, else the whole range.
export function spanOf(board: Board, at: Option.Option<number>) {
	return Option.match(at, {onNone: () => Array.makeBy(board.slots, Function.identity), onSome: Array.of})
}

export function countOver(counts: readonly Count[], span: readonly number[]) {
	return sum(Array.getSomes(Array.map(span, at => Option.fromUndefinedOr(counts[at]))))
}

// The whole range: the web stacks devices, the phone draws their combined count.
export function requestBars(board: Board, allowed: (at: number, count: Count) => readonly BarPart[], denied: string) {
	const mostAllowed = Array.reduce(board.moments, 1, (peak, moment) => Number.max(peak, moment.allowed))
	const mostDenied = Array.reduce(board.moments, 1, (peak, moment) => Number.max(peak, moment.denied))
	return {
		down: Array.flatMap(board.moments, (moment, at) =>
			bars(at, [{color: denied, value: moment.denied}], mostDenied * HEADROOM)
		),
		up: Array.flatMap(board.moments, (moment, at) => bars(at, allowed(at, moment), mostAllowed * HEADROOM))
	}
}

// Scale across all sessions, but only draw the one that is open.
export function sessionBars(board: Board, row: BoardRow, allowed: string, denied: string) {
	const rowAllowed = Array.reduce(board.rows, 1, (peak, session) =>
		Array.reduce(session.counts, peak, (best, count) => Number.max(best, count.allowed))
	)
	const rowDenied = Array.reduce(board.rows, 1, (peak, session) =>
		Array.reduce(session.counts, peak, (best, count) => Number.max(best, count.denied))
	)
	return {
		down: Array.flatMap(row.counts, (count, at) =>
			bars(at, [{color: denied, value: count.denied}], rowDenied * HEADROOM)
		),
		up: Array.flatMap(row.counts, (count, at) =>
			bars(at, [{color: allowed, value: count.allowed}], rowAllowed * HEADROOM)
		)
	}
}

// What a row of the list opens beside it: a person to answer, or a browser session.
export type Pane = typeof Pane.Type
export const Pane = Schema.TaggedUnion({Person: {id: UserId}, Session: {id: SessionId}})

export function paneId(pane: Pane) {
	return Pane.match(pane, {Person: person => `person:${person.id}`, Session: found => `session:${found.id}`})
}

// The pane a row id names, the inverse of `paneId`.
export function paneFromId(id: string) {
	if (String.startsWith(id, 'person:')) {
		return Option.map(Schema.decodeOption(UserId)(String.slice(id, 'person:'.length)), person =>
			Pane.cases.Person.make({id: person})
		)
	}
	if (String.startsWith(id, 'session:') && id.length > 'session:'.length) {
		return Option.some(Pane.cases.Session.make({id: SessionId.make(String.slice(id, 'session:'.length))}))
	}
	return Option.none<Pane>()
}

// The row the route has open: a person or a session.
export function paneOfRoute(route: AuthRoute) {
	if (!isHome(route)) return Option.none<Pane>()
	return pipe(
		route.search.person,
		Option.map(id => Pane.cases.Person.make({id})),
		Option.orElse(() => Option.map(route.search.session, id => Pane.cases.Session.make({id})))
	)
}

// What an answered read with no browser sessions says, in the list and in the detail.
export const NO_SESSIONS = {
	cause: 'Each browser signed in to Auth is listed here. Tailnet devices need no session.',
	title: 'No Browser Sessions'
} as const

// The id of the row the route has open.
export function openId(route: AuthRoute) {
	return Option.map(paneOfRoute(route), paneId)
}

// The requests of a range as slots, newest last, and what each session and device sent in them; none until a signed-in person's sessions are read.
function boardOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const read = readValue(model.sessions)
	if (Option.isNone(viewer) || Option.isNone(read)) return Option.none<Board>()
	const sessions = Option.getOrElse(read, Array.empty)
	const range = rangeOf(model.route)
	const requests = Option.getOrElse(readValue(model.requests), Array.empty)
	const slots = SLOTS[range]
	const slot = SLOT_MINUTES[range] * MINUTE
	const first = Math.floor(DateTime.toEpochMillis(now) / slot) - (slots - 1)
	const bySession = Array.groupBy(requests, request => request.session)
	const rows = Array.map(sessions, session => {
		const slotted = Array.groupBy(bySession[session.id] ?? [], request =>
			String.String(Math.floor(DateTime.toEpochMillis(request.at) / slot) - first)
		)
		const device = Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
		return {
			address: Option.getOrElse(session.address, Function.constant('Unknown IP')),
			browser: browserOf(session.browser),
			color: colorIndex(device),
			counts: Array.makeBy(slots, index => sum(slotted[String.String(index)] ?? [])),
			current: session.current,
			device,
			id: session.id,
			seen: Option.map(session.lastActivityAt, at => activityOf(at, now))
		} satisfies BoardRow
	})
	const moments = Array.makeBy(slots, index => sum(Array.map(rows, row => row.counts[index] ?? NONE)))
	return Option.some({
		devices: pipe(
			rows,
			Array.groupBy(row => row.device),
			Record.toEntries,
			Array.map(entry => ({
				allowed: Array.makeBy(slots, index =>
					Number.sumAll(Array.map(entry[1], row => row.counts[index]?.allowed ?? 0))
				),
				color: colorIndex(entry[0])
			})),
			Array.sort(Order.mapInput(Order.Number, (device: {readonly color: number}) => device.color))
		),
		first,
		moments,
		rows,
		slot,
		slots
	} satisfies Board)
}

function readState(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	return {missing: Option.isNone(readValue(result)), notices: problem(result, reader)}
}

// One state over some reads: it waits for any without rows, and a failed one says so with Retry where asking again can help.
function readOf(reads: readonly ReturnType<typeof readState>[]) {
	const missing = Array.filter(reads, read => read.missing)
	if (Array.isReadonlyArrayEmpty(missing)) return READY
	return Option.match(Array.head(Array.flatMap(missing, read => read.notices)), {
		onNone: () => ({...READY, loading: true}),
		onSome: found => ({loading: false, problem: Option.some(found.text), retry: found.retry}) satisfies PaneRead
	})
}

// The home's states: the list waits for the sessions, their requests and, for an admin, the people; a session's page only for the first two, a person's only for the last. A saved view reads no sessions, so it draws the saved people.
function readsOf(model: Model, viewer: Option.Option<SignedAccount>) {
	const sessions = isSavedRead(model.account)
		? []
		: [readState(model.sessions, 'sessions'), readState(model.requests, 'requests')]
	const people = Option.exists(viewer, found => found.role === 'Admin') ? [readState(model.people, 'people')] : []
	return {
		list: readOf([...sessions, ...people]),
		pane: {Person: readOf(people), Session: readOf(sessions)} satisfies Record<Pane['_tag'], PaneRead>,
		// What a read that failed to refresh says while its older rows stay drawn: the chart, the sessions or the waiting people may be out of date.
		stale: pipe(
			[...sessions, ...people],
			Array.filter(read => !read.missing),
			Array.flatMap(read => read.notices),
			Array.head,
			Option.map(found => found.text)
		)
	}
}

// What the home draws: the board of a signed-in person's sessions and what they asked for, and the list's and each page's state.
export function homeOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const reads = readsOf(model, viewer)
	return {
		board: boardOf(model, now, viewer),
		paneReads: reads.pane,
		range: rangeOf(model.route),
		read: reads.list,
		stale: isSavedRead(model.account) ? savedNotice(model.account) : reads.stale
	}
}

// The detail's own state: what its item is read from, else, with none to show, the list's; a page that waits or failed draws nothing else.
export function detailRead(screen: ListedScreen): PaneRead {
	return Option.match(screen.shown, {onNone: () => screen.home.read, onSome: pane => screen.home.paneReads[pane._tag]})
}

// A shown item's own state: the answer or the end that failed on it, else ready.
export function itemRead(screen: ListedScreen, pane: Pane): PaneRead {
	return pipe(
		screen.failure,
		Option.filter(found => found.id === paneId(pane)),
		Option.match({onNone: () => READY, onSome: found => ({...READY, problem: Option.some(found.text)})})
	)
}

// The pane the detail shows: the one chosen, else this browser's session, else the first session, else the first person.
export function shownPane(selected: Option.Option<string>, board: Option.Option<Board>, people: readonly AuthRow[]) {
	const rows = Option.match(board, {onNone: Array.empty<BoardRow>, onSome: found => found.rows})
	return pipe(
		selected,
		Option.flatMap(paneFromId),
		Option.orElse(() =>
			pipe(
				rows,
				Array.findFirst(session => session.current),
				Option.orElse(() => Array.head(rows)),
				Option.map(session => Pane.cases.Session.make({id: session.id}))
			)
		),
		Option.orElse(() => Option.map(Array.head(people), person => Pane.cases.Person.make({id: person.item.id})))
	)
}
