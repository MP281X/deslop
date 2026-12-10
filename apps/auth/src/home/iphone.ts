import {Array, Filter, Function, Option, pipe} from 'effect'

import {momentLabel, ticksOf} from '@deslop/components/board'
import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {heroMetrics} from '@deslop/components/native/hero'
import {BoardState} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {chartCell, list, rangeRow, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {READY} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {
	DENIED_COLOR,
	Pane,
	countOver,
	indexOf,
	paneId,
	readOf,
	requestBars,
	sessionLine,
	sessionName,
	shownPane,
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

// A session's row: its name, and how many requests it sent over what is on the chart; refused ones colour the name.
function sessionRow(scheme: Scheme, session: BoardRow, span: readonly number[]) {
	const sent = countOver(session.counts, span)
	return row<never>(system, {
		color: sent.denied > 0 ? palettes[scheme].error : undefined,
		id: paneId(Pane.cases.Session.make({id: session.id})),
		mark: SessionTile(scheme, session),
		name: sessionName(session),
		subtitle: sessionLine(session),
		value: countFormat.format(totalOf(sent))
	})
}

// The home: who is waiting for an answer, the range, the chart of requests over it, then every browser session and every other person.
export function home(h: PhoneHost, screen: ListedScreen, directory: Directory) {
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
					rangeRow(system, {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.home.range}),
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
										Array.map(sessions, session => sessionRow(directory.scheme, session, found.slots))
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
				selection: {id: screen.directory.selected, select: screen.directory.chosen}
			})
		}
	})
}

function unavailable(title: string, symbol: SFSymbol) {
	return {
		content: () => system.Unavailable<never>().prop('title', title).prop('systemImage', symbol),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the person or session chosen, else this browser.
export function detail(h: PhoneHost, screen: ListedScreen, directory: Directory) {
	const read = readOf(screen)
	const rows = Option.match(directory.board, {onNone: Array.empty<BoardRow>, onSome: board => board.rows})
	return Option.match(shownPane(screen, directory.board), {
		onNone: () =>
			read.loading ? {...unavailable('', 'desktopcomputer'), read} : unavailable('No Sessions', 'desktopcomputer'),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					pipe(
						directory.people,
						Array.findFirst(person => person.item.id === found.id),
						Option.match({
							// An id the people no longer hold, or the viewer's own, has nothing to show.
							onNone: () =>
								screen.kind === 'directory' && screen.loading
									? {...unavailable('', 'questionmark.folder'), read: {...READY, loading: true}}
									: unavailable('Not Found', 'questionmark.folder'),
							onSome: person =>
								({
									content: () => personPage(person),
									read: READY,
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
					pipe(
						rows,
						Array.findFirst(session => session.id === found.id),
						Option.match({
							onNone: () =>
								read.loading
									? {...unavailable('', 'questionmark.folder'), read}
									: unavailable('Not Found', 'questionmark.folder'),
							onSome: session =>
								({
									content: () =>
										Option.getOrUndefined(
											Option.map(directory.board, board =>
												BoardState(h, {
													key: `detail:${session.id}`,
													props: {first: board.first, span: Option.some(screen.home.range)},
													view: state => {
														const palette = colors(directory.scheme)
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
																	requestBars(board, palette.device, palette.denied).rows[session.id] ?? {
																		down: [],
																		up: []
																	}
																),
																height: 110,
																pick: state.pick,
																total: Option.none()
															}),
															hero: heroMetrics<never>(system, 'kpis', [
																{label: 'REQUESTS', value: compactCountFormat.format(totalOf(sent))},
																{
																	color: sent.denied > 0 ? palettes[directory.scheme].error : undefined,
																	label: 'DENIED',
																	value: compactCountFormat.format(sent.denied)
																},
																{label: 'LAST ACTIVE', value: Option.getOrElse(session.seen, Function.constant('—'))}
															]),
															session
														})
													}
												})
											)
										),
									read,
									subtitle: session.address,
									title: sessionName(session),
									toolbar: session.current ? undefined : {actions: [endAction(session)], choose: screen.chooseSession}
								}) satisfies ColumnOptions<never>
						})
					)
			})
	})
}
