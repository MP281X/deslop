import {Array, DateTime, Function, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, bars} from '@deslop/components/board'
import {READY} from '@deslop/components/panes'
import {UserId} from '@deslop/runtime/shared/auth'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {isBoard, isHome, rangeOf, readValue} from '#reads'
import type {AuthRoute} from '#reads'

import type {SignedAccount} from '#identity/contract.ts'
import type {ListedScreen, Model} from '#identity/screen.ts'
import {Mark, personRow, problem} from '#people/screen.ts'
import {SessionId} from '#sessions/contract.ts'
import {activityOf} from '#sessions/screen.ts'
import {SLOTS, SLOT_MINUTES, browserOf, deviceOf} from '#sessions/shared.ts'

const MINUTE = 60_000
// A device's colour, kept the same whichever devices a person has: Apple's full system colours, by index.
const DEVICE_COLORS: Readonly<Record<string, number>> = {Android: 7, Linux: 10, Mac: 3, Windows: 8, iPad: 4, iPhone: 0}
const BROWSER_COLOR = 11
const NONE = {allowed: 0, denied: 0}
// The count from which the header shortens a figure.
const COMPACT_FROM = 10_000_000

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

// Under its name, whether this is the current session and when it last did anything; its IP stays in the detail.
export function sessionLine(session: BoardRow) {
	return pipe(
		[Option.liftPredicate('Current', () => session.current), session.seen],
		Array.getSomes,
		Array.match({onEmpty: Function.constant('—'), onNonEmpty: Array.join(' · ')})
	)
}

export type Board = {
	readonly devices: readonly {readonly allowed: readonly number[]; readonly color: number; readonly name: string}[]
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	readonly moments: readonly Count[]
	// The index of the busiest moment.
	readonly peak: number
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

export function momentAt(board: Board, index: number) {
	return board.moments[index] ?? NONE
}

// The share of a moment's requests that were refused, as a fill of 0...1.
export function shareOf(count: Count) {
	if (totalOf(count) <= 0) return 0
	return count.denied / totalOf(count)
}

// A request count for the header: whole up to the millions, shortened beyond, so it stays on one line at the narrowest width.
export function figureOf(value: number) {
	if (value < COMPACT_FROM) return countFormat.format(value)
	return compactCountFormat.format(value)
}

// One request count over a span of slots: those a finger is on, else the whole range.
export function spanOf(board: Board, at: Option.Option<number>) {
	return Option.match(at, {onNone: () => Array.makeBy(board.slots, Function.identity), onSome: Array.of})
}

export function countOver(counts: readonly Count[], span: readonly number[]) {
	return sum(Array.getSomes(Array.map(span, at => Option.fromUndefinedOr(counts[at]))))
}

// The bars of the one chart: allowed requests up by device, refused requests down in the refusal colour, and each session's own on one scale.
export function requestBars(board: Board, color: (index: number) => string, denied: string) {
	const mostAllowed = Array.reduce(board.moments, 1, (peak, moment) => Number.max(peak, moment.allowed))
	const mostDenied = Array.reduce(board.moments, 1, (peak, moment) => Number.max(peak, moment.denied))
	const rowAllowed = Array.reduce(board.rows, 1, (peak, row) =>
		Array.reduce(row.counts, peak, (best, count) => Number.max(best, count.allowed))
	)
	const rowDenied = Array.reduce(board.rows, 1, (peak, row) =>
		Array.reduce(row.counts, peak, (best, count) => Number.max(best, count.denied))
	)
	return {
		all: {
			down: Array.flatMap(board.moments, (moment, at) =>
				bars(at, [{color: denied, value: moment.denied}], mostDenied * HEADROOM, moment.denied / mostDenied)
			),
			up: Array.flatMap(board.moments, (moment, at) =>
				bars(
					at,
					Array.map(board.devices, device => ({color: color(device.color), value: device.allowed[at] ?? 0})),
					mostAllowed * HEADROOM,
					moment.allowed / mostAllowed
				)
			)
		},
		rows: Record.fromIterableWith(board.rows, row => [
			row.id,
			{
				down: Array.flatMap(row.counts, (count, at) =>
					bars(at, [{color: denied, value: count.denied}], rowDenied * HEADROOM, count.denied / rowDenied)
				),
				up: Array.flatMap(row.counts, (count, at) =>
					bars(at, [{color: color(row.color), value: count.allowed}], rowAllowed * HEADROOM, count.allowed / rowAllowed)
				)
			}
		])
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

// What a slot holds, in words and short, so a chart says what each bar sums.
export function bucketOf(range: TimeFrame) {
	const minutes = SLOT_MINUTES[range]
	const hours = minutes / 60
	if (minutes < 60) {
		return {short: `${minutes}m`, words: minutes === 1 ? 'minute' : `${minutes} minutes`}
	}
	return {short: `${hours}h`, words: hours === 1 ? 'hour' : `${hours} hours`}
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
				color: colorIndex(entry[0]),
				name: entry[0]
			})),
			Array.sort(Order.mapInput(Order.Number, (device: {readonly color: number}) => device.color))
		),
		first,
		moments,
		peak: pipe(
			moments,
			Array.reduce({index: slots - 1, total: 0}, (best, moment, index) =>
				totalOf(moment) > best.total ? {index, total: totalOf(moment)} : best
			),
			best => best.index
		),
		rows,
		slot,
		slots
	} satisfies Board)
}

