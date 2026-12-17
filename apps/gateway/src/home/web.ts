import {Array, Function, HashSet, Number, Option, Predicate, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import {browserMark} from '@deslop/components/marks'
import {PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Bars, Key} from '@deslop/components/web/chart'
import {Button, IconButton} from '@deslop/components/web/controls'
import type {ButtonVariant} from '@deslop/components/web/controls'
import {Block, BlockLabel, Facts} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {BackOptions, NavPage, PaneOptions} from '@deslop/components/web/shell'
import {Avatar, Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {GatewayRoute} from '#reads'

import {ACTIVITY_TICKS, NO_SESSIONS, Pane, SECTION_TITLES, paneId, sessionBars, sections} from './screen.ts'
import type {BoardRow} from './screen.ts'

import {keyDetail, keysTable} from '#ai-proxy/web.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {answerId} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'

const SYMBOLS = {keys: 'key', people: 'person.crop.circle', sessions: 'laptopcomputer'} as const

const VARIANTS = {approve: 'primary', deny: 'default', remove: 'danger'} as const satisfies Record<
	PersonAct,
	ButtonVariant
>

// A row's own write beside its link, so the common answer skips the detail.
const ACTION = {end: true, label: '', width: 'max-content'} satisfies ColumnOptions

const SESSION = {
	action: ACTION,
	endpoint: {label: 'Address', optional: true, width: 'minmax(0, 200px)'},
	name: {label: 'Session', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const PERSON = {
	action: ACTION,
	name: {label: 'Person', width: 'minmax(0, 1fr)'},
	seen: {end: true, label: 'Active', optional: true, width: 'max-content'}
} satisfies Record<string, ColumnOptions>

// Gateway's own pages in the sidebar; People carries the requests waiting for an answer.
export function pages(screen: ListedScreen) {
	return Array.map(
		sections({admin: screen.kind === 'directory'}),
		section =>
			({
				count:
					section === 'people' && Array.isReadonlyArrayNonEmpty(screen.waiting)
						? Option.some(screen.waiting.length)
						: Option.none(),
				current: screen.section === section,
				href: GatewayRoute.Home.href({search: {section: Option.some(section)}}),
				label: SECTION_TITLES[section],
				mark: Option.none(),
				press: Option.some((el, event) => screen.directory.open(el, event, section)),
				section: Option.none(),
				share: Option.none(),
				symbol: Option.some(SYMBOLS[section])
			}) satisfies NavPage
	)
}

// A row's link to its item open beside the list, which a plain click opens in place; the open one is current.
function rowLink(h: WebHost, screen: ListedScreen, pane: Pane, options: {readonly label?: string} = {}) {
	const target: Target<never> = {href: screen.paneHref(pane), open: link => screen.open(link, ROW_OPEN, pane)}
	return RowTarget(h, target, {
		current: Option.exists(screen.pane, open => paneId(open) === paneId(pane)),
		label: options.label
	})
}

// Ends a session other than this browser's, after its question; this browser signs out through the account menu.
function endButton(h: WebHost, screen: ListedScreen, session: BoardRow, label: string) {
	const pending = HashSet.has(screen.endPending, session.id)
	return (
		!session.current &&
		screen
			.askEndSession(
				Button(h, {disabled: pending || !screen.canEndSession, variant: 'danger'}).attr('aria-label', session.endLabel),
				'click',
				session.id
			)
			.children(pending ? 'Ending…' : label)
	)
}

// Approving or denying answers a request at once; removing a member asks first.
function personAction(
	h: WebHost,
	screen: ListedScreen,
	person: AuthRow,
	act: PersonAct,
	options: {readonly compact: boolean}
) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	const label = `${ACTS[act].label} ${person.handle}`
	function choose(el: ReturnType<typeof Button<never>>) {
		return screen.choose(el.key(act), 'click', () => Option.some(answerId(act, person.id)))
	}
	if (act === 'remove' && options.compact) {
		return choose(IconButton(h, {danger: true, disabled, label, symbol: ACTS[act].symbol}))
	}
	return choose(Button(h, {disabled, variant: VARIANTS[act]}).attrs({'aria-label': label, title: label})).children(
		ACTS[act].label
	)
}

function personActions(h: WebHost, screen: ListedScreen, person: AuthRow, options: {readonly compact: boolean}) {
	if (person.waiting) {
		return [personAction(h, screen, person, 'deny', options), personAction(h, screen, person, 'approve', options)]
	}
	return person.role === 'Member' && personAction(h, screen, person, 'remove', options)
}

// A browser session: the row opens its detail and ends from its own button.
function sessionRow(h: WebHost, screen: ListedScreen, session: BoardRow) {
	return TableRow(h, {busy: HashSet.has(screen.endPending, session.id), key: session.id}).children(
		Cell(h, SESSION.name, {name: true}).children(
			Option.match(browserMark(session.browser), {
				onNone: () => Mark(h, {symbol: 'globe'}),
				onSome: source => Mark(h, {plain: true, source})
			}),
			rowLink(h, screen, Pane.cases.Session.make({id: session.id}), {label: session.activityLabel}).children(
				session.title
			),
			Meta(h, session.subtitle)
		),
		Cell(h, SESSION.endpoint).children(Text(h, {text: session.endpoint})),
		Cell(h, SESSION.action).children(endButton(h, screen, session, 'End'))
	)
}

// A person: the row opens their detail; a request is answered and a member removed from the row or the detail.
function personRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	return TableRow(h, {busy: Option.contains(screen.answering, person.id), key: person.id}).children(
		Cell(h, PERSON.name, {name: true}).children(
			Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
			rowLink(h, screen, Pane.cases.Person.make({id: person.id})).children(person.name),
			Meta(h, person.role === 'Admin' ? `${person.source} · Admin` : person.source)
		),
		Cell(h, PERSON.seen).children(person.age),
		Cell(h, PERSON.action).children(personActions(h, screen, person, {compact: true}))
	)
}

function peopleGroup(h: WebHost, screen: ListedScreen, title: string, people: readonly AuthRow[]) {
	return (
		Array.isReadonlyArrayNonEmpty(people) &&
		TableGroup(h, {
			count: people.length,
			key: title,
			rows: Array.map(people, person => personRow(h, screen, person)),
			title
		})
	)
}

// The open page's table: this person's browser sessions, under the requests waiting for an admin; everyone with access; or the AI keys.
export function sectionTable(h: WebHost, screen: ListedScreen) {
	if (screen.section === 'keys') return keysTable(h, screen, pane => rowLink(h, screen, pane))
	if (screen.section === 'people') {
		return Table(h, {
			columns: [PERSON.name, PERSON.seen, PERSON.action],
			groups: [peopleGroup(h, screen, 'Requests', screen.waiting), peopleGroup(h, screen, 'Members', screen.members)],
			key: 'people',
			label: 'People'
		})
	}
	const rows = Option.match(screen.home.board, {onNone: Array.empty<BoardRow>, onSome: Struct.get('rows')})
	// An admin answers a request from the landing: its row opens the person beside the sessions.
	if (Array.isReadonlyArrayNonEmpty(screen.waiting)) {
		return Table(h, {
			columns: [SESSION.name, SESSION.endpoint, SESSION.action],
			groups: [
				peopleGroup(h, screen, 'Requests', screen.waiting),
				Array.isReadonlyArrayNonEmpty(rows) &&
					TableGroup(h, {
						count: rows.length,
						key: 'sessions',
						rows: Array.map(rows, session => sessionRow(h, screen, session)),
						title: 'Sessions'
					})
			],
			headless: true,
			key: 'sessions',
			label: 'Sessions'
		})
	}
	if (Array.isReadonlyArrayEmpty(rows)) return Empty(h, {symbol: 'globe', title: NO_SESSIONS.title})
	return Table(h, {
		columns: [SESSION.name, SESSION.endpoint, SESSION.action],
		key: 'sessions',
		label: 'Sessions',
		rows: Array.map(rows, session => sessionRow(h, screen, session))
	})
}

// A session's last 24 hours: accepted requests above the line, refused ones below it.
function activity(h: WebHost, screen: ListedScreen, session: BoardRow) {
	const history = Option.getOrUndefined(screen.home.activity)
	if (Predicate.isUndefined(history)) return undefined
	const bars = sessionBars(session, colors.muted, colors.error)
	return Block(h, {key: 'activity', label: 'Activity'}).children(
		BlockLabel(h, {label: 'Activity · 24 h'}),
		history.chart
			? [
					Key(h, [
						{color: colors.muted, label: 'Allowed'},
						{color: colors.error, label: 'Denied'}
					]),
					Bars(h, {
						down: bars.down,
						height: '64px',
						label: history.label,
						slots: session.counts.length,
						ticks: [
							{label: ACTIVITY_TICKS[0], x: 0},
							{label: ACTIVITY_TICKS[1], x: Number.decrement(session.counts.length)}
						],
						up: bars.up
					})
				]
			: Meta(h, history.label)
	)
}

function sessionDetail(h: WebHost, screen: ListedScreen, session: BoardRow) {
	const days = session.daysLeft === 1 ? 'day' : 'days'
	return {
		content: () => [
			activity(h, screen, session),
			Block(h, {key: 'facts', label: 'Details'}).children(
				Facts(h, 'facts', [
					{label: 'Browser', value: session.browser},
					{label: 'Device', value: session.device},
					{label: 'Address', value: session.endpoint},
					{label: session.time.label, value: session.time.value},
					{
						label: 'Ends',
						value: session.current
							? 'When you sign out'
							: `${inZone(session.endsAt, 'day')} · in ${session.daysLeft} ${days}`
					}
				])
			)
		],
		controls: endButton(h, screen, session, 'End session'),
		lead: Option.match(browserMark(session.browser), {
			onNone: () => Mark(h, {symbol: 'globe'}),
			onSome: source => Mark(h, {plain: true, source})
		}),
		read: READY,
		title: session.title
	} satisfies PaneOptions<never>
}

// Nothing open, or the open item is gone: the column says so once its read has landed.
function nothing(screen: ListedScreen, options: {readonly open: boolean}) {
	const read = screen.home.sectionReads[screen.section]
	return {
		content: Function.constUndefined,
		read: options.open && PaneRead.is('Ready')(read) ? PaneRead.Failed({message: 'Not found', retry: false}) : read,
		title: ''
	} satisfies PaneOptions<never>
}

// The open row's item beside the list, with its actions in its bar.
export function detail(h: WebHost, screen: ListedScreen): PaneOptions<never> {
	return Option.match(screen.pane, {
		onNone: () => nothing(screen, {open: false}),
		onSome: Pane.match({
			Key: found =>
				pipe(
					screen.keys.rows,
					Array.findFirst(row => row.provider === found.provider),
					Option.match({onNone: () => nothing(screen, {open: true}), onSome: row => keyDetail(h, screen, row)})
				),
			Person: found =>
				pipe(
					screen.people,
					Array.findFirst(person => person.id === found.id),
					Option.match({
						onNone: () => nothing(screen, {open: true}),
						onSome: person =>
							({
								content: () =>
									Block(h, {key: 'facts', label: 'Details'}).children(
										Facts(h, 'facts', [
											{label: 'Account', value: person.handle},
											{label: 'Sign-in', value: person.source},
											{label: 'Role', value: person.role},
											{label: person.waiting ? 'Asked' : 'Active', value: person.age}
										])
									),
								controls: personActions(h, screen, person, {compact: false}),
								lead: Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
								read: READY,
								title: person.name
							}) satisfies PaneOptions<never>
					})
				),
			Session: found =>
				pipe(
					screen.home.board,
					Option.flatMap(board => Array.findFirst(board.rows, row => row.id === found.id)),
					Option.match({
						onNone: () => nothing(screen, {open: true}),
						onSome: session => sessionDetail(h, screen, session)
					})
				)
		})
	})
}

// Folded, Back returns from the open item to the list it was opened from.
export function back(screen: ListedScreen) {
	return Option.map(
		screen.pane,
		() =>
			({
				href: screen.paneBack,
				label: SECTION_TITLES[screen.section],
				press: screen.close,
				symbol: SYMBOLS[screen.section]
			}) satisfies BackOptions
	)
}
