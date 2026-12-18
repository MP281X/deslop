import {Array, DateTime, Duration, Function, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Router} from 'effect/ui'

import {HEADROOM, bars} from '@deslop/components/board'
import {
	RECONNECTING,
	countFormat,
	countOf,
	figureText,
	noneOf,
	noneWithin,
	rangeLabel,
	windowOf,
	READING
} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import type {Range} from '@deslop/components/range'
import {NO_LINE, sections} from '@deslop/components/sections'
import type {Section, SectionLine} from '@deslop/components/sections'
import type {Freshness} from '@deslop/components/verdict'
import {headLine, verdictOf} from '@deslop/components/verdict'
import {isSavedRead, readFreshness, savedNotice} from '@deslop/runtime/client/snapshot'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {SignedAccount, ListedSession, SlotRequests} from '@deslop/runtime/shared/identity'
import {IDLE_DAYS, SLOTS, SLOT_MINUTES} from '@deslop/runtime/shared/identity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayRoute, isHome, REQUEST_WINDOW, readValue} from '#reads'
import type {GatewaySection, Reader} from '#reads'

import type {FixedKeyRow} from '#ai-proxy/contract.ts'
import type {Model} from '#identity/screen.ts'
import {problem, standingOf} from '#people/screen.ts'
import type {PersonRow} from '#people/screen.ts'
import {lastActiveOf, sessionTime} from '#sessions/screen.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'
import type {Usage} from '#usage/screen.ts'

const NONE = {allowed: 0, denied: 0}

// What each section lists, as its failed read names it: “Couldn’t load AI keys”.
const SECTION_NOUNS = {keys: 'AI keys', people: 'people', sessions: 'sessions', usage: 'spend'} as const

export const SECTION_TITLES = {
	keys: 'AI keys',
	people: 'People',
	sessions: 'Sessions',
	usage: 'Usage'
} as const satisfies Record<GatewaySection, string>

// Each page's symbol, beside its title in the web's sidebar and in the iPhone's section menu.
export const SECTION_SYMBOLS = {
	keys: 'key',
	people: 'person.crop.circle',
	sessions: 'laptopcomputer',
	usage: 'sparkles'
} as const satisfies Record<GatewaySection, SymbolName>

// Gateway's sections, declared once: the web's sidebar, the iPhone's section menu, the G jumps and the empty states read them. The spend is the home; People is an admin's only.
export const SECTIONS = sections([
	{id: 'usage', key: 'u', label: SECTION_TITLES.usage, symbol: SECTION_SYMBOLS.usage},
	{id: 'people', key: 'p', label: SECTION_TITLES.people, symbol: SECTION_SYMBOLS.people},
	{id: 'sessions', key: 's', label: SECTION_TITLES.sessions, symbol: SECTION_SYMBOLS.sessions},
	{id: 'keys', key: 'k', label: SECTION_TITLES.keys, symbol: SECTION_SYMBOLS.keys}
] as const satisfies readonly Section<GatewaySection>[])

// The spend is the home: what an empty address and the app's mark open.
export const HOME: GatewaySection = 'usage'

export function shownSections(options: {readonly admin: boolean}) {
	return Array.filter(SECTIONS, section => section.id !== 'people' || options.admin)
}

export const ACTIVITY_TICKS = [`${rangeLabel('24h')} ago`, 'Now'] as const
// What the sessions list says when it has none, on the web and the iPhone.
export const NO_SESSIONS = noneOf('browser sessions')

// People with only the admin reading it: they are the header's, not a row.
export const NO_PEOPLE = noneOf('other people')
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

// A row open in place, with what it holds under it: a person on People, or a browser session with its last day.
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

// The session whose last day is drawn: the one open in place.
export function activitySession(model: {readonly route: GatewayRoute}) {
	return Option.flatMap(
		foldOfRoute(model.route),
		Fold.match({Person: Option.none, Session: found => Option.some(found.id)})
	)
}

// The page shown: the one the route names, else People for an open person, Sessions for an open session, else the spend; only an admin sees People.
export function sectionOfRoute(route: GatewayRoute, options: {readonly admin: boolean}): GatewaySection {
	if (!isHome(route)) return HOME
	return pipe(
		route.search.section,
		Option.orElse(() =>
			Option.isSome(route.search.person)
				? Option.some('people' as const)
				: Option.map(route.search.session, Function.constant('sessions' as const))
		),
		Option.match({onNone: () => HOME, onSome: found => (found === 'people' && !options.admin ? HOME : found)})
	)
}

