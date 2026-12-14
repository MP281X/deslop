import {Array, Filter, Function, Option, Record, Schema, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countOf, rangeLabel} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {isHome, rangeOf, readValue} from '#reads'
import type {AuthRoute, Reader} from '#reads'

import type {SignedAccount} from '#identity/contract.ts'
import type {ListedScreen, Model} from '#identity/screen.ts'
import {problem} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {EndIdleParams} from '#sessions/contract.ts'
import {IdleQuestion, activityOf} from '#sessions/screen.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'

export type SessionRow = {
	readonly address: string
	readonly browser: ReturnType<typeof browserOf>
	readonly current: boolean
	readonly denied: number
	readonly device: string
	readonly id: SessionId
	readonly requests: number
	readonly seen: Option.Option<string>
}

export function sessionName(session: SessionRow) {
	return session.device === 'Browser' ? session.browser : `${session.browser} · ${session.device}`
}

export function idleQuestion(rows: readonly SessionRow[], range: TimeFrame) {
	const [idle, kept] = Array.partition(
		rows,
		Filter.fromPredicate((row: SessionRow) => !row.current && row.requests === 0)
	)
	if (!Array.isReadonlyArrayNonEmpty(idle)) return Option.none<IdleQuestion>()
	const groups = pipe(
		idle,
		Array.groupBy(Struct.get('device')),
		Record.toEntries,
		Array.map(entry => countOf(entry[1].length, `${entry[0]} session`, `${entry[0]} sessions`)),
		Array.join(' and ')
	)
	const number = countOf(idle.length, 'session', 'sessions')
	const remaining = Option.match(Array.head(kept), {
		onNone: Function.constant(''),
		onSome: row => {
			if (kept.length > 1) return ` The other ${countOf(kept.length, 'session', 'sessions')} stay signed in.`
			if (row.current) return ' This browser stays signed in.'
			return Option.match(row.seen, {
				onNone: Function.constant(' The other session stays signed in.'),
				onSome: seen => ` The session active ${String.toLowerCase(seen)} stays signed in.`
			})
		}
	})
	return Option.some(
		IdleQuestion.make({
			action: `End ${number}`,
			description: `${groups} with no requests in ${rangeLabel(range)}.${remaining}`,
			input: EndIdleParams.make({ids: Array.map(idle, Struct.get('id')), range}),
			label: `End ${idle.length} idle…`,
			title: `End ${countOf(idle.length, 'idle session', 'idle sessions')}?`
		})
	)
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
	const sessions = isSavedRead(model.account) && !model.account.waiting ? [] : [readState(model.sessions, 'sessions')]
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

// What the home draws: the signed-in person's sessions, and the list's and each page's state.
export function homeOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const reads = readsOf(model, viewer)
	const sessions = pipe(
		readValue(model.sessions),
		Option.map(listed =>
			Array.map(
				listed,
				session =>
					({
						address: Option.getOrElse(session.address, Function.constant('Unknown IP')),
						browser: browserOf(session.browser),
						current: session.current,
						denied: session.denied,
						device: Option.getOrElse(deviceOf(session.browser), Function.constant('Browser')),
						id: session.id,
						requests: session.requests,
						seen: Option.map(session.lastActivityAt, at => activityOf(at, now))
					}) satisfies SessionRow
			)
		),
		Option.filter(() => Option.isSome(viewer))
	)
	const range = rangeOf(model.route)
	return {
		idle:
			AsyncResult.isSuccess(model.account) && AsyncResult.isSuccess(model.sessions)
				? Option.flatMap(sessions, rows => idleQuestion(rows, range))
				: Option.none<IdleQuestion>(),
		paneReads: reads.pane,
		peoplePage:
			Option.exists(viewer, found => found.role === 'Admin') &&
			(isSavedRead(model.account) ||
				(isHome(model.route) && (Option.isSome(model.route.search.page) || Option.isSome(model.route.search.person)))),
		range,
		read: reads.list,
		sessions,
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

// A wide screen opens on the newest session or the first person in People.
export function shownPane(
	selected: Option.Option<string>,
	home: ReturnType<typeof homeOf>,
	people: readonly AuthRow[]
) {
	return pipe(
		selected,
		Option.flatMap(paneFromId),
		Option.orElse(() =>
			home.peoplePage
				? Option.map<AuthRow, Pane>(Array.head(people), person => Pane.cases.Person.make({id: person.item.id}))
				: pipe(
						home.sessions,
						Option.flatMap(Array.head),
						Option.map(session => Pane.cases.Session.make({id: session.id}))
					)
		)
	)
}
