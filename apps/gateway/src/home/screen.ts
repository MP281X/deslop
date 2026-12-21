import {
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	Record,
	Tuple,
	Number,
	Option,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Router} from 'effect/ui'

import {HEADROOM, bars} from '@deslop/components/board'
import {RECONNECTING, countFormat, noneOf, noneWithin, windowOf, READING} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {sections} from '@deslop/components/sections'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {SignedAccount, ListedSession, SlotRequests} from '@deslop/runtime/shared/identity'
import {IDLE_DAYS, SLOTS, SLOT_MINUTES} from '@deslop/runtime/shared/identity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayRoute, isHome, REQUEST_WINDOW, readValue} from '#reads'
import type {Reader} from '#reads'

import type {Model} from '#identity/screen.ts'
import {problem} from '#people/screen.ts'
import type {PersonRow} from '#people/screen.ts'
import {lastActiveOf, sessionTime} from '#sessions/screen.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'

const NONE = {allowed: 0, denied: 0}

// What each section lists, as its failed read names it: “Couldn’t load AI keys”.
const SECTION_NOUNS = {keys: 'AI keys', people: 'people', sessions: 'sessions'} as const

export const SECTIONS = sections([{id: 'usage', key: 'u', label: 'Gateway', symbol: 'sparkles'}] as const)
export const ACTIVITY_TICKS = ['24h ago', 'Now'] as const
// People with only the admin reading it: they are the header's, not a row.
export const NO_PEOPLE = noneOf('other people')
// The groups of people, as People heads them on the web and the iPhone: the sign-ins waiting for an answer, then members.
export const PEOPLE_GROUPS = {members: 'People', waiting: 'Access requests'} as const

export type Count = {readonly allowed: number; readonly denied: number}

export type BoardRow = {
	readonly activityLabel: string
	readonly browser: ReturnType<typeof browserOf>
	readonly counts: readonly Count[]
	readonly current: boolean
	// Whole days, rounded up, until it ends by itself, IDLE_DAYS after its last accepted request.
	readonly daysLeft: number
	readonly device: string
	readonly endLabel: string
	// Hostname when known from tailnet, else IP address.
	readonly endpoint: string
	// When it ends by itself.
	readonly endsAt: DateTime.Utc
	// It made requests in the selected range.
	readonly hasRequests: boolean
	readonly id: SessionId
	readonly subtitle: string
	readonly time: ReturnType<typeof sessionTime>
	readonly title: string
}

export type Board = {
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	// True only when real request counts answered for this window.
	readonly hasActivity: boolean
	readonly moments: readonly Count[]
	readonly rows: readonly BoardRow[]
	// One slot's length in milliseconds, for the time axis.
	readonly slot: number
	readonly slots: number
}

// When a session last renewed its lease ends, and the whole days left until then.
export function leaseOf(lastSeenAt: DateTime.Utc, now: DateTime.Utc) {
	const endsAt = DateTime.add(lastSeenAt, {days: IDLE_DAYS})
	const left = DateTime.toEpochMillis(endsAt) - DateTime.toEpochMillis(now)
	return {daysLeft: Number.max(0, Math.ceil(left / Duration.toMillis(Duration.days(1)))), endsAt}
}

function sum(counts: readonly Count[]) {
	return {
		allowed: Number.sumAll(Array.map(counts, Struct.get('allowed'))),
		denied: Number.sumAll(Array.map(counts, Struct.get('denied')))
	}
}

// The activity of one session, from the read for all of them.
function activityOf(board: Board, session: BoardRow, model: Model) {
	const totals = sum(session.counts)
	const summary = `Last 24h, ${countFormat.format(totals.allowed)} allowed, ${countFormat.format(totals.denied)} denied`
	if (board.hasActivity) {
		return session.hasRequests ? {chart: true, label: summary} : {chart: false, label: noneWithin('requests', '24h')}
	}
	return {
		chart: false,
		label: AsyncResult.isInitial(model.requests) && !isSavedRead(model.account) ? READING : 'Activity unavailable'
	}
}

