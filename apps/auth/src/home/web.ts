import {Number, Array, Filter, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import '@deslop/components/web/auth.css'
import {compactCountFormat, countFormat} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {colors} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {Icon} from '@deslop/components/web'
import {kpiStrip} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {chartCell, headerActions, list} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {authHidden} from '@deslop/components/web/styles/auth'

import {AuthRoute} from '#reads'

import {
	DENIED_COLOR,
	NO_SESSIONS,
	Pane,
	countOver,
	deniedLabel,
	detailRead,
	indexOf,
	itemRead,
	paneId,
	sessionBars,
	sessionLine,
	sessionName,
	spanOf,
	totalOf
} from './screen.ts'
import type {Board, BoardRow, Count} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {answerId} from '#people/screen.ts'
import type {AnswerName, AuthRow} from '#people/screen.ts'
import {personPage} from '#people/web.ts'
import {endId} from '#sessions/screen.ts'
import {deviceSymbol} from '#sessions/shared.ts'
import {endAction} from '#sessions/web.ts'

// A waiting person's answers on their row, Deny first so Approve sits under the thumb.
const ANSWERS = [
	{label: 'Deny', name: 'deny', symbol: 'xmark'},
	{label: 'Approve', name: 'approve', symbol: 'checkmark'}
] as const satisfies readonly {readonly label: string; readonly name: AnswerName; readonly symbol: SymbolName}[]

// What both columns draw from: the board of the viewer's own sessions over the range, and the other people.
export type Directory = {readonly board: Option.Option<Board>; readonly people: readonly AuthRow[]}

type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

function colorOf(index: number) {
	return `light-dark(${systemColor('light', index)}, ${systemColor('dark', index)})`
}

// The list's address, the range kept: where Back leads.
export function listHref(screen: ListedScreen) {
	return AuthRoute.Home.href({search: {range: Option.some(screen.home.range)}})
}

// Where a person's or session's row leads, and whether it is the one the detail shows.
function opening(screen: ListedScreen, pane: Pane) {
	const id = paneId(pane)
	return {
		active: Option.isSome(screen.directory.selected) && Option.exists(screen.shown, found => paneId(found) === id),
		id,
		link: {
			href: AuthRoute.Home.href({
				search: {
					range: Option.some(screen.home.range),
					...Pane.match(pane, {
						Person: found => ({person: Option.some(found.id)}),
						Session: found => ({session: Option.some(found.id)})
					})
				}
			}),
			open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
		}
	}
}

// Bars over the board's slots under round gridlines, time along the foot; a tap or the arrow keys choose a slot, and a second tap on it the whole range again.
function boardChart(
	board: Board,
	screen: ListedScreen,
	picked: Picked,
	options: {
		readonly counts: readonly Count[]
		readonly down: readonly MirrorBar[]
		readonly height: MirrorOptions['height']
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = Option.getOrElse(picked.at, () => Number.decrement(board.slots))
	const count = options.counts[index]
	return {
		down: options.down,
		grid: value => compactCountFormat.format(value),
		height: options.height,
		label: `${options.label}, last ${screen.home.range}`,
		moment: {
			index,
			text: `${momentLabel(board, screen.home.range, index)}, ${count?.allowed ?? 0} allowed, ${count?.denied ?? 0} denied`
		},
		picked: Option.getOrUndefined(picked.at),
		slots: board.slots,
		ticks: ticksOf(board, screen.home.range),
		up: options.up,
		...(Predicate.isNotUndefined(picked.watch) && {watch: picked.watch})
	} satisfies MirrorOptions
}

// A group's heading: its name, and what its rows' trailing column holds.
function group(h: WebHost, key: string, title: string, column: string, rows: View.Input<never>) {
	return h.div
		.key(key)
		.class('split-section auth-group')
		.children(
			h.h2.children(h.span.children(title), h.span.class('auth-column').children(column)),
			h.div.attr('role', 'list').children(rows)
		)
}

// A person waiting to join, first: their face and name over their handle and how long ago they asked, and Deny and Approve beside them. Deny asks first; while an answer is on its way the row waits in place.
function requestRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const place = opening(screen, Pane.cases.Person.make({id: person.item.id}))
	const pending = Option.contains(screen.answering, person.item.id)
	const disabled = Option.isSome(screen.answering)
	return Row.Root(h, {busy: pending, key: place.id})
		.class('auth-row auth-request')
		.children(
			Row.Content(h, {current: place.active, target: place.link})
				.class('auth-row-content')
				.children(
					Row.Avatar(h, person.mark).class('auth-avatar'),
					Row.Labels(h).children(
						Row.Title(h, {text: person.item.title}).class('auth-title'),
						Option.getOrUndefined(Option.map(person.asked, line => Row.Line(h).class('auth-line').children(line)))
					)
				),
			screen.kind === 'directory' &&
				Option.isSome(screen.deny) &&
				h.div
					.class('auth-answers')
					.attrs({'aria-label': 'Answer', role: 'group'})
					.children(
						Array.map(ANSWERS, answer =>
							screen.toolbar
								.choose(
									h.button
										.key(answer.name)
										.class('auth-answer')
										.attrs({
											'aria-label': `${answer.label} ${person.item.title}`,
											'data-answer': answer.name,
											title: answer.label,
											type: 'button'
										})
										.disabled(disabled),
									'click',
									() => (disabled ? Option.none() : Option.some(answerId(answer.name, person.item.id)))
								)
								.children(Icon(h, answer.symbol, 18))
						)
					)
		)
}

// A session's row: its device, its browser and device over where it is from, the refused among its requests, and how many it sent over the range. This browser is marked live; any other ends from its row by the red trash, after the same question as its page.
function sessionRow(h: WebHost, screen: ListedScreen, board: Board, session: BoardRow) {
	const sent = countOver(session.counts, spanOf(board, Option.none()))
	const place = opening(screen, Pane.cases.Session.make({id: session.id}))
	const pending = HashSet.has(screen.endPending, session.id)
	const name = sessionName(session)
	return Row.Root(h, {busy: pending, key: place.id})
		.class('auth-row auth-session')
		.children(
			Row.Content(h, {current: place.active, target: place.link})
				.class('auth-row-content')
				.children(
					h.span.class('auth-glyph').children(Icon(h, deviceSymbol(session.device), 18)),
					Row.Labels(h)
						.class('auth-labels')
						.children(
							Row.Title(h, {text: name}).class('auth-title'),
							Row.Line(h).class('auth-line').children(sessionLine(session))
						),
					sent.denied > 0 &&
						h.span
							.class('auth-denied')
							.children(
								Icon(h, 'xmark.octagon', 14),
								h.span.attr('aria-hidden', 'true').children(countFormat.format(sent.denied)),
								h.span.class('auth-hidden').style(authHidden).children(deniedLabel(sent))
							),
					Row.Value(h, {text: countFormat.format(totalOf(sent))}).class('auth-value')
				),
			session.current
				? h.span.class('auth-live').attrs({'aria-label': 'This browser', role: 'img', title: 'This browser'})
				: screen
						.chooseSession(
							h.button
								.class('auth-end')
								.attrs({'aria-label': `End ${name}`, title: 'End session', type: 'button'})
								.disabled(pending),
							'click',
							() => (pending ? Option.none() : Option.some(endId('list', session.id)))
						)
						.children(Icon(h, 'trash', 18))
		)
}

// The list: who is waiting for an answer, then every browser session with what it sent over the range, then every other person with when they joined.
export function home(h: WebHost, screen: ListedScreen, directory: Directory) {
	const [members, waiting] = Array.partition(
		directory.people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	return list(h, {
		key: 'home',
		rows: [
			Array.isReadonlyArrayNonEmpty(waiting) &&
				h.div
					.key('answer')
					.class('split-section auth-group')
					.children(
						h.h2.children(h.span.children('Access requests')),
						h.div
							.attrs({'aria-label': 'Requests', role: 'list'})
							.children(Array.map(waiting, person => requestRow(h, screen, person)))
					),
			// An answered read with no sessions says so here, since the detail that also explains it is hidden when folded.
			...Option.toArray(
				Option.map(directory.board, board =>
					group(
						h,
						'sessions',
						'Sessions',
						'Requests',
						Array.isReadonlyArrayNonEmpty(board.rows)
							? Array.map(board.rows, session => sessionRow(h, screen, board, session))
							: Row.Root(h, {key: 'no-sessions'})
									.class('auth-row')
									.children(
										Row.Content(h)
											.class('auth-row-content')
											.children(
												Row.Labels(h).children(
													Row.Title(h, {text: NO_SESSIONS.title, wrap: true}).class('auth-title'),
													Row.Line(h, {wrap: true}).class('auth-line').children(NO_SESSIONS.cause)
												)
											)
									)
					)
				)
			),
			Array.isReadonlyArrayNonEmpty(members) &&
				group(
					h,
					'people',
					'People',
					'Joined',
					// A member's row: their face and name, and the day they joined.
					Array.map(members, person => {
						const place = opening(screen, Pane.cases.Person.make({id: person.item.id}))
						return Row.Root(h, {key: place.id})
							.class('auth-row')
							.children(
								Row.Content(h, {current: place.active, target: place.link})
									.class('auth-row-content')
									.children(
										Row.Avatar(h, person.mark).class('auth-avatar'),
										Row.Title(h, {text: person.item.title}).class('auth-title'),
										...pipe(
											person.item.trailing,
											Option.filter(String.isNonEmpty),
											Option.map(value => Row.Value(h, {text: value}).class('auth-value')),
											Option.toArray
										)
									)
							)
					})
				)
		]
	})
}

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// A session's page: its numbers and chart over the range, and End session unless it is this browser.
function sessionColumn(h: WebHost, screen: ListedScreen, pane: Pane, board: Board, session: BoardRow) {
	const bars = sessionBars(board, Option.some(session), colorOf(session.color), colorOf(DENIED_COLOR))
	return {
		// The board's slot a tap chose, kept by the chart's state.
		content: () =>
			BoardState(h, {
				key: `detail:${session.id}`,
				props: {first: board.first, range: screen.home.range},
				view: state => {
					const picked: Picked = {
						at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot)),
						watch: state.watch
					}
					const sent = countOver(session.counts, spanOf(board, picked.at))
					return list(h, {
						columns: true,
						key: `session:${session.id}`,
						rows: [
							kpiStrip(h, 'kpis', [
								{label: 'Requests', value: compactCountFormat.format(totalOf(sent))},
								{
									color: sent.denied > 0 ? colors.error : undefined,
									label: 'Denied',
									value: compactCountFormat.format(sent.denied)
								},
								{label: 'Last active', value: Option.getOrElse(session.seen, Function.constant('—'))}
							]),
							chartCell(h, {
								chart: boardChart(board, screen, picked, {
									...bars,
									counts: session.counts,
									height: 'clamp(160px, 28dvh, 320px)',
									label: `${sessionName(session)} requests`
								}),
								total: Option.none()
							})
						]
					})
				}
			}),
		controls: session.current
			? undefined
			: headerActions(h, {actions: [endAction(session)], choose: screen.chooseSession}),
		read: itemRead(screen, pane),
		subtitle: session.address,
		title: sessionName(session)
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the person or session chosen, else this browser, else the first item; while the reads it comes from wait or failed, it says so itself.
export function detail(h: WebHost, screen: ListedScreen, directory: Directory) {
	const read = detailRead(screen)
	if (!PaneRead.is('Ready')(read)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	return Option.match(screen.shown, {
		onNone: () => unavailable(NO_SESSIONS.title),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					pipe(
						directory.people,
						Array.findFirst(person => person.item.id === found.id),
						Option.match({
							onNone: () => unavailable('Not found'),
							onSome: person =>
								({
									content: () => list(h, {columns: true, key: `person:${person.item.id}`, rows: personPage(h, person)}),
									controls:
										screen.kind === 'directory'
											? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
											: undefined,
									read: itemRead(screen, pane),
									subtitle: person.item.line,
									title: person.item.title
								}) satisfies ColumnOptions<never>
						})
					),
				Session: found =>
					Option.match(
						Option.all({
							board: directory.board,
							session: Option.flatMap(directory.board, board =>
								Array.findFirst(board.rows, session => session.id === found.id)
							)
						}),
						{
							onNone: () => unavailable('Not found'),
							onSome: shown => sessionColumn(h, screen, pane, shown.board, shown.session)
						}
					)
			})
	})
}
