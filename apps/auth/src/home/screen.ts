import {Array, DateTime, Duration, Function, Number, Option, Order, Schema, String, Struct, pipe} from 'effect'

import type {AsyncResult} from 'effect/reactivity'

import {HEADROOM, bars} from '@deslop/components/board'
import {ageOf, countFormat} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {isHome, isPeoplePage, rangeOf, readValue} from '#reads'
import type {AuthRoute, Reader} from '#reads'

import type {SignedAccount} from '#identity/contract.ts'
import type {ListedScreen, Model} from '#identity/screen.ts'
import {problem} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {activityOf} from '#sessions/screen.ts'
import {IDLE_DAYS, SLOTS, SLOT_MINUTES, browserOf, deviceOf} from '#sessions/shared.ts'

const NONE = {allowed: 0, denied: 0}

export type Count = {readonly allowed: number; readonly denied: number}

export type BoardRow = {
	// It made requests in the selected range.
	readonly active: boolean
	readonly address: string
	// How long ago it last did anything, as short as the list's line: `8m`, `2h`.
	readonly age: Option.Option<string>
	readonly browser: ReturnType<typeof browserOf>
	readonly counts: readonly Count[]
	readonly current: boolean
	// Whole days, rounded up, until it ends by itself, IDLE_DAYS after its last accepted request.
	readonly daysLeft: number
	readonly device: string
	// When it ends by itself.
	readonly endsAt: DateTime.Utc
	readonly id: SessionId
	readonly seen: Option.Option<string>
}

// When a session last renewed its lease ends, and the whole days left until then.
export function leaseOf(lastSeenAt: DateTime.Utc, now: DateTime.Utc) {
	const endsAt = DateTime.add(lastSeenAt, {days: IDLE_DAYS})
	const left = DateTime.toEpochMillis(endsAt) - DateTime.toEpochMillis(now)
	return {daysLeft: Number.max(0, Math.ceil(left / Duration.toMillis(Duration.days(1)))), endsAt}
}

// Sessions that made requests in the range first, then the newest lease first.
const sessionOrder = pipe(
	Order.Boolean,
	Order.flip,
	Order.mapInput((row: BoardRow) => row.active),
	Order.combine(
		pipe(
			DateTime.Order,
			Order.flip,
			Order.mapInput((row: BoardRow) => row.endsAt)
		)
	)
)

// A session leads with its browser and the device it runs on.
export function sessionName(session: BoardRow) {
	if (session.device === 'Browser') return session.browser
	return `${session.browser} · ${session.device}`
}

// Under its name: where it is from and, unless it is the device in hand, how long ago it last did anything, such as `100.64.0.31 · 8m`. The device in hand is marked live beside its count instead.
export function sessionLine(session: BoardRow) {
	return Array.join([session.address, ...Option.toArray(Option.filter(session.age, () => !session.current))], ' · ')
}

// The refused requests beside a session's name, as a screen reader says them.
export function deniedLabel(sent: Count) {
	return `${countFormat.format(sent.denied)} denied`
}

export type Board = {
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
		allowed: Number.sumAll(Array.map(counts, Struct.get('allowed'))),
		denied: Number.sumAll(Array.map(counts, Struct.get('denied')))
	}
}

