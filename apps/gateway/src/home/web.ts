import {Array, HashSet, Number, Option, Predicate} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {browserMark} from '@deslop/components/marks'
import {Icon} from '@deslop/components/web'
import '@deslop/components/web/gateway.css'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {GatewayRoute, REQUEST_WINDOW} from '#reads'

import {ACTIVITY_TICKS, NO_SESSIONS, SECTION_TITLES, sections} from './screen.ts'
import type {Board, BoardRow} from './screen.ts'

import {keyRows} from '#ai-proxy/web.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {answerId} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {deviceSymbol} from '#sessions/shared.ts'

export function home(h: WebHost, screen: ListedScreen) {
	return h.nav
		.class('gateway-nav')
		.attr('aria-label', 'Gateway')
		.children(
			Array.map(sections({admin: screen.kind === 'directory'}), section => {
				const target = {
					href: GatewayRoute.Home.href({search: {section: Option.some(section)}}),
					open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, section)
				}
				const symbol = {keys: 'key', people: 'person.crop.circle', sessions: 'iphone'} as const
				return Row.Root(h, {key: section}).children(
					Row.Content(h, {current: screen.section === section, target}).children(
						Icon(h, symbol[section], 14),
						Row.Title(h, {text: SECTION_TITLES[section]}),
						section === 'people' &&
							Array.isReadonlyArrayNonEmpty(screen.waiting) &&
							Row.Value(h, {text: `${screen.waiting.length}`, tone: 'warning'})
					)
				)
			})
		)
}

function activity(h: WebHost, screen: ListedScreen, board: Board, session: BoardRow) {
	const history = Option.getOrUndefined(screen.home.activity)
	if (Predicate.isUndefined(history)) return undefined
	const block = h.div.class('gateway-activity')
	const origin = h.span.class('gateway-origin').children(Icon(h, deviceSymbol(session.device), 14), session.endpoint)
	if (!history.chart) return block.children(origin, h.span.children(history.label))
	const allowed = Array.reduce(session.counts, 1, (peak, count) => Number.max(peak, count.allowed))
	const denied = Array.reduce(session.counts, 1, (peak, count) => Number.max(peak, count.denied))
	return block.children(
		origin,
		h.div.class('gateway-axis').children(Array.map(ACTIVITY_TICKS, label => h.span.key(label).children(label))),
		h.div
			.class('gateway-plot')
			.attrs({'aria-label': history.label, role: 'img'})
			.children(
				Array.map(session.counts, (count, index) =>
					h.span
						.key(`${index}`)
						.attr(
							'title',
							`${momentLabel(board, REQUEST_WINDOW, index)} · ${count.allowed} allowed, ${count.denied} denied`
						)
						.children(
							count.allowed > 0 && h.i.style({height: `${(count.allowed / allowed) * 36}px`}),
							count.denied > 0 && h.b.style({height: `${(count.denied / denied) * 16}px`})
						)
				)
			)
	)
}

function sessionRow(h: WebHost, screen: ListedScreen, board: Board, session: BoardRow) {
	const pending = HashSet.has(screen.endPending, session.id)
	const expanded = Option.contains(screen.expanded, session.id)
	const open = screen
		.toggleActivity(
			h.button
				.class('design-row-content')
				.attrs({
					'aria-expanded': expanded ? 'true' : 'false',
					'aria-label': `${session.activityLabel}, ${expanded ? 'Hide' : 'Show'} activity`,
					type: 'button'
				}),
			'click',
			session.id
		)
		.children(
			Option.match(browserMark(session.browser), {
				onNone: () => Icon(h, 'globe', 20),
				onSome: src => h.img.attrs({alt: '', height: '20', src, width: '20'})
			}),
			Row.Labels(h).children(Row.Title(h, {text: session.title}), Row.Line(h).children(session.subtitle)),
			session.current && h.span.class('gateway-current').children(Icon(h, 'checkmark', 10))
		)
	return Row.Root(h, {busy: pending, key: session.id})
		.class('gateway-session')
		.children(
			open,
			!session.current &&
				screen
					.askEndSession(
						Row.Action(h, {disabled: pending || !screen.canEndSession}).attr('aria-label', session.endLabel),
						'click',
						session.id
					)
					.children('End'),
			expanded && activity(h, screen, board, session)
		)
}

function personRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	function action(act: PersonAct) {
		const label = `${ACTS[act].label} ${person.handle}`
		return screen
			.choose(Row.Action(h, {disabled}).attrs({'aria-label': label, 'data-act': act, title: label}), 'click', () =>
				Option.some(answerId(act, person.id))
			)
			.children(Icon(h, ACTS[act].symbol, 14))
	}
	return Row.Root(h, {busy: Option.contains(screen.answering, person.id), key: person.id})
		.class('gateway-person')
		.children(
			Row.Content(h)
				.attr('title', person.age)
				.children(
					Row.Avatar(h, person.mark),
					Row.Labels(h).children(
						Row.Title(h, {text: person.name}),
						Row.Line(h).children(person.source, person.role === 'Admin' && ' · Admin')
					)
				),
			person.waiting
				? h.span.class('gateway-decisions').children(action('deny'), action('approve'))
				: person.role === 'Member' && action('remove')
		)
}

export function detail(h: WebHost, screen: ListedScreen) {
	function rows(label: string) {
		return h.div.class('gateway-rows').key(label).attrs({'aria-label': label, role: 'list'})
	}
	if (screen.section === 'keys') return rows(SECTION_TITLES.keys).children(keyRows(h, screen))
	if (screen.section === 'people') {
		function group(label: string, people: readonly AuthRow[]) {
			return (
				Array.isReadonlyArrayNonEmpty(people) &&
				h.section
					.key(label)
					.class('gateway-group')
					.children(
						h.h3.children(label),
						rows(label).children(Array.map(people, person => personRow(h, screen, person)))
					)
			)
		}
		return [group('Requests', screen.waiting), group('Members', screen.members)]
	}
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(board) || Array.isReadonlyArrayEmpty(board.rows)) {
		return h.p.class('split-state').children(NO_SESSIONS.title)
	}
	return rows(SECTION_TITLES.sessions).children(Array.map(board.rows, session => sessionRow(h, screen, board, session)))
}
