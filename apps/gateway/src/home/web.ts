import {Array, Function, Number, Option, Predicate, Struct, pipe} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {NOT_FOUND, countFormat, countOf, inZone, rangeLabel} from '@deslop/components/format'
import {browserMark} from '@deslop/components/marks'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Bars, Key} from '@deslop/components/web/chart'
import {Button, IconButton} from '@deslop/components/web/controls'
import type {ButtonVariant} from '@deslop/components/web/controls'
import {Block, BlockLabel, Facts} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {BackOptions, HomeOptions, NavPage, PaneOptions} from '@deslop/components/web/shell'
import {Avatar, Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {GatewayRoute} from '#reads'
import type {GatewaySection} from '#reads'

import {
	ACTIVITY_TICKS,
	NO_SESSIONS,
	PEOPLE_GROUPS,
	Pane,
	SECTION_SYMBOLS,
	SECTION_TITLES,
	paneId,
	sessionBars,
	sections
} from './screen.ts'
import type {BoardRow} from './screen.ts'

import {keyDetail, keysTable} from '#ai-proxy/web.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {answerId, personLine} from '#people/screen.ts'
import type {PersonRow} from '#people/screen.ts'
import {END_WORDS} from '#sessions/shared.ts'
import {usageTable} from '#usage/web.ts'

const VARIANTS = {approve: 'primary', deny: 'danger', remove: 'danger'} as const satisfies Record<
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

// Gateway's own pages in the sidebar under its mark, which opens the landing, My sessions; People counts the sign-ins waiting for an answer.
export function sidebar(screen: ListedScreen) {
	return {
		home: {
			// The landing keeps its own row, which says it is current.
			current: false,
			href: GatewayRoute.Home.href({search: {}}),
			press: (el, event) => screen.directory.open(el, event, 'sessions')
		},
		pages: Array.map(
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
					symbol: Option.some(SECTION_SYMBOLS[section])
				}) satisfies NavPage
		)
	} satisfies {readonly home: HomeOptions; readonly pages: readonly NavPage[]}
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
	return (
		!session.current &&
		screen
			.askEndSession(
				Button(h, {disabled: !screen.canEndSession, variant: 'danger'}).attr('aria-label', session.endLabel),
				'click',
				session.id
			)
			.children(label)
	)
}