export function totalOf(count: Count) {
	return count.allowed + count.denied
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

// The list shows all requests. A detail uses its own counts at the common session scale.
export function sessionBars(board: Board, row: Option.Option<BoardRow>, allowed: string, denied: string) {
	const counts = Option.match(row, {onNone: () => board.moments, onSome: found => found.counts})
	const samples = Option.isNone(row) ? [counts] : Array.map(board.rows, Struct.get('counts'))
	const rowAllowed = Array.reduce(samples, 1, (peak, series) =>
		Array.reduce(series, peak, (best, count) => Number.max(best, count.allowed))
	)
	const rowDenied = Array.reduce(samples, 1, (peak, series) =>
		Array.reduce(series, peak, (best, count) => Number.max(best, count.denied))
	)
	return {
		down: Array.flatMap(counts, (count, at) => bars(at, [{color: denied, value: count.denied}], rowDenied * HEADROOM)),
		up: Array.flatMap(counts, (count, at) => bars(at, [{color: allowed, value: count.allowed}], rowAllowed * HEADROOM))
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

// The requests of a range as slots, newest last, and what each session and device sent in them; none until a signed-in person's sessions and their requests are both read, so no count is drawn as zero while it is still on its way.
function boardOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const listed = readValue(model.sessions)
	const sent = readValue(model.requests)
	if (Option.isNone(viewer) || Option.isNone(listed) || Option.isNone(sent)) return Option.none<Board>()
	const sessions = Option.getOrElse(listed, Array.empty)
	const requests = Option.getOrElse(sent, Array.empty)
	const range = rangeOf(model.route)
	const slots = SLOTS[range]
	const slot = SLOT_MINUTES[range] * 60_000
	const first = Math.floor(DateTime.toEpochMillis(now) / slot) - Number.decrement(slots)
	const bySession = Array.groupBy(requests, Struct.get('session'))
	const rows = pipe(
		sessions,
		Array.map(session => {
			const slotted = Array.groupBy(bySession[session.id] ?? [], request =>
				String.String(Math.floor(DateTime.toEpochMillis(request.at) / slot) - first)
			)
			const device = Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
			const counts = Array.makeBy(slots, index => sum(slotted[String.String(index)] ?? []))
			return {
				active: totalOf(sum(counts)) > 0,
				address: Option.getOrElse(session.address, Function.constant('Unknown IP')),
				age: Option.map(session.lastActivityAt, at => ageOf(at, now)),
				browser: browserOf(session.browser),
				counts,
				current: session.current,
				device,
				id: session.id,
				seen: Option.map(session.lastActivityAt, at => activityOf(at, now)),
				...leaseOf(session.lastSeenAt, now)
			} satisfies BoardRow
		}),
		Array.sort(sessionOrder)
	)
	return Option.some({
		first,
		moments: Array.makeBy(slots, index => sum(Array.map(rows, row => row.counts[index] ?? NONE))),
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
	const missing = Array.filter(reads, Struct.get('missing'))
	if (Array.isReadonlyArrayEmpty(missing)) return READY
	return Option.match(Array.head(Array.flatMap(missing, Struct.get('notices'))), {
		onNone: () => LOADING,
		onSome: found => PaneRead.Failed({message: found.text, retry: found.retry})
	})
}

// The list's state over its sections: ready once any section has all its rows, each drawn as it arrives; until then it waits, or says why the first one failed.
function listOf(sections: readonly (readonly ReturnType<typeof readState>[])[]) {
	const read = Array.filter(sections, Array.isReadonlyArrayNonEmpty)
	if (Array.some(read, reads => Array.every(reads, found => !found.missing))) return READY
	return readOf(Array.flatten(read))
}

// The home's states: the sessions with their requests and, for an admin, the people each draw on their own; a session's page waits only for the first, a person's only for the last. A saved view reads no sessions, so it draws the saved people.
function readsOf(model: Model, viewer: Option.Option<SignedAccount>) {
	const sessions =
		isSavedRead(model.account) && !model.account.waiting
			? []
			: [readState(model.sessions, 'sessions'), readState(model.requests, 'requests')]
	const people = Option.exists(viewer, found => found.role === 'Admin') ? [readState(model.people, 'people')] : []
	const list = listOf([sessions, people])
	return {
		list,
		pane: {Person: readOf(people), Session: readOf(sessions)} satisfies Record<Pane['_tag'], PaneRead>,
		// What a read says while the list is drawn: one that failed to refresh keeps its older rows, one that failed outright leaves its section out.
		stale: pipe(
			[...sessions, ...people],
			Array.filter(found => !found.missing || PaneRead.is('Ready')(list)),
			Array.flatMap(Struct.get('notices')),
			Array.head,
			Option.map(Struct.get('text'))
		)
	}
}

// What the home draws: the board of a signed-in person's sessions and what they asked for, and the list's and each page's state.
export function homeOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const reads = readsOf(model, viewer)
	return {
		board: boardOf(model, now, viewer),
		paneReads: reads.pane,
		// The web's People page is open, in place of the sessions.
		people: isPeoplePage(model.route),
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
		Option.match({onNone: () => READY, onSome: found => PaneRead.Failed({message: found.text, retry: false})})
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
				Array.findFirst(Struct.get('current')),
				Option.orElse(() => Array.head(rows)),
				Option.map(session => Pane.cases.Session.make({id: session.id}))
			)
		),
		Option.orElse(() => Option.map(Array.head(people), person => Pane.cases.Person.make({id: person.item.id})))
	)
}
