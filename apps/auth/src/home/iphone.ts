import {Array, Filter, Function, Option, pipe} from 'effect'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {compactCountFormat, countFormat} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {heroMetrics} from '@deslop/components/native/hero'
import {BoardState} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {chartCell, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {READY, shownItem} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {
	DENIED_COLOR,
	Pane,
	countOver,
	detailRead,
	indexOf,
	itemRead,
	paneId,
	requestBars,
	sessionLine,
	sessionName,
	spanOf,
	totalOf
} from './screen.ts'
import type {Board, BoardRow} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {personEntry, personPage} from '#people/iphone.ts'
import type {AuthRow} from '#people/screen.ts'
import {SessionTile, endAction, sessionDetail} from '#sessions/iphone.ts'

// What both columns draw from: the board of the viewer's own sessions over the range, and the other people.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly people: readonly AuthRow[]
	readonly scheme: Scheme
}

// Bars over a board's slots: time along the foot, and a finger across them names each slot.
function boardChart(
	board: Board,
	screen: ListedScreen,
	bars: {readonly down: MirrorOptions['down']; readonly up: MirrorOptions['up']}
) {
	return {
		down: bars.down,
		readouts: Array.makeBy(board.slots, index => momentLabel(board, screen.home.range, index)),
		slots: board.slots,
		span: screen.home.range,
		ticks: Array.filter(ticksOf(board, screen.home.range), (_tick, index) => index % 2 === 0),
		up: bars.up
	} satisfies MirrorOptions
}

function colors(scheme: Scheme) {
	return {denied: systemColor(scheme, DENIED_COLOR), device: (index: number) => systemColor(scheme, index)}
}

// A session's row: its name, and how many requests it sent over what is on the chart; refused ones colour the name. Any session but this browser's ends by a trailing swipe.
function sessionRow(screen: ListedScreen, scheme: Scheme, session: BoardRow, span: readonly number[]) {
	const sent = countOver(session.counts, span)
	const id = paneId(Pane.cases.Session.make({id: session.id}))
	return swipeRow<never>(system, {
		actions: session.current ? [] : [{destructive: true, id: `end:${session.id}`, label: 'End', symbol: 'trash'}],
		choose: screen.chooseSession,
		content: row<never>(system, {
			color: sent.denied > 0 ? palettes[scheme].error : undefined,
			id,
			mark: SessionTile(scheme, session),
			name: sessionName(session),
			subtitle: sessionLine(session),
			value: countFormat.format(totalOf(sent))
		}),
		id
	})
}

// The home: who is waiting for an answer, the range, the chart of requests over it, then every browser session and every other person.
export function home(h: PhoneHost, screen: ListedScreen, directory: Directory, layout: {readonly beside: boolean}) {
	const [members, waiting] = Array.partition(
		directory.people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	const palette = colors(directory.scheme)
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: Option.some(screen.home.range)
		},
		view: state => {
			// The slot a finger is on, else the whole range: every number follows it.
			const span = Option.map(directory.board, board => ({
				board,
				slots: spanOf(
					board,
					Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot))
				)
			}))
			return list<never>(system, {
				key: 'home',
				rows: [
					Array.isReadonlyArrayNonEmpty(waiting) &&
						section<never>(
							system,
							'answer',
							'',
							Array.map(waiting, person => personEntry(directory.scheme, person))
						),
					...Option.toArray(
						Option.map(span, found => {
							const counts = countOver(found.board.moments, found.slots)
							return chartCell<never>(system, {
								chart: boardChart(found.board, screen, requestBars(found.board, palette.device, palette.denied).all),
								detail:
									counts.denied > 0
										? {
												color: palettes[directory.scheme].error,
												text: `${compactCountFormat.format(counts.denied)} denied`
											}
										: undefined,
								pick: state.pick,
								range: {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.home.range},
								total: Option.some({unit: 'requests', value: compactCountFormat.format(totalOf(counts))})
							})
						})
					),
					...Option.toArray(
						Option.flatMap(span, found =>
							pipe(
								found.board.rows,
								Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
								Option.map(sessions =>
									section<never>(
										system,
										'sessions',
										'Sessions',
										Array.map(sessions, session => sessionRow(screen, directory.scheme, session, found.slots))
									)
								)
							)
						)
					),
					Array.isReadonlyArrayNonEmpty(members) &&
						section<never>(
							system,
							'people',
							'People',
							Array.map(members, person => personEntry(directory.scheme, person))
						)
				],
				// Beside the open detail, the item it shows is selected before any tap.
				selection: {
					id: shownItem({
						beside: layout.beside,
						chosen: screen.directory.selected,
						opensOn: Option.map(screen.shown, paneId)
					}),
					select: screen.directory.chosen
				}
			})
		}
	})
}

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// A session's page: its numbers and chart over the range, and End session unless it is this browser.
function sessionColumn(
	h: PhoneHost,
	screen: ListedScreen,
	scheme: Scheme,
	pane: Pane,
	board: Board,
	session: BoardRow
) {
	return {
		content: () =>
			BoardState(h, {
				key: `detail:${session.id}`,
				props: {first: board.first, span: Option.some(screen.home.range)},
				view: state => {
					const palette = colors(scheme)
					const slots = spanOf(
						board,
						Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot))
					)
					const sent = countOver(session.counts, slots)
					return sessionDetail({
						chart: chartCell<never>(system, {
							chart: boardChart(
								board,
								screen,
								requestBars(board, palette.device, palette.denied).rows[session.id] ?? {down: [], up: []}
							),
							height: 110,
							pick: state.pick,
							total: Option.none()
						}),
						hero: heroMetrics<never>(system, 'kpis', [
							{label: 'REQUESTS', value: compactCountFormat.format(totalOf(sent))},
							{
								color: sent.denied > 0 ? palettes[scheme].error : undefined,
								label: 'DENIED',
								value: compactCountFormat.format(sent.denied)
							},
							{label: 'LAST ACTIVE', value: Option.getOrElse(session.seen, Function.constant('—'))}
						]),
						session
					})
				}
			}),
		read: itemRead(screen, pane),
		subtitle: session.address,
		title: sessionName(session),
		toolbar: session.current ? undefined : {actions: [endAction(session)], choose: screen.chooseSession}
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the person or session chosen, else this browser, else the first item; while the reads it comes from wait or failed, it says so itself.
export function detail(h: PhoneHost, screen: ListedScreen, directory: Directory) {
	const read = detailRead(screen)
	if (read.loading || Option.isSome(read.problem)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	return Option.match(screen.shown, {
		onNone: () =>
			unavailableColumn({
				cause: 'Each browser signed in to Auth is listed here.',
				symbol: 'person.2',
				title: 'No Sessions'
			}),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					pipe(
						directory.people,
						Array.findFirst(person => person.item.id === found.id),
						Option.match({
							onNone: () =>
								unavailableColumn({
									cause: 'This session or person is no longer listed.',
									symbol: 'questionmark.folder',
									title: 'Not Found'
								}),
							onSome: person =>
								({
									content: () => personPage(person),
									read: itemRead(screen, pane),
									subtitle: person.item.line,
									title: person.item.title,
									toolbar:
										screen.kind === 'directory'
											? {actions: screen.detailToolbar, choose: screen.toolbar.choose}
											: undefined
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
							onNone: () =>
								unavailableColumn({
									cause: 'This session or person is no longer listed.',
									symbol: 'questionmark.folder',
									title: 'Not Found'
								}),
							onSome: shown => sessionColumn(h, screen, directory.scheme, pane, shown.board, shown.session)
						}
					)
			})
	})
}
