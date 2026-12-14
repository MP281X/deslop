import {Number, Array, Filter, Function, HashSet, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import '@deslop/components/web/auth.css'
import {Figure, compactCountFormat, countFormat, inZone, rangeLabel} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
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
import {answerId} from '#people/screen.ts'
import type {AnswerName, AuthRow} from '#people/screen.ts'
import {personPage, roleMark} from '#people/web.ts'
import {IDLE_DAYS, deviceSymbol} from '#sessions/shared.ts'
import {endAction} from '#sessions/web.ts'

// A waiting person's answers on their row, Deny first so Approve sits under the thumb.
const ANSWERS = [
	{label: 'Deny', name: 'deny', symbol: 'xmark'},
	{label: 'Approve', name: 'approve', symbol: 'checkmark'}
] as const satisfies readonly {readonly label: string; readonly name: AnswerName; readonly symbol: SymbolName}[]

// What both columns draw from: the board of the viewer's own sessions over the range, and the other people.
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

// A person waiting to join, first: their face and name over their handle and how long ago they asked, and Deny and Approve beside them. Deny asks first; while an answer is on its way the row waits in place.
function requestRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	const place = opening(screen, Pane.cases.Person.make({id: person.item.id}))
	const pending = Option.contains(screen.answering, person.item.id)
	const disabled = Option.isSome(screen.answering)
	return Row.Root(h, {busy: pending, key: place.id})
		.class('auth-request')
		.children(
			Row.Content(h, {current: place.active, target: place.link}).children(
				Row.Avatar(h, person.mark),
				Row.Labels(h).children(
					Row.Title(h, {text: person.item.title}),
					Option.getOrUndefined(Option.map(person.asked, line => Row.Line(h).children(line)))
				),
				Row.State(h, 'warning', 'Waiting')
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

// The People page: who is waiting for an answer, then everyone else with their face, name, role and the day they joined.
function peopleList(h: WebHost, screen: ListedScreen, people: readonly AuthRow[]) {
	const [members, waiting] = Array.partition(
		people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	return [
		Array.isReadonlyArrayNonEmpty(waiting) &&
			section(
				h,
				'answer',
				'Access requests',
				Array.map(waiting, person => requestRow(h, screen, person)),
				{count: waiting.length}
			),
		Array.isReadonlyArrayNonEmpty(members) &&
			section(
				h,
				'people',
				'People',
				[
					columnHeads(h, ['Person', 'Role', 'Joined']),
					...Array.map(members, person => {
						const place = opening(screen, Pane.cases.Person.make({id: person.item.id}))
						return Row.Root(h, {key: place.id})
							.class('auth-person')
							.children(
								Row.Content(h, {current: place.active, target: place.link}).children(
									h.span
										.class('auth-device')
										.children(
											Row.Avatar(h, person.mark),
											Row.Labels(h).children(
												Row.Title(h, {text: person.item.title}),
												Row.Line(h).children(Array.join([person.facts.username, person.facts.signIn], ' · '))
											)
										),
									roleMark(h, person),
									Row.Value(h, {text: Option.getOrElse(person.item.trailing, Function.constant('—'))})
								)
							)
					})
				],
				{count: members.length}
			)
	]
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

// How long one bar of a range's chart is, such as `1 h`.
function slotLabel(board: Board) {
	const minutes = board.slot / 60_000
	return minutes < 60 ? `${minutes} min` : `${minutes / 60} h`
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
									metric(h, 'Last active', Option.getOrElse(session.seen, Function.constant('—'))),
									metric(h, 'Ends by itself', endsIn(h, session, 20))
								),
							section(
								h,
								'requests',
								'Requests',
								chartCell(h, {
									caption: `Each bar is ${slotLabel(board)}`,
									chart: boardChart(board, screen, picked, {
										...bars,
										counts: session.counts,
										height: 'clamp(120px, 20dvh, 240px)',
										label: `${sessionName(session)} requests`
									}),
									total: Option.none()
								}),
								{
									trailing: h.span
										.class('auth-legend')
										.children(
											Row.Status(h, {tone: 'healthy'}).children(Icon(h, 'circle.fill', 8), 'allowed'),
											Row.Status(h, {tone: 'error'}).children(Icon(h, 'circle.fill', 8), 'denied')
										)
								}
							),
							facts(h, 'facts', [
								{label: 'Browser', symbol: 'globe', value: session.browser},
								{label: 'Device', symbol: deviceSymbol(session.device), value: session.device},
								{label: 'Address', symbol: 'link', value: h.span.style(mono).children(session.address)},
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
						Array.findFirst(person => person.item.id === found.id),
						Option.match({
							onNone: () => unavailable('Not found'),
							onSome: person =>
								({
									content: () => list(h, {key: `person:${person.item.id}`, rows: personPage(h, person)}),
									controls:
										screen.kind === 'directory'
											? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
											: undefined,
									lead: Row.Avatar(h, person.mark),
									read: itemRead(screen, pane),
									status: roleMark(h, person),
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