export function totalOf(count: Count) {
	return count.allowed + count.denied
}

// Only one session is plotted at a time. A busy browser must not flatten another's requests.
export function sessionBars(row: BoardRow, allowed: string, denied: string) {
	const rowAllowed = Array.reduce(row.counts, 1, (peak, count) => Number.max(peak, count.allowed))
	const rowDenied = Array.reduce(row.counts, 1, (peak, count) => Number.max(peak, count.denied))
	return {
		down: Array.flatMap(row.counts, (count, at) =>
			bars(at, [{color: denied, value: count.denied}], rowDenied * HEADROOM)
		),
		up: Array.flatMap(row.counts, (count, at) =>
			bars(at, [{color: allowed, value: count.allowed}], rowAllowed * HEADROOM)
		)
	}
}

// A single selection shared by the inline rows and the open Duo’s detail column.
export type Fold = typeof Fold.Type
export const Fold = Schema.TaggedUnion({Person: {id: UserId}, Session: {id: SessionId}})

export function foldId(fold: Fold) {
	return Fold.match(fold, {Person: person => `person:${person.id}`, Session: session => `session:${session.id}`})
}

// The row the route opens in place, if any.
export function foldOfRoute(route: GatewayRoute) {
	if (!isHome(route)) return Option.none<Fold>()
	return pipe(
		route.search.person,
		Option.map(id => Fold.cases.Person.make({id})),
		Option.orElse(() => Option.map(route.search.session, id => Fold.cases.Session.make({id})))
	)
}

export function activitySession(model: Model) {
	return isHome(model.route) ? model.route.search.session : Option.none<SessionId>()
}

// The same page with `fold` open in place, or shut when it already is: one row open at a time.
export function toggleRoute(route: Extract<GatewayRoute, {_tag: 'Home'}>, fold: Fold) {
	const open = Option.exists(foldOfRoute(route), found => foldId(found) === foldId(fold))
	return GatewayRoute.Home({
		search: {
			...route.search,
			person: Option.none<UserId>(),
			session: Option.none<SessionId>(),
			...(!open &&
				Fold.match(fold, {
					Person: found => ({person: Option.some(found.id)}),
					Session: found => ({session: Option.some(found.id)})
				}))
		}
	})
}

// The route with no row open, kept in place: a write that takes a row off its list, such as ending a session, shuts it in the same frame.
export function shutFold(route: GatewayRoute, fold: Fold) {
	if (!isHome(route) || !Option.exists(foldOfRoute(route), open => foldId(open) === foldId(fold))) return []
	return [Command.asNoop(Router.Replace.make({route: toggleRoute(route, fold)}))]
}