// What the home draws: the board of a signed-in person's sessions and what they asked for, or why there is none yet.
export function homeOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const range = rangeOf(model.route)
	const sessions = readValue(model.sessions)
	const requests = readValue(model.requests)
	return {
		board: boardOf(model, now, viewer),
		empty: Option.exists(requests, Array.isReadonlyArrayEmpty),
		loading: AsyncResult.isInitial(model.sessions) || AsyncResult.isInitial(model.requests),
		notices: [...problem(model.sessions, 'sessions'), ...problem(model.requests, 'requests')],
		// Whose home it is: their picture, name, and what they are and how many sessions they have.
		profile: Option.map(viewer, found => {
			const person = personRow(found, Option.none())
			const avatar = Option.liftPredicate(person.mark, Mark.isAnyOf(['Avatar']))
			const count = Option.match(sessions, {onNone: Function.constant(0), onSome: listed => listed.length})
			return {
				initial: Option.match(avatar, {onNone: Function.constant(''), onSome: mark => mark.initial}),
				line: `${found.role === 'Admin' ? 'admin' : 'member'} · ${count} ${count === 1 ? 'session' : 'sessions'}`,
				name: person.item.title,
				url: Option.flatMap(avatar, mark => mark.url)
			}
		}),
		range,
		// Whether the requests have arrived: until they have, a count of them is unknown, not none.
		requested: Option.isSome(requests),
		shown: isBoard(model.route)
	}
}

// Until the sessions and their requests are read there is nothing to draw; a failed read says so, with Retry where asking again can help.
export function readOf(screen: ListedScreen) {
	if (Option.isSome(screen.home.board) && screen.home.requested) return READY
	return Option.match(Array.head(screen.home.notices), {
		onNone: () => ({...READY, loading: true}),
		onSome: notice => ({loading: false, problem: Option.some(notice.text), retry: Option.isSome(notice.retry)})
	})
}

// The pane the detail shows: the one chosen, else this browser's session, else the first.
export function shownPane(screen: ListedScreen, board: Option.Option<Board>) {
	const rows = Option.match(board, {onNone: Array.empty<BoardRow>, onSome: found => found.rows})
	return pipe(
		screen.directory.selected,
		Option.flatMap(paneFromId),
		Option.orElse(() =>
			pipe(
				rows,
				Array.findFirst(session => session.current),
				Option.orElse(() => Array.head(rows)),
				Option.map(session => Pane.cases.Session.make({id: session.id}))
			)
		)
	)
}
