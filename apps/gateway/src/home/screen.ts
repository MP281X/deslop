import {Array, DateTime, Duration, Function, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, bars} from '@deslop/components/board'
import {countFormat, noneOf, noneWithin, rangeLabel} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {sections} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'
import {isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {SignedAccount, ListedSession, SlotRequests} from '@deslop/runtime/shared/identity'
import {IDLE_DAYS, SLOTS, SLOT_MINUTES} from '@deslop/runtime/shared/identity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayRoute, isHome, navigation, REQUEST_WINDOW, readValue} from '#reads'
import type {GatewaySection, Reader} from '#reads'

import {AiProvider} from '#ai-proxy/contract.ts'
import type {Model} from '#identity/screen.ts'
import {problem, shownAnswers} from '#people/screen.ts'
import {sessionTime} from '#sessions/screen.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'

const NONE = {allowed: 0, denied: 0}

export const SECTION_TITLES = {
	keys: 'AI keys',
	people: 'People',
	sessions: 'My sessions',
	usage: 'Usage'
} as const satisfies Record<GatewaySection, string>

// Each page's symbol, beside its title in the web's sidebar and over it in the iPhone's tab bar.
export const SECTION_SYMBOLS = {
	keys: 'key',
	people: 'person.crop.circle',
	sessions: 'laptopcomputer',
	usage: 'sparkles'
} as const satisfies Record<GatewaySection, SymbolName>

// Gateway's sections, declared once: the web's sidebar, the iPhone's section menu and the G jumps read them. People is an admin's only.
export const SECTIONS = sections([
	{id: 'sessions', key: 's', label: SECTION_TITLES.sessions, symbol: SECTION_SYMBOLS.sessions},
	{id: 'people', key: 'p', label: SECTION_TITLES.people, symbol: SECTION_SYMBOLS.people},
	{id: 'keys', key: 'k', label: SECTION_TITLES.keys, symbol: SECTION_SYMBOLS.keys},
	{id: 'usage', key: 'u', label: SECTION_TITLES.usage, symbol: SECTION_SYMBOLS.usage}
] as const satisfies readonly Section<GatewaySection>[])

export function shownSections(options: {readonly admin: boolean}) {
	return Array.filter(SECTIONS, section => section.id !== 'people' || options.admin)
}

export const ACTIVITY_TICKS = [`${rangeLabel('24h')} ago`, 'Now'] as const
// What the sessions list says when it has none, on the web and the iPhone.
export const NO_SESSIONS = noneOf('browser sessions')
// The groups of people, as People heads them on the web and the iPhone: the sign-ins waiting for an answer, then members.
export const PEOPLE_GROUPS = {members: 'Members', waiting: 'Waiting'} as const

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
	const summary = `Last ${rangeLabel('24h')}, ${countFormat.format(totals.allowed)} allowed, ${countFormat.format(totals.denied)} denied`
	if (board.hasActivity) {
		return session.hasRequests
			? {chart: true, label: summary}
			: {chart: false, label: noneWithin('requests', rangeLabel('24h'))}
	}
	return {
		chart: false,
		label:
			AsyncResult.isInitial(model.requests) && !isSavedRead(model.account)
				? 'Loading activity…'
				: 'Activity unavailable'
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

// What a row of the list opens beside it: a person, a browser session or a provider's key.
export type Pane = typeof Pane.Type
export const Pane = Schema.TaggedUnion({Key: {provider: AiProvider}, Person: {id: UserId}, Session: {id: SessionId}})

export function paneId(pane: Pane) {
	return Pane.match(pane, {
		Key: found => `key:${found.provider}`,
		Person: person => `person:${person.id}`,
		Session: found => `session:${found.id}`
	})
}

// The row the route opens, if any.
export function paneOfRoute(route: GatewayRoute) {
	if (!isHome(route)) return Option.none<Pane>()
	return pipe(
		route.search.person,
		Option.map(id => Pane.cases.Person.make({id})),
		Option.orElse(() => Option.map(route.search.session, id => Pane.cases.Session.make({id}))),
		Option.orElse(() => Option.map(route.search.key, provider => Pane.cases.Key.make({provider})))
	)
}

// The row the route opens, unless a write is taking it off its list: its detail closes with its row in the same frame, rather than read Not found until the route follows.
export function openPane(model: Model) {
	const answers = shownAnswers(model.answered, model.admission)
	return Option.filter(
		paneOfRoute(model.route),
		Pane.match({
			Key: Function.constTrue,
			Person: person => !Array.some(answers, answer => answer.id === person.id && answer.act !== 'approve'),
			Session: session => !HashSet.has(model.endPending, session.id)
		})
	)
}

// The session whose activity is drawn: the one expanded in place on the iPhone, else the one open beside the list.
export function activitySession(model: Model) {
	return Option.orElse(model.expanded, () =>
		Option.flatMap(
			paneOfRoute(model.route),
			Pane.match({Key: Option.none, Person: Option.none, Session: found => Option.some(found.id)})
		)
	)
}

// Active sidebar section: explicit search section, else People for a person deep-link, AI keys for a key's, else My sessions.
export function sectionOfRoute(route: GatewayRoute, options: {readonly admin: boolean}): GatewaySection {
	if (!isHome(route)) return 'sessions'
	return Option.match(route.search.section, {
		onNone: () => {
			if (options.admin && Option.isSome(route.search.person)) return 'people'
			return Option.isSome(route.search.key) ? 'keys' : 'sessions'
		},
		onSome: found => (found === 'people' && !options.admin ? 'sessions' : found)
	})
}

// The list with `pane` open beside it. The list stays the one shown, so a request opened from the landing keeps the sessions beside it.
export function openRoute(
	route: Extract<GatewayRoute, {_tag: 'Home'}>,
	pane: Pane,
	options: {readonly admin: boolean}
) {
	const search = {
		...route.search,
		key: Option.none<AiProvider>(),
		person: Option.none<UserId>(),
		session: Option.none<SessionId>(),
		...Pane.match(pane, {
			Key: found => ({key: Option.some(found.provider)}),
			Person: found => ({person: Option.some(found.id)}),
			Session: found => ({session: Option.some(found.id)})
		})
	}
	const shown = sectionOfRoute(route, options)
	const opened = GatewayRoute.Home({search})
	return Option.isSome(route.search.section) || sectionOfRoute(opened, options) === shown
		? opened
		: GatewayRoute.Home({search: {...search, section: Option.some(shown)}})
}

// The list with nothing open beside it, the one the open item was shown beside even when its address only implied it; the landing list needs no section of its own.
export function closeRoute(route: Extract<GatewayRoute, {_tag: 'Home'}>, options: {readonly admin: boolean}) {
	return GatewayRoute.Home({
		search: {
			...route.search,
			key: Option.none<AiProvider>(),
			person: Option.none<UserId>(),
			section: Option.liftPredicate(sectionOfRoute(route, options), section => section !== 'sessions'),
			session: Option.none<SessionId>()
		}
	})
}

// A write that takes an item off its list at once, such as ending a session, closes its open detail with it rather than leave it reading Not found.
export function closeOpened(route: GatewayRoute, pane: Pane, options: {readonly admin: boolean}) {
	if (!isHome(route) || !Option.exists(paneOfRoute(route), open => paneId(open) === paneId(pane))) return []
	return [navigation.issue('back', route, closeRoute(route, options))]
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
		const subtitle = `${browser} · ${session.current ? 'Here' : time.short}`
		const counts = hasActivity
			? Array.makeBy(slots, index => sum(slotted[String.String(index)] ?? []))
			: Array.empty<Count>()
		return {
			activityLabel: `${title}, ${subtitle}, ${endpoint}`,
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
			...leaseOf(session.lastSeenAt, now)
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
function readOf(reads: readonly ReturnType<typeof readState>[]) {
	const missing = Array.filter(reads, Struct.get('missing'))
	if (Array.isReadonlyArrayEmpty(missing)) return READY
	return Option.match(Array.head(Array.flatMap(missing, Struct.get('notices'))), {
		onNone: () => LOADING,
		onSome: found => PaneRead.Failed({message: found.text})
	})
}

// A section's outage never hides navigation or another section's data.
function readsOf(model: Model, viewer: Option.Option<SignedAccount>) {
	const admin = Option.exists(viewer, found => found.role === 'Admin')
	const section = sectionOfRoute(model.route, {admin})
	const sessions = readState(model.sessions, 'sessions')
	const requests = readState(model.requests, 'requests')
	const people = readState(model.people, 'people')
	const keys = readState(model.keys, 'keys')
	const usage = readState(model.usage, 'usage')
	const saved = isSavedRead(model.account) && !model.account.waiting
	const offline = PaneRead.Failed({message: 'Waiting for a connection…'})
	const reads = {
		keys: saved && keys.missing ? offline : readOf([keys]),
		people: saved && people.missing ? offline : readOf([people]),
		sessions: saved && sessions.missing ? offline : readOf([sessions]),
		usage: saved && usage.missing ? offline : readOf([usage])
	}
	return {
		sectionReads: reads,
		// A live read that has landed: an item it lacks is gone, not still loading or left out of a saved copy, which is a failure.
		settled: {
			keys: AsyncResult.isSuccess(model.keys),
			people: AsyncResult.isSuccess(model.people),
			sessions: AsyncResult.isSuccess(model.sessions),
			usage: AsyncResult.isSuccess(model.usage)
		},
		stale: pipe(
			{
				keys: [keys],
				people: [people],
				// A session's activity is drawn whether it is expanded in place or open beside the list.
				sessions: Option.isSome(activitySession(model)) ? [sessions, requests] : [sessions],
				usage: [usage]
			}[section],
			Array.filter(found => !found.missing || PaneRead.is('Ready')(reads[section])),
			Array.flatMap(Struct.get('notices')),
			Array.head,
			Option.map(Struct.get('text'))
		)
	}
}

export function homeOf(model: Model, now: DateTime.Utc, viewer: Option.Option<SignedAccount>) {
	const reads = readsOf(model, viewer)
	const board = requestBoard(model, now, viewer, REQUEST_WINDOW)
	return {
		activity: Option.flatMap(board, found =>
			pipe(
				found.rows,
				Array.findFirst(row => Option.contains(activitySession(model), row.id)),
				Option.map(row => activityOf(found, row, model))
			)
		),
		board,
		range: REQUEST_WINDOW,
		sectionReads: reads.sectionReads,
		settled: reads.settled,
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