// The same page with `fold` open in place, or shut when it already is: one row open at a time.
export function toggleRoute(
	route: Extract<GatewayRoute, {_tag: 'Home'}>,
	fold: Fold,
	options: {readonly admin: boolean}
) {
	const open = Option.exists(foldOfRoute(route), found => foldId(found) === foldId(fold))
	const section = sectionOfRoute(route, options)
	return GatewayRoute.Home({
		search: {
			...route.search,
			person: Option.none<UserId>(),
			section: Option.liftPredicate(section, found => found !== HOME),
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
export function shutFold(route: GatewayRoute, fold: Fold, options: {readonly admin: boolean}) {
	if (!isHome(route) || !Option.exists(foldOfRoute(route), open => foldId(open) === foldId(fold))) return []
	return [Command.asNoop(Router.Replace.make({route: toggleRoute(route, fold, options)}))]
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
function readOf(reads: readonly ReturnType<typeof readState>[], noun: string) {
	const missing = Array.filter(reads, Struct.get('missing'))
	if (Array.isReadonlyArrayEmpty(missing)) return READY
	return Option.match(Array.head(Array.flatMap(missing, Struct.get('notices'))), {
		onNone: () => LOADING,
		onSome: found => PaneRead.Failed({cause: found.text, noun})
	})
}

// The spend page draws its own wait under the verdict, so it waits only on the verdict's reads until they are live or have failed: a saved copy keeps no one waiting, so what needs a look would land above figures already drawn.
function spendRead(usage: PaneRead, verdict: readonly AsyncResult.AsyncResult<unknown, unknown>[]) {
	if (PaneRead.is('Failed')(usage)) return usage
	return Array.some(verdict, read => AsyncResult.isInitial(read) || isSavedRead(read)) ? LOADING : READY
}

// A saved copy without this section, while the connection opens again.
function offline(noun: string) {
	return PaneRead.Failed({cause: RECONNECTING, noun})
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
	const reads = {
		keys: saved && keys.missing ? offline(SECTION_NOUNS.keys) : readOf([keys], SECTION_NOUNS.keys),
		people: saved && people.missing ? offline(SECTION_NOUNS.people) : readOf([people], SECTION_NOUNS.people),
		sessions: saved && sessions.missing ? offline(SECTION_NOUNS.sessions) : readOf([sessions], SECTION_NOUNS.sessions),
		usage: spendRead(
			saved && usage.missing ? offline(SECTION_NOUNS.usage) : readOf([usage], SECTION_NOUNS.usage),
			admin ? [model.people, model.keys] : [model.keys]
		)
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
				// A session's activity is drawn under its row while it is open.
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

function freshnessOfRead(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return readFreshness(read, {live: !AsyncResult.isFailure(read) && !isSavedRead(read)})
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
		// How current each page's figures are, in the line under its title: live while its read streams, offline while it shows a copy or its read is away.
		freshness: {
			keys: freshnessOfRead(model.keys),
			people: freshnessOfRead(model.people),
			sessions: freshnessOfRead(model.sessions),
			usage: freshnessOfRead(model.usage)
		},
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

// What needs a look on the spend: each request waiting for an answer, then each key its provider refused. An answered request stays under it, saying its answer, until the page is left, so the rows under the verdict never close under the pointer; the verdict counts it out from the moment the answer is sent.
export function lookOf(input: {
	readonly keys: readonly FixedKeyRow[]
	readonly members: readonly PersonRow[]
	readonly waiting: readonly PersonRow[]
}) {
	const refused = Array.filter(input.keys, key => Option.isSome(key.problem))
	return {
		// Answered rows still under the verdict, which keeps them open under it even once it says Everything ok.
		kept: Array.some(input.waiting, person => Option.isSome(person.answered)),
		keys: refused,
		verdict: verdictOf([
			...Array.map(standingOf(input).waiting, Struct.get('name')),
			...Array.map(refused, key => `${key.name} key`)
		]),
		waiting: input.waiting
	}
}

export type LookInput = {
	readonly home: {readonly board: Option.Option<Board>; readonly freshness: Record<GatewaySection, Freshness>}
	readonly keys: readonly FixedKeyRow[]
	readonly members: readonly PersonRow[]
	readonly range: Range
	readonly usage: Option.Option<Usage>
	readonly waiting: readonly PersonRow[]
}

function counted(input: LookInput) {
	const sessions = Option.map(input.home.board, board => board.rows.length)
	const standing = standingOf(input)
	return {
		members: standing.members,
		refused: Array.countBy(input.keys, key => Option.isSome(key.problem)),
		saved: Array.countBy(input.keys, key => key.saved && Option.isNone(key.problem)),
		sessions,
		waiting: standing.waiting.length
	}
}

// What each section says of itself: its figure after its label in the web's sidebar, its line under it in the iPhone's menu.
export function sectionLines(input: LookInput) {
	const count = counted(input)
	return (id: GatewaySection) => {
		if (id === 'usage') {
			return Option.match(input.usage, {
				onNone: () => NO_LINE,
				onSome: usage =>
					({
						figure: Option.some(figureText(usage.total.spend)),
						summary: Option.some(`${figureText(usage.total.spend)} in ${rangeLabel(input.range)}`)
					}) satisfies SectionLine
			})
		}
		if (id === 'people') {
			return {
				figure: Option.liftPredicate(countFormat.format(count.waiting), () => count.waiting > 0),
				summary: Option.liftPredicate(`${countFormat.format(count.waiting)} waiting`, () => count.waiting > 0)
			} satisfies SectionLine
		}
		if (id === 'sessions') {
			return {
				figure: Option.map(count.sessions, sessions => countFormat.format(sessions)),
				summary: Option.map(count.sessions, sessions => countOf(sessions, 'browser', 'browsers'))
			} satisfies SectionLine
		}
		return {
			figure: Option.liftPredicate(`${countFormat.format(count.refused)} refused`, () => count.refused > 0),
			summary: Option.some(
				count.refused > 0 ? `${countFormat.format(count.refused)} refused` : `${countFormat.format(count.saved)} saved`
			)
		} satisfies SectionLine
	}
}

// The line under each page's title: how current it is, then what holds for the page, such as `Live · ~$41.20 in 30 d · 1.2M tokens`.
export function headLines(input: LookInput) {
	const count = counted(input)
	return {
		keys: headLine(input.home.freshness.keys, [
			`${countFormat.format(count.saved)} saved`,
			count.refused > 0 ? `${countFormat.format(count.refused)} refused` : ''
		]),
		people: headLine(input.home.freshness.people, [
			`${countFormat.format(count.waiting)} waiting`,
			`${countOf(count.members, 'member', 'members')} besides you`
		]),
		sessions: headLine(
			input.home.freshness.sessions,
			Option.match(count.sessions, {
				onNone: Array.empty<string>,
				onSome: sessions => [countOf(sessions, 'browser', 'browsers')]
			})
		),
		usage: headLine(
			input.home.freshness.usage,
			Option.match(input.usage, {
				onNone: Function.constant([rangeLabel(input.range)]),
				onSome: usage => [
					`${figureText(usage.total.spend)} in ${rangeLabel(input.range)}`,
					`${usage.total.tokens} tokens`
				]
			})
		)
	} satisfies Record<GatewaySection, string>
}

export type Found = Option.Option.Value<ReturnType<typeof foundOf>>

// What the bar's search looks through, as its label and the iPhone's prompt say.
export const SEARCH_PROMPT = 'Search people, sessions, keys and spend'

// The bar's one query over every section, each kind in its own group as the section lists it: people by name or handle, sessions by browser, place or address, keys by provider, and the span's spend by app, model or person. None while nothing is typed.
export function foundOf(
	query: string,
	listed: {
		readonly board: Option.Option<Board>
		readonly keys: readonly FixedKeyRow[]
		readonly members: readonly PersonRow[]
		readonly usage: Option.Option<Usage>
		readonly waiting: readonly PersonRow[]
	}
) {
	const text = String.toLowerCase(String.trim(query))
	if (String.isEmpty(text)) return Option.none()
	function holds(words: readonly string[]) {
		return Array.some(words, word => String.includes(String.toLowerCase(word), text))
	}
	function person(row: PersonRow) {
		return holds([row.name, row.handle])
	}
	const board = Option.map(listed.board, found => ({
		...found,
		rows: Array.filter(found.rows, row => holds([row.title, row.subtitle, row.endpoint]))
	}))
	const usage = Option.map(listed.usage, found => {
		const apps = Array.filter(found.apps, line => holds([line.name]))
		const models = Array.filter(found.models, line => holds([line.name]))
		const people = Array.filter(found.people, line => holds([line.name]))
		return {...found, apps, empty: Array.isReadonlyArrayEmpty([...apps, ...models, ...people]), models, people}
	})
	const keys = Array.filter(listed.keys, row => holds([row.name, row.provider]))
	const members = Array.filter(listed.members, person)
	const waiting = Array.filter(listed.waiting, person)
	return Option.some({
		board,
		keys,
		members,
		// Nothing in any group: the list says so for the query.
		none:
			waiting.length + members.length + keys.length === 0 &&
			!Option.exists(board, found => Array.isReadonlyArrayNonEmpty(found.rows)) &&
			!Option.exists(usage, found => !found.empty),
		usage,
		waiting
	})
}