function buildBoard(
	sessions: readonly ListedSession[],
	requests: Option.Option<readonly SlotRequests[]>,
	now: DateTime.Utc,
	range: TimeFrame
) {
	const slots = SLOTS[range]
	const slot = SLOT_MINUTES[range] * 60_000
	const first = Math.floor(DateTime.toEpochMillis(now) / slot) - Number.decrement(slots)
	const hasActivity = Option.isSome(requests)
	const bySession = pipe(requests, Option.getOrElse(Array.empty<SlotRequests>), Array.groupBy(Struct.get('session')))
	const rows = Array.map(sessions, session => {
		const slotted = Array.groupBy(bySession[session.id] ?? [], request =>
			String.String(Math.floor(DateTime.toEpochMillis(request.at) / slot) - first)
		)
		const device = Option.getOrElse(deviceOf(session.browser), Function.constant('Browser'))
		const browser = browserOf(session.browser)
		const here = device === 'Browser' ? 'This browser' : `This ${device}`
		const time = sessionTime(session, now)
		const address = Option.getOrElse(session.address, Function.constant('Unknown IP'))
		const endpoint = Option.getOrElse(session.host, () => address)
		const title = session.current
			? here
			: Option.getOrElse(session.host, () => (device === 'Browser' ? address : device))
		const lease = leaseOf(session.lastSeenAt, now)
		// This browser is active as it reads, its title already saying it is this one; another says when it was last active and when it ends by itself.
		// In the units the line's other times read in, `in 30 d`, so it fits a folded phone.
		const ends = lease.daysLeft > 0 ? `in ${windowOf(Duration.days(lease.daysLeft))}` : 'today'
		// The browser is the row's mark, so the line keeps to when, and fits a folded phone.
		const subtitle = session.current ? 'Active now' : `${time.label} ${lastActiveOf(time.at, now)} · ends ${ends}`
		const counts = hasActivity
			? Array.makeBy(slots, index => sum(slotted[String.String(index)] ?? []))
			: Array.empty<Count>()
		return {
			activityLabel: `${title}, ${browser}, ${subtitle}, ${endpoint}`,
			browser,
			counts,
			current: session.current,
			device,
			endLabel: `End ${browser} session on ${endpoint}`,
			endpoint,
			hasRequests: hasActivity && totalOf(sum(counts)) > 0,
			id: session.id,
			subtitle,
			time,
			title,
			...lease
		} satisfies BoardRow
	})
	return {
		first,
		hasActivity,
		moments: hasActivity
			? Array.makeBy(slots, index => sum(Array.map(rows, row => row.counts[index] ?? NONE)))
			: Array.empty<Count>(),
		rows,
		slot,
		slots
	} satisfies Board
}

// The session list is usable before activity is requested.
export function requestBoard(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>, range: TimeFrame) {
	const listed = readValue(model.sessions)
	if (Option.isNone(viewer) || Option.isNone(listed)) return Option.none<Board>()
	const sent = AsyncResult.isSuccess(model.requests)
		? Option.some(model.requests.value)
		: Option.none<readonly SlotRequests[]>()
	// A session whose end is on its way leaves the board at once; it returns only if the end fails.
	return Option.map(listed, rows =>
		buildBoard(
			Array.filter(rows, row => !HashSet.has(model.endPending, row.id)),
			sent,
			now,
			range
		)
	)
}

function readState(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	return {missing: Option.isNone(readValue(result)), notices: problem(result, reader)}
}

// Live subscriptions reconnect on their own. Keep the last permitted rows visible.
function readOf(read: ReturnType<typeof readState>, noun: string, options: {readonly saved: boolean}) {
	if (!read.missing) return READY
	if (options.saved) return PaneRead.Failed({cause: RECONNECTING, noun})
	return Option.match(Array.head(read.notices), {
		onNone: () => LOADING,
		onSome: found => PaneRead.Failed({cause: found.text, noun})
	})
}

// A cached directory omits requests. Wait for the first answer before placing a one-tap decision over a saved row.
function waitingForDirectory(model: Model) {
	return AsyncResult.isInitial(model.people) || (isSavedRead(model.people) && model.people.waiting)
}

// A section's outage never hides navigation or another section's data.
function readsOf(model: Model, viewer: Option.Option<SignedAccount>) {
	const admin = Option.exists(viewer, found => found.role === 'Admin')
	const sessions = readState(model.sessions, 'sessions')
	const requests = readState(model.requests, 'requests')
	const people = readState(model.people, 'people')
	const keys = readState(model.keys, 'keys')
	const usage = readState(model.usage, 'usage')
	const saved = isSavedRead(model.account) && !model.account.waiting
	const awaitingRequests = admin && !saved && waitingForDirectory(model)
	const awaitingDevices = admin && !isSavedRead(model.account) && AsyncResult.isInitial(model.devices)

	const reads = {
		keys: readOf(keys, SECTION_NOUNS.keys, {saved}),
		people: awaitingRequests ? LOADING : readOf(people, SECTION_NOUNS.people, {saved}),
		sessions: readOf(sessions, SECTION_NOUNS.sessions, {saved}),
		usage: Option.isSome(viewer) && !awaitingRequests && !awaitingDevices ? READY : LOADING
	}
	return {
		sectionReads: reads,
		stale: pipe(
			[
				usage,
				keys,
				sessions,
				...(Option.isSome(activitySession(model)) ? [requests] : []),
				...(admin ? [people, readState(model.others, 'sessions'), readState(model.devices, 'devices')] : [])
			],
			Array.filter(found => !found.missing || PaneRead.is('Ready')(reads.usage)),
			Array.flatMap(Struct.get('notices')),
			Array.head,
			Option.map(Struct.get('text'))
		)
	}
}

