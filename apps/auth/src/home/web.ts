import {Array, Filter, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {compactCountFormat, countFormat} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {systemColor} from '@deslop/components/system-colors'
import {kpiStrip} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {avatar, chartCell, headerActions, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'

import {AuthRoute} from '#reads'

import {
	DENIED_COLOR,
	Pane,
	countOver,
	detailRead,
	indexOf,
	itemRead,
	paneId,
	requestBars,
	sessionBars,
	sessionLine,
	sessionName,
	spanOf,
	totalOf
} from './screen.ts'
import type {Board, BoardRow, Count} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {waitingLine} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {personPage} from '#people/web.ts'
import {SessionTile, endAction} from '#sessions/web.ts'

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

// Where a person's or session's row leads, and whether it is the one the detail shows.
function opening(screen: ListedScreen, pane: Pane) {
	const id = paneId(pane)
	const mark: RowMark = Option.isSome(screen.directory.selected) ? 'chosen' : 'shown'
	return {
		active: Option.exists(screen.shown, found => paneId(found) === id) ? mark : undefined,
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
	options: {
		readonly counts: readonly Count[]
		readonly down: readonly MirrorBar[]
		readonly height: string
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = Option.getOrElse(picked.at, () => board.slots - 1)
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
		...(picked.watch !== undefined && {watch: picked.watch})
	} satisfies MirrorOptions
}

// A person's row: their picture and name, and for someone waiting that they ask to join and for how long, in the warning colour.
function personRow(h: WebHost, screen: ListedScreen, person: AuthRow) {
	return row(h, {
		...opening(screen, Pane.cases.Person.make({id: person.item.id})),
		color: person.waiting ? WARNING : undefined,
		mark: avatar(h, person.mark),
		name: person.item.title,
		subtitle: waitingLine(person),
		value: person.waiting ? Option.getOrUndefined(person.item.trailing) : undefined
	})
}

// A session's row: its name, and how many requests it sent over what is on the chart; refused ones colour the name.
function sessionRow(h: WebHost, screen: ListedScreen, session: BoardRow, span: readonly number[]) {
	const sent = countOver(session.counts, span)
	return row(h, {
		...opening(screen, Pane.cases.Session.make({id: session.id})),
		color: sent.denied > 0 ? ERROR : undefined,
		mark: SessionTile(h, session),
		name: sessionName(session),
		subtitle: Option.getOrUndefined(sessionLine(session, sent)),
		value: countFormat.format(totalOf(sent))
	})
}

// The list: who is waiting for an answer, the chart of requests over the range, then every browser session and every other person.
export function home(h: WebHost, screen: ListedScreen, directory: Directory) {
	const [members, waiting] = Array.partition(
		directory.people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	const drawing = Option.map(directory.board, board => ({
		bars: requestBars(
			board,
			at => Array.map(board.devices, device => ({color: colorOf(device.color), value: device.allowed[at] ?? 0})),
			colorOf(DENIED_COLOR)
		),
		board
	}))
	function rows(picked: Picked) {
		const span = Option.map(drawing, found => ({...found, slots: spanOf(found.board, picked.at)}))
		return [
			Array.isReadonlyArrayNonEmpty(waiting) &&
				section(
					h,
					'answer',
					'',
					Array.map(waiting, person => personRow(h, screen, person))
				),
			...Option.toArray(
				Option.map(span, found =>
					chartCell(h, {
						chart: boardChart(found.board, screen, picked, {
							...found.bars,
							counts: found.board.moments,
							height: '140px',
							label: 'Requests'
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
								Array.map(sessions, session => sessionRow(h, screen, session, found.slots))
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
					Array.map(members, person => personRow(h, screen, person))
				)
		]
	}
	return Option.match(directory.board, {
		onNone: () => list(h, {key: 'home', rows: rows({at: Option.none(), watch: undefined})}),
		onSome: board => picking(h, 'home', screen, board, picked => list(h, {key: 'home', rows: rows(picked)}))
	})
}

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: {...READY, problem: Option.some(line)},
		title: ''
	} satisfies ColumnOptions<never>
}

// A session's page: its numbers and chart over the range, and End session unless it is this browser.
function sessionColumn(h: WebHost, screen: ListedScreen, pane: Pane, board: Board, session: BoardRow) {
	const bars = sessionBars(board, session, colorOf(session.color), colorOf(DENIED_COLOR))
	return {
		content: () =>
			picking(h, `detail:${session.id}`, screen, board, picked => {
				const sent = countOver(session.counts, spanOf(board, picked.at))
				return list(h, {
					columns: true,
					key: `session:${session.id}`,
					rows: [
						kpiStrip(h, 'kpis', [
							{label: 'Requests', value: compactCountFormat.format(totalOf(sent))},
							{
								color: sent.denied > 0 ? ERROR : undefined,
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
	if (read.loading || Option.isSome(read.problem)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	return Option.match(screen.shown, {
		onNone: () => unavailable('No sessions'),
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