// Approving or denying answers a request at once; removing a member asks first.
function personAction(
	h: WebHost,
	screen: ListedScreen,
	person: PersonRow,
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

function personActions(h: WebHost, screen: ListedScreen, person: PersonRow, options: {readonly compact: boolean}) {
	if (person.waiting) {
		return [personAction(h, screen, person, 'deny', options), personAction(h, screen, person, 'approve', options)]
	}
	return person.role === 'Member' && personAction(h, screen, person, 'remove', options)
}

function peopleGroup(
	h: WebHost,
	title: string,
	people: readonly PersonRow[],
	options: {readonly screen?: ListedScreen}
) {
	const screen = options.screen
	return (
		Array.isReadonlyArrayNonEmpty(people) &&
		TableGroup(h, {
			count: people.length,
			key: title,
			// A person: the row opens their detail; a request is answered and a member removed from the row or the detail.
			rows: Array.map(people, person =>
				TableRow(h, {
					busy: Predicate.isNotUndefined(screen) && Option.contains(screen.answering, person.id),
					key: person.id
				}).children(
					Cell(h, PERSON.name, {name: true}).children(
						Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
						Predicate.isUndefined(screen)
							? Text(h, {text: person.name})
							: rowLink(h, screen, Pane.cases.Person.make({id: person.id})).children(person.name),
						Meta(h, personLine(person))
					),
					Cell(h, PERSON.seen).children(person.age),
					Cell(h, PERSON.action).children(
						Predicate.isNotUndefined(screen) && personActions(h, screen, person, {compact: true})
					)
				)
			),
			title
		})
	)
}

// The sign-ins waiting, then everyone with access. On the page a row opens the person and answers from its own buttons; an MCP view passes the groups alone and draws them read-only.
export function peopleTable(
	h: WebHost,
	people: {readonly members: readonly PersonRow[]; readonly waiting: readonly PersonRow[]},
	options: {readonly screen?: ListedScreen} = {}
) {
	return Table(h, {
		columns: [PERSON.name, PERSON.seen, PERSON.action],
		groups: [
			peopleGroup(h, PEOPLE_GROUPS.waiting, people.waiting, options),
			peopleGroup(h, PEOPLE_GROUPS.members, people.members, options)
		],
		key: 'people',
		label: 'People'
	})
}

// The open page's table: this person's browser sessions; the sign-ins waiting, then everyone with access; the AI keys; or the AI spend.
export function sectionTable(h: WebHost, screen: ListedScreen) {
	if (screen.section === 'keys') {
		return keysTable(h, screen.keys.rows, {link: pane => rowLink(h, screen, pane), screen})
	}
	if (screen.section === 'usage') return usageTable(h, screen)
	if (screen.section === 'people') return peopleTable(h, screen, {screen})
	const rows = Option.match(screen.home.board, {onNone: Array.empty<BoardRow>, onSome: Struct.get('rows')})
	if (Array.isReadonlyArrayEmpty(rows)) return Empty(h, {symbol: 'globe', title: NO_SESSIONS})
	return Table(h, {
		columns: [SESSION.name, SESSION.endpoint, SESSION.action],
		headless: true,
		key: 'sessions',
		label: 'Sessions',
		// A browser session: the row opens its detail and ends from its own button.
		rows: Array.map(rows, session =>
			TableRow(h, {key: session.id}).children(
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
				Cell(h, SESSION.action).children(endButton(h, screen, session, END_WORDS.action))
			)
		)
	})
}

// A session's last 24 hours: accepted requests above the line, refused ones below it.
function activity(h: WebHost, screen: ListedScreen, session: BoardRow) {
	const history = Option.getOrUndefined(screen.home.activity)
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(history) || Predicate.isUndefined(board)) return undefined
	const bars = sessionBars(session, colors.muted, colors.error)
	return Block(h, {key: 'activity', label: 'Activity'}).children(
		BlockLabel(h, {label: `Activity · ${rangeLabel('24h')}`}),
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
						readouts: Array.map(
							session.counts,
							(count, index) =>
								`${momentLabel(board, screen.home.range, index)} · ${countFormat.format(count.allowed)} allowed, ${countFormat.format(count.denied)} denied`
						),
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
	const ends = session.current
		? 'When you sign out'
		: `${inZone(session.endsAt, 'day')} · in ${countOf(session.daysLeft, 'day', 'days')}`
	return {
		content: () => [
			activity(h, screen, session),
			Block(h, {key: 'facts', label: 'Details'}).children(
				Facts(h, 'facts', [
					{label: 'Browser', value: session.browser},
					{label: 'Device', value: session.device},
					{label: 'Address', value: session.endpoint},
					{label: session.time.label, value: session.time.value},
					{label: 'Ends', value: ends}
				])
			)
		],
		controls: endButton(h, screen, session, END_WORDS.confirm),
		lead: Option.match(browserMark(session.browser), {
			onNone: () => Mark(h, {symbol: 'globe'}),
			onSome: source => Mark(h, {plain: true, source})
		}),
		read: READY,
		title: session.title
	} satisfies PaneOptions<never>
}

// Nothing open, or the open item is not in its read: gone once that live read has landed, a quiet state rather than a failure, else still loading, whichever list is showing.
function nothing(h: WebHost, screen: ListedScreen, open: Option.Option<GatewaySection>) {
	// Only an admin reads people, so a member's open person is gone at once.
	const gone = Option.exists(
		open,
		section => screen.home.settled[section] || (section === 'people' && screen.kind === 'sessions')
	)
	return {
		content: gone ? () => Empty(h, {symbol: 'doc.text', title: NOT_FOUND}) : Function.constUndefined,
		read: Option.match(open, {
			onNone: () => screen.home.sectionReads[screen.section],
			onSome: section => {
				const read = screen.home.sectionReads[section]
				if (gone) return READY
				return PaneRead.is('Ready')(read) ? LOADING : read
			}
		}),
		title: ''
	} satisfies PaneOptions<never>
}

// The open row's item beside the list, with its actions in its bar.
export function detail(h: WebHost, screen: ListedScreen): PaneOptions<never> {
	return Option.match(screen.pane, {
		onNone: () => nothing(h, screen, Option.none()),
		onSome: Pane.match({
			Key: found =>
				pipe(
					screen.keys.rows,
					Array.findFirst(row => row.provider === found.provider),
					Option.match({
						onNone: () => nothing(h, screen, Option.some('keys')),
						onSome: row => keyDetail(h, screen, row)
					})
				),
			Person: found =>
				pipe(
					screen.people,
					Array.findFirst(person => person.id === found.id),
					Option.match({
						onNone: () => nothing(h, screen, Option.some('people')),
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
						onNone: () => nothing(h, screen, Option.some('sessions')),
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
				symbol: SECTION_SYMBOLS[screen.section]
			}) satisfies BackOptions
	)
}
