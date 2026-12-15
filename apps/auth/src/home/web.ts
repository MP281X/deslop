import {Number, Array, Duration, Function, HashSet, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import '@deslop/components/web/auth.css'
import {Figure, compactCountFormat, countFormat, durationOf, inZone, rangeLabel} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {Row, quantity} from '@deslop/components/web/row'
import {chartCell, facts, headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {mono, muted} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import {AuthRoute} from '#reads'

import {
	NO_SESSIONS,
	Pane,
	SESSION_LABELS,
	countOver,
	detailRead,
	indexOf,
	itemRead,
	paneId,
	sessionBars,
	sessionName,
	spanOf,
	totalOf
} from './screen.ts'
import type {Board, BoardRow, Count} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {PERSON_LABELS} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {actButtons, sessionsCell} from '#people/web.ts'
import {IDLE_DAYS, deviceSymbol} from '#sessions/shared.ts'
import {endAction} from '#sessions/web.ts'

// What both columns draw from: the board of the viewer's own sessions over the range, and the people.
export type Directory = {readonly board: Option.Option<Board>; readonly people: readonly AuthRow[]}

type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

// A page's address, the range kept: the People page, or the sessions; with the current page, where Back leads.
export function pageHref(screen: ListedScreen, page: {readonly people: boolean}) {
	return AuthRoute.Home.href({
		search: {page: page.people ? Option.some('people' as const) : Option.none(), range: Option.some(screen.home.range)}
	})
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
						Person: found => ({page: Option.some('people' as const), person: Option.some(found.id)}),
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

// What a session sent over the whole range.
function sentOver(session: BoardRow) {
	return totalOf(countOver(session.counts, Array.makeBy(session.counts.length, Function.identity)))
}

// The labels over a grid of rows, which a screen reader skips since each row says its own.
function columnHeads(h: WebHost, labels: readonly string[]) {
	return h.div
		.key('heads')
		.class('auth-heads')
		.attr('aria-hidden', 'true')
		.children(Array.map(labels, label => h.span.key(label).children(label)))
}

// When a session ends by itself, as the list's last column: a ring of the lease left and `in 27 d`.
function endsIn(h: WebHost, session: BoardRow, ring: number) {
	return quantity(
		h,
		session.daysLeft / IDLE_DAYS,
		Figure.make({prefix: 'in ', slot: 'none', unit: 'd', value: countFormat.format(session.daysLeft)}),
		{ring, thickness: 0.3, tone: 'inactive', width: 48}
	)
}

// A session's row: its device's glyph, its browser and device over where it is from and when it last did anything, Active or Idle over the range, its requests drawn against the busiest session's, and when it ends by itself.
function sessionRow(h: WebHost, screen: ListedScreen, session: BoardRow, busiest: number) {
	const sent = sentOver(session)
	const place = opening(screen, Pane.cases.Session.make({id: session.id}))
	const seen = session.current ? Option.some('This browser') : session.seen
	return Row.Root(h, {busy: HashSet.has(screen.endPending, session.id), key: place.id})
		.class('auth-session')
		.attr('data-active', session.active ? '' : undefined)
		.children(
			Row.Content(h, {current: place.active, target: place.link}).children(
				h.span
					.class('auth-device')
					.children(
						LogoTile(h, {symbol: deviceSymbol(session.device), tint: session.active ? colors.ink2 : colors.ink3}),
						Row.Labels(h).children(
							Row.Title(h, {text: sessionName(session)}),
							Row.Line(h).children(
								h.span.style(mono).children(session.address),
								Option.getOrUndefined(Option.map(seen, text => ` · ${text}`))
							)
						)
					),
				session.active ? Row.State(h, 'healthy', 'Active') : Row.State(h, 'inactive', 'Idle'),
				quantity(
					h,
					sent / busiest,
					Figure.make({prefix: '', slot: 'none', unit: '', value: countFormat.format(sent)}),
					{label: `${countFormat.format(sent)} requests`, tone: 'healthy', width: 24}
				),
				endsIn(h, session, 16)
			)
		)
}

// The viewer's sessions over the range under one heading that says when idle ones end, each row drawn against the busiest one. An answered read with no sessions says so here, since the detail that also explains it is hidden when folded.
function sessionsList(h: WebHost, screen: ListedScreen, board: Board) {
	const busiest = Array.reduce(board.rows, 1, (peak, row) => Number.max(peak, sentOver(row)))
	return section(
		h,
		'sessions',
		'Sessions',
		Array.isReadonlyArrayNonEmpty(board.rows)
			? [
					columnHeads(h, ['Device', 'State', 'Requests', 'Ends']),
					...Array.map(board.rows, session => sessionRow(h, screen, session, busiest))
				]
			: Row.Root(h, {key: 'no-sessions'}).children(
					Row.Content(h).children(
						Row.Labels(h).children(
							Row.Title(h, {text: NO_SESSIONS.title, wrap: true}),
							Row.Line(h, {wrap: true}).children(NO_SESSIONS.cause)
						)
					)
				),
		{
			count: board.rows.length,
			trailing: h.span
				.class('auth-lease')
				.children(Icon(h, 'arrow.clockwise', 14), `Idle sessions end after ${IDLE_DAYS} days`)
		}
	)
}

// One person: their face and name over the line that tells them apart, their state, their active sessions, since when, and the acts an admin has for them, labelled. While a write to them is on its way the row waits in place.
function personRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const place = opening(screen, Pane.cases.Person.make({id: person.id}))
	return Row.Root(h, {busy: Option.contains(screen.answering, person.id), key: place.id})
		.class('auth-person')
		.children(
			Row.Content(h, {current: place.active, target: place.link}).children(
				h.span
					.class('auth-device')
					.children(
						Row.Avatar(h, person.mark),
						Row.Labels(h).children(Row.Title(h, {text: person.name}), Row.Line(h).children(person.line))
					),
				Row.State(h, person.state.tone, person.state.text),
				sessionsCell(h, person),
				Row.Value(h, {text: person.since})
			),
			// Every row keeps the acts' place, an admin's empty, so the columns line up.
			h.span
				.class('auth-acts')
				.children(
					screen.kind === 'directory' &&
						Option.isSome(screen.ask) &&
						actButtons(h, person, {choose: screen.toolbar.choose, disabled: Option.isSome(screen.answering)})
				)
		)
}

// The People page: everyone, those waiting first, under the labels that name each column.
function peopleList(h: WebHost, screen: ListedScreen, people: readonly AuthRow[]) {
	return (
		Array.isReadonlyArrayNonEmpty(people) &&
		section(
			h,
			'people',
			'People',
			[
				columnHeads(h, [PERSON_LABELS.person, PERSON_LABELS.state, PERSON_LABELS.sessions, PERSON_LABELS.since, '']),
				...Array.map(people, person => personRow(h, screen, person))
			],
			{count: people.length}
		)
	)
}

// The list: the People page's people, else the viewer's sessions over the range.
export function home(h: WebHost, screen: ListedScreen, directory: Directory) {
	return list(h, {
		key: screen.home.people ? 'people' : 'home',
		rows: screen.home.people
			? peopleList(h, screen, directory.people)
			: Option.getOrUndefined(Option.map(directory.board, board => sessionsList(h, screen, board)))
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

// A figure under its label, as the detail's metrics read across its top.
function metric(h: WebHost, label: string, value: View.Input<never>) {
	return h.div.key(label).class('split-kpi').children(h.small.children(label), h.strong.children(value))
}

// A session's page: its requests over the range, when it was last active and when it ends by itself; its requests as bars, allowed up and denied down; then what it is and where from. End session unless it is this browser.
function sessionColumn(h: WebHost, screen: ListedScreen, pane: Pane, board: Board, session: BoardRow) {
	const bars = sessionBars(board, Option.some(session), colors.healthy, colors.error)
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
						key: `session:${session.id}`,
						rows: [
							h.div
								.key('metrics')
								.class('auth-metrics')
								.children(
									metric(h, `Requests · ${rangeLabel(screen.home.range)}`, compactCountFormat.format(totalOf(sent))),
									sent.denied > 0 &&
										metric(
											h,
											'Denied',
											Row.Status(h, {tone: 'error'}).children(compactCountFormat.format(sent.denied))
										),
									metric(h, SESSION_LABELS.lastActive, Option.getOrElse(session.seen, Function.constant('—'))),
									metric(h, 'Ends by itself', endsIn(h, session, 20))
								),
							section(
								h,
								'requests',
								'Requests',
								chartCell(h, {
									chart: boardChart(board, screen, picked, {
										...bars,
										counts: session.counts,
										height: 'clamp(120px, 20dvh, 240px)',
										label: `${sessionName(session)} requests`
									}),
									total: Option.none()
								}),
								{
									// How long one bar is beside the heading, and the allowed requests green over the denied ones red, keyed at its end, as every chart says them.
									caption: `per ${durationOf(Duration.millis(board.slot))}`,
									trailing: h.span
										.class('auth-legend')
										.children(
											h.span.children(h.i.style({background: colors.healthy}), 'allowed'),
											h.span.children(h.i.style({background: colors.error}), 'denied')
										)
								}
							),
							facts(h, 'facts', [
								{label: SESSION_LABELS.browser, symbol: 'globe', value: session.browser},
								{label: SESSION_LABELS.device, symbol: deviceSymbol(session.device), value: session.device},
								{label: SESSION_LABELS.address, symbol: 'link', value: h.span.style(mono).children(session.address)},
								{
									label: 'Ends',
									symbol: 'clock',
									value: [
										h.span.key('date').children(inZone(session.endsAt, 'weekday')),
										h.span.key('why').style(muted).children(`${IDLE_DAYS} days after its last request`)
									]
								}
							])
						]
					})
				}
			}),
		controls: session.current
			? undefined
			: headerActions(h, {actions: [endAction(session)], choose: screen.chooseSession}),
		lead: LogoTile(h, {symbol: deviceSymbol(session.device), tint: colors.ink2}),
		read: itemRead(screen, pane),
		status: session.active ? Row.State(h, 'healthy', 'Active') : Row.State(h, 'inactive', 'Idle'),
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
						Array.findFirst(person => person.id === found.id),
						Option.match({
							onNone: () => unavailable('Not found'),
							onSome: person =>
								({
									content: () => list(h, {key: `person:${person.id}`, rows: facts(h, 'person', person.facts)}),
									controls:
										screen.kind === 'directory'
											? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
											: undefined,
									lead: Row.Avatar(h, person.mark),
									read: itemRead(screen, pane),
									status: Row.State(h, person.state.tone, person.state.text),
									title: person.name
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
