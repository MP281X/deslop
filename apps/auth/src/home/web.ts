import {Array, Filter, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import type {MirrorBar} from '@deslop/components/slots'
import {systemColor} from '@deslop/components/system-colors'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import {READY, chartCell, headerActions, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'
import {UserId} from '@deslop/runtime/shared/auth'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'

import {AuthRoute} from '#reads'

import {DENIED_COLOR, Pane, countOver, indexOf, paneFromId, paneId, requestBars, spanOf, totalOf} from './screen.ts'
import type {Board, BoardRow} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {personDetail, personMark} from '#people/web.ts'
import {SessionTile, endAction, sessionDetail, sessionName} from '#sessions/web.ts'
import type {WebHost} from '#sessions/web.ts'

const ERROR = 'var(--design-error)'
const WARNING = 'var(--design-warning)'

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

// The pane the detail shows: the one chosen, else this browser's session, else the first.
function shownPane(screen: ListedScreen, directory: Directory) {
	const rows = Option.match(directory.board, {onNone: Array.empty<BoardRow>, onSome: board => board.rows})
	return pipe(
		screen.directory.selected,
		Option.flatMap(paneFromId),
		Option.orElse(() =>
			pipe(
				rows,
				Array.findFirst(session => session.current),
				Option.orElse(() => Array.head(rows)),
				Option.map(session => Pane.cases.Session.make({id: session.id}))
			)
		)
	)
}

// Where a person's or session's row leads, and whether it is the one the detail shows.
function opening(screen: ListedScreen, shown: Option.Option<Pane>, pane: Pane) {
	const id = paneId(pane)
	const mark: RowMark = Option.isSome(screen.directory.selected) ? 'chosen' : 'shown'
	return {
		active: Option.exists(shown, found => paneId(found) === id) ? mark : undefined,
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

// The board's slot a tap chose, kept by the chart's state, around a column's content.
function picking(
	h: WebHost,
	key: string,
	screen: ListedScreen,
	board: Board,
	view: (picked: Picked) => View.Content<never>
) {
	return BoardState(h, {
		key,
		props: {first: board.first, range: screen.home.range},
		view: state =>
			view({at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot)), watch: state.watch})
	})
}

// Bars over the board's slots under round gridlines, time along the foot; a tap or the arrow keys choose a slot, and a second tap on it the whole range again.
function boardChart(
	board: Board,
	screen: ListedScreen,
	picked: Picked,
	options: {readonly height: string; readonly label: string; readonly up: readonly MirrorBar[]}
) {
	const index = Option.getOrElse(picked.at, () => board.slots - 1)
	return {
		down: [],
		grid: value => compactCountFormat.format(value),
		height: options.height,
		label: `${options.label}, last ${screen.home.range}`,
		moment: {index, text: momentLabel(board, screen.home.range, index)},
		picked: Option.getOrUndefined(picked.at),
		slots: board.slots,
		ticks: ticksOf(board, screen.home.range),
		up: options.up,
		...(picked.watch !== undefined && {watch: picked.watch})
	} satisfies MirrorOptions
}

function personRow(h: WebHost, screen: ListedScreen, shown: Option.Option<Pane>, person: AuthRow) {
	return row(h, {
		...opening(screen, shown, Pane.cases.Person.make({id: UserId.make(person.item.id)})),
		color: person.waiting ? WARNING : undefined,
		mark: personMark(h, person),
		name: person.item.title,
		value: person.waiting ? Option.getOrUndefined(person.item.trailing) : undefined
	})
}

// A session's row: its name, and how many requests it sent over what is on the chart; refused ones colour the name.
function sessionRow(
	h: WebHost,
	screen: ListedScreen,
	shown: Option.Option<Pane>,
	session: BoardRow,
	span: readonly number[]
) {
	const sent = countOver(session.counts, span)
	return row(h, {
		...opening(screen, shown, Pane.cases.Session.make({id: session.id})),
		color: sent.denied > 0 ? ERROR : undefined,
		mark: SessionTile(h, session),
		name: sessionName(session),
		value: countFormat.format(totalOf(sent))
	})
}

// The list: who is waiting for an answer, the chart of requests over the range, then every browser session and every other person.
export function home(h: WebHost, screen: ListedScreen, directory: Directory) {
	const shown = shownPane(screen, directory)
	const [members, waiting] = Array.partition(
		directory.people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	function rows(picked: Picked) {
		const span = Option.map(directory.board, board => ({board, slots: spanOf(board, picked.at)}))
		return [
			Array.isReadonlyArrayNonEmpty(waiting) &&
				section(
					h,
					'answer',
					'',
					Array.map(waiting, person => personRow(h, screen, shown, person))
				),
			...Option.toArray(
				Option.map(span, found =>
					chartCell(h, {
						chart: boardChart(found.board, screen, picked, {
							height: '140px',
							label: 'Requests',
							up: requestBars(found.board, colorOf, colorOf(DENIED_COLOR)).all
						}),
						total: Option.some({
							unit: Option.match(picked.at, {
								onNone: Function.constant('requests'),
								onSome: at => `requests at ${momentLabel(found.board, screen.home.range, at)}`
							}),
							value: compactCountFormat.format(totalOf(countOver(found.board.moments, found.slots)))
						})
					})
				)
			),
			...Option.toArray(
				Option.flatMap(span, found =>
					pipe(
						found.board.rows,
						Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
						Option.map(sessions =>
							section(
								h,
								'sessions',
								'Sessions',
								Array.map(sessions, session => sessionRow(h, screen, shown, session, found.slots))
							)
						)
					)
				)
			),
			Array.isReadonlyArrayNonEmpty(members) &&
				section(
					h,
					'people',
					'People',
					Array.map(members, person => personRow(h, screen, shown, person))
				)
		]
	}
	return Option.match(directory.board, {
		onNone: () => list(h, {key: 'home', rows: rows({at: Option.none(), watch: undefined})}),
		onSome: board => picking(h, 'home', screen, board, picked => list(h, {key: 'home', rows: rows(picked)}))
	})
}

// A detail with nothing to show: one centred line, or its wait while the lists are read.
function unavailable(line: string, options: {readonly loading: boolean}) {
	return {
		content: Function.constUndefined,
		read: {loading: options.loading, problem: Option.liftPredicate(line, () => !options.loading), retry: false},
		title: ''
	} satisfies ColumnOptions<never>
}

// Until the sessions and their requests are read there is nothing to draw; a failed read says so, with Retry where asking again can help.
export function readOf(screen: ListedScreen) {
	if (Option.isSome(screen.home.board) && screen.home.requested) return READY
	return Option.match(Array.head(screen.home.notices), {
		onNone: () => ({...READY, loading: true}),
		onSome: notice => ({loading: false, problem: Option.some(notice.text), retry: Option.isSome(notice.retry)})
	})
}

// The detail beside or over the list: the person or session chosen, else this browser.
export function detail(h: WebHost, screen: ListedScreen, directory: Directory) {
	const read = readOf(screen)
	return Option.match(shownPane(screen, directory), {
		onNone: () =>
			read.loading ? {...unavailable('', {loading: true}), read} : unavailable('No sessions', {loading: false}),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					pipe(
						directory.people,
						Array.findFirst(person => person.item.id === found.id),
						Option.match({
							// An id the people no longer hold, or the viewer's own, has nothing to show; while they load it waits.
							onNone: () => unavailable('Not found', {loading: screen.kind === 'directory' && screen.loading}),
							onSome: person =>
								({
									content: () =>
										list(h, {columns: true, key: `person:${person.item.id}`, rows: personDetail(h, person)}),
									controls:
										screen.kind === 'directory'
											? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
											: undefined,
									read: READY,
									subtitle: person.item.line,
									title: person.item.title
								}) satisfies ColumnOptions<never>
						})
					),
				Session: found =>
					pipe(
						Option.match(directory.board, {onNone: Array.empty<BoardRow>, onSome: board => board.rows}),
						Array.findFirst(session => session.id === found.id),
						Option.match({
							onNone: () => unavailable('Not found', {loading: read.loading}),
							onSome: session =>
								({
									content: () =>
										Option.match(directory.board, {
											onNone: Function.constUndefined,
											onSome: board =>
												picking(h, `detail:${session.id}`, screen, board, picked =>
													list(h, {
														columns: true,
														key: `session:${session.id}`,
														rows: [
															chartCell(h, {
																chart: boardChart(board, screen, picked, {
																	height: 'clamp(160px, 28dvh, 320px)',
																	label: `${sessionName(session)} requests`,
																	up: requestBars(board, colorOf, colorOf(DENIED_COLOR)).rows[session.id] ?? []
																}),
																total: Option.none()
															}),
															sessionDetail(h, session)
														]
													})
												)
										}),
									controls: session.current
										? undefined
										: headerActions(h, {actions: [endAction(session)], choose: screen.chooseSession}),
									read,
									subtitle: session.address,
									title: sessionName(session)
								}) satisfies ColumnOptions<never>
						})
					)
			})
	})
}
