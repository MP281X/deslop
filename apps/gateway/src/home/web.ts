import {Array, HashSet, Number, Option, Predicate} from 'effect'

import {browserMark} from '@deslop/components/marks'
import {colors} from '@deslop/components/tokens'
import {Bars, Key} from '@deslop/components/web/chart'
import {Button, IconButton} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {NavPage} from '@deslop/components/web/shell'
import {Avatar, Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowMore, RowToggle, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {GatewayRoute} from '#reads'

import {ACTIVITY_TICKS, NO_SESSIONS, SECTION_TITLES, sessionBars, sections} from './screen.ts'
import type {BoardRow} from './screen.ts'

import {keysTable} from '#ai-proxy/web.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {answerId} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'

const SYMBOLS = {keys: 'key', people: 'person.crop.circle', sessions: 'laptopcomputer'} as const

const SESSION = {
	action: {end: true, label: '', width: 'max-content'},
	endpoint: {label: 'Address', optional: true, width: 'minmax(0, 200px)'},
	name: {label: 'Session', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const PERSON = {
	action: {end: true, label: '', width: 'max-content'},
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

// A session's last 24 hours: accepted requests above the line, refused ones below it.
function activity(h: WebHost, screen: ListedScreen, session: BoardRow) {
	const history = Option.getOrUndefined(screen.home.activity)
	if (Predicate.isUndefined(history)) return undefined
	if (!history.chart) return Meta(h, history.label)
	const bars = sessionBars(session, colors.muted, colors.error)
	return [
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
}

// A browser session: the row opens its activity in place, and any but this one ends from its own button.
function sessionRow(h: WebHost, screen: ListedScreen, session: BoardRow) {
	const pending = HashSet.has(screen.endPending, session.id)
	const expanded = Option.contains(screen.expanded, session.id)
	return [
		TableRow(h, {busy: pending, key: session.id}).children(
			Cell(h, SESSION.name, {name: true}).children(
				Option.match(browserMark(session.browser), {
					onNone: () => Mark(h, {symbol: 'globe'}),
					onSome: source => Mark(h, {plain: true, source})
				}),
				screen
					.toggleActivity(
						RowToggle(h, {label: `${session.activityLabel}, ${expanded ? 'Hide' : 'Show'} activity`, open: expanded}),
						'click',
						session.id
					)
					.children(session.title),
				Meta(h, session.subtitle)
			),
			Cell(h, SESSION.endpoint).children(Text(h, {text: session.endpoint})),
			Cell(h, SESSION.action).children(
				!session.current &&
					screen
						.askEndSession(
							Button(h, {disabled: pending || !screen.canEndSession}).attr('aria-label', session.endLabel),
							'click',
							session.id
						)
						.children('End')
			)
		),
		expanded && RowMore(h, `${session.id}:activity`).children(activity(h, screen, session))
	]
}

function personRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	function action(act: PersonAct) {
		const label = `${ACTS[act].label} ${person.handle}`
		function choose(el: ReturnType<typeof Button<never>>) {
			return screen.choose(el, 'click', () => Option.some(answerId(act, person.id)))
		}
		// Removing a member asks first; a request's answer is its own label.
		return act === 'remove'
			? choose(IconButton(h, {danger: true, disabled, label, symbol: ACTS[act].symbol}))
			: choose(Button(h, {disabled}).attrs({'aria-label': label, title: label})).children(ACTS[act].label)
	}
	return TableRow(h, {busy: Option.contains(screen.answering, person.id), key: person.id}).children(
		Cell(h, PERSON.name, {name: true}).children(
			Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
			Text(h, {text: person.name}),
			Meta(h, person.role === 'Admin' ? `${person.source} · Admin` : person.source)
		),
		Cell(h, PERSON.seen).children(person.age),
		Cell(h, PERSON.action).children(
			person.waiting ? [action('deny'), action('approve')] : person.role === 'Member' && action('remove')
		)
	)
}

// The open page's table: this person's browser sessions, everyone with access, or the AI keys.
export function sectionTable(h: WebHost, screen: ListedScreen) {
	if (screen.section === 'keys') return keysTable(h, screen)
	if (screen.section === 'people') {
		function group(title: string, people: readonly AuthRow[]) {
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
		return Table(h, {
			columns: [PERSON.name, PERSON.seen, PERSON.action],
			groups: [group('Requests', screen.waiting), group('Members', screen.members)],
			key: 'people',
			label: 'People'
		})
	}
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(board) || Array.isReadonlyArrayEmpty(board.rows)) {
		return Empty(h, {symbol: 'globe', title: NO_SESSIONS.title})
	}
	return Table(h, {
		columns: [SESSION.name, SESSION.endpoint, SESSION.action],
		key: 'sessions',
		label: 'Sessions',
		rows: Array.flatMap(board.rows, session => sessionRow(h, screen, session))
	})
}
