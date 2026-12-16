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

import {NO_SESSIONS, SECTION_TITLES, axisLabels, sections, sessionName} from './screen.ts'
import type {Board, BoardRow} from './screen.ts'

import {keyRows} from '#ai-proxy/web.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {answerId} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {endId} from '#sessions/screen.ts'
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

function activity(h: WebHost, board: Board, session: BoardRow) {
	if (!board.hasActivity) return Row.Value(h, {text: session.time.short})
	const allowed = Array.reduce(session.counts, 1, (peak, count) => Number.max(peak, count.allowed))
	const denied = Array.reduce(session.counts, 1, (peak, count) => Number.max(peak, count.denied))
	const totals = Array.reduce(session.counts, {allowed: 0, denied: 0}, (sum, count) => ({
		allowed: sum.allowed + count.allowed,
		denied: sum.denied + count.denied
	}))
	return h.span
		.class('gateway-activity')
		.attrs({'aria-label': `Last hour, ${totals.allowed} allowed, ${totals.denied} denied`, role: 'img'})
		.children(
			Array.map(session.counts, (count, index) =>
				h.span
					.key(`${index}`)
					.attr(
						'title',
						`${momentLabel(board, REQUEST_WINDOW, index)} · ${count.allowed} allowed, ${count.denied} denied`
					)
					.children(
						count.allowed > 0 && h.i.style({height: `${(count.allowed / allowed) * 13}px`}),
						count.denied > 0 && h.b.style({height: `${(count.denied / denied) * 6}px`})
					)
			)
		)
}

function sessionRow(h: WebHost, screen: ListedScreen, board: Board, session: BoardRow) {
	const pending = HashSet.has(screen.endPending, session.id)
	const label = `${sessionName(session)} · ${session.address} · ${session.time.spoken}`
	const marks = h.span
		.class('gateway-marks')
		.attrs({'aria-label': label, role: 'img', title: label})
		.children(
			Icon(h, deviceSymbol(session.device), 14),
			Option.match(browserMark(session.browser), {
				onNone: () => Icon(h, 'globe', 14),
				onSome: src => h.img.attrs({alt: '', height: '14', src, width: '14'})
			})
		)
	const endpoint = session.current
		? h.span.attr('title', 'This browser').children(session.endpoint)
		: screen
				.chooseSession(
					h.button
						.attrs({
							'aria-label': `End ${sessionName(session)} session on ${session.endpoint}`,
							title: 'End session',
							type: 'button'
						})
						.disabled(pending || !screen.canEndSession),
					'click',
					() => Option.some(endId('list', session.id))
				)
				.children(session.endpoint)
	return Row.Root(h, {busy: pending, key: session.id})
		.class('gateway-session')
		.children(marks, endpoint, activity(h, board, session))
}

function personRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	const check = h.span.class('gateway-circle').children(Icon(h, 'checkmark', 10))
	function action(act: PersonAct) {
		const label = `${ACTS[act].label} ${person.handle}`
		return screen
			.choose(Row.Action(h, {disabled}).attrs({'aria-label': label, 'data-act': act, title: label}), 'click', () =>
				Option.some(answerId(act, person.id))
			)
			.children(
				act === 'deny' ? h.span.class('gateway-circle').children(Icon(h, 'xmark', 10)) : check,
				act === 'remove' && Icon(h, 'trash', 14)
			)
	}
	const admitted = person.role === 'Member' ? action('remove') : h.span.attr('title', 'Admin').children(check)
	return Row.Root(h, {busy: Option.contains(screen.answering, person.id), key: person.id})
		.class('gateway-person')
		.children(
			Row.Content(h).children(
				Row.Avatar(h, person.mark),
				Row.Title(h, {text: person.handle}),
				Row.Value(h, {text: person.age})
			),
			h.span.class('gateway-decisions').children(person.waiting ? [action('deny'), action('approve')] : admitted)
		)
}

export function detail(h: WebHost, screen: ListedScreen) {
	const rows = h.div
		.class('gateway-rows')
		.key(screen.section)
		.attrs({'aria-label': SECTION_TITLES[screen.section], role: 'list'})
	if (screen.section === 'keys') return rows.children(keyRows(h, screen))
	if (screen.section === 'people') {
		return rows.children(Array.map([...screen.waiting, ...screen.members], person => personRow(h, screen, person)))
	}
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(board) || Array.isReadonlyArrayEmpty(board.rows)) {
		return h.p.class('split-state').children(NO_SESSIONS.title)
	}
	return [
		rows.children(Array.map(board.rows, session => sessionRow(h, screen, board, session))),
		board.hasActivity &&
			h.div.class('gateway-axis').children(Array.map(axisLabels(board), label => h.span.key(label).children(label)))
	]
}