export function homeOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const reads = readsOf(model, viewer)
	const board = requestBoard(model, now, viewer, REQUEST_WINDOW)
	const selected = activitySession(model)
	return {
		activity: Option.flatMap(board, found =>
			pipe(
				found.rows,
				Array.findFirst(row => Option.contains(selected, row.id)),
				Option.map(row => activityOf(found, row, model))
			)
		),
		board,
		devices:
			!isSavedRead(model.account) &&
			Option.exists(viewer, found => found.role === 'Admin') &&
			AsyncResult.isSuccess(model.devices)
				? model.devices.value
				: [],
		others:
			Option.exists(viewer, found => found.role === 'Admin') &&
			!isSavedRead(model.account) &&
			AsyncResult.isSuccess(model.others)
				? pipe(
						model.others.value,
						Array.filter(row => !HashSet.has(model.endPending, row.id)),
						Array.map(row => ({
							age: lastActiveOf(
								Option.getOrElse(row.lastActivityAt, () => row.createdAt),
								now
							),
							browser: row.browser,
							id: row.id,
							userId: row.userId
						}))
					)
				: [],
		range: REQUEST_WINDOW,
		sectionReads: reads.sectionReads,
		stale: isSavedRead(model.account) ? savedNotice(model.account) : reads.stale
	}
}

// The line above a section's title on both platforms: a stale read's notice, else the failed read the shell names; a sign-out problem is the account's alert, not this.
export function paneNotice(screen: {
	readonly home: {readonly stale: Option.Option<string>}
	readonly problem: Option.Option<{readonly text: string}>
}) {
	return Option.getOrUndefined(Option.orElse(screen.home.stale, () => Option.map(screen.problem, Struct.get('text'))))
}

// The account id, never a display name, connects the three independent reads.
// Unbound peers stay grouped by their tailnet identity.
export function accessTree(
	home: ReturnType<typeof homeOf>,
	groups: {readonly members: readonly PersonRow[]; readonly waiting: readonly PersonRow[]},
	viewer: Option.Option<SignedAccount>
) {
	const people = [...groups.waiting, ...groups.members]
	const nodes = [
		...Array.map(Option.toArray(viewer), user => ({id: user.id, name: user.name})),
		...Array.map(people, person => ({id: person.id, name: person.name})),
		...Array.map(home.devices, device => ({id: device.ownerId, name: device.owner}))
	]
	const indexed = Record.fromIterableWith(people, person => Tuple.make(person.id, person))
	const devices = Array.groupBy(home.devices, Struct.get('ownerId'))
	const others = Array.groupBy(home.others, Struct.get('userId'))
	return pipe(
		nodes,
		Array.groupBy(Struct.get('id')),
		Record.values,
		Array.map(Array.headNonEmpty),
		Array.map(node => ({
			...node,
			devices: devices[node.id] ?? [],
			person: Option.getOrUndefined(Record.get(indexed, node.id)),
			self: Option.exists(viewer, user => node.id === user.id),
			sessions: others[node.id] ?? []
		}))
	)
}

export function deviceSymbol(os: string) {
	return os === 'iOS' || os === 'android' || os === 'Android' ? 'iphone' : 'laptopcomputer'
}
