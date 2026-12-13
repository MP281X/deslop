import {Array, Filter, Function, HashSet, Option, pipe} from 'effect'

import {compactCountFormat, countFormat} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {chartCell, fact, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {READY, shownItem} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {
	NO_SESSIONS,
	Pane,
	countOver,
	detailRead,
	indexOf,
	paneId,
	requestBars,
	sessionBars,
	sessionLine,
	sessionName,
	spanOf,
	totalOf
} from './screen.ts'
import type {Board, BoardRow} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {personEntry, personPage} from '#people/iphone.ts'
import type {AuthRow} from '#people/screen.ts'
import {SessionTile, endItem, endQuestion, sessionDetail} from '#sessions/iphone.ts'

// What both columns draw from: the board of the viewer's own sessions over the range, and the other people.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly people: readonly AuthRow[]
	readonly scheme: Scheme
}

// The range every chart is drawn over, as the pull-down beside its figure.
function rangeOf(screen: ListedScreen, scheme: Scheme) {
	return {
		choose: screen.toolbar.choose,
		ranges: TimeFrame.literals,
		selected: screen.home.range,
		tint: palettes[scheme].accent.auth
	}
}

// The requests over what is on the chart as its figure, and how many of them were refused under it: the line is always there, so the chart keeps its place as a finger crosses it, and turns to the error colour when any were.
function figure(scheme: Scheme, counts: ReturnType<typeof countOver>) {
	return {
		detail: {
			color: counts.denied > 0 ? palettes[scheme].error : palettes[scheme].secondary,
			text: `${compactCountFormat.format(counts.denied)} denied`
		},
		total: Option.some({unit: 'requests', value: compactCountFormat.format(totalOf(counts))})
	}
}

// A session's row: its name, and how many requests it sent over what is on the chart; refused ones colour the name. Any session but this browser's ends by a trailing swipe, which asks from the row; while it ends the row waits in place.
function sessionRow(screen: ListedScreen, scheme: Scheme, session: BoardRow, span: readonly number[]) {
	const sent = countOver(session.counts, span)
	const id = paneId(Pane.cases.Session.make({id: session.id}))
	const pending = HashSet.has(screen.endPending, session.id)
	return swipeRow<never>(system, {
		actions: session.current ? [] : [endItem(session, 'list')],
		choose: screen.chooseSession,
		confirmation: endQuestion(screen, session, 'list'),
		content: row<never>(system, {
			color: sent.denied > 0 ? palettes[scheme].error : undefined,
			id,
			mark: SessionTile(scheme, session),
			name: sessionName(session),
			pending,
			subtitle: Option.getOrUndefined(sessionLine(session, sent)),
			value: countFormat.format(totalOf(sent))
		}),
		id,
		pending
	})
}

// The home: who is waiting for an answer, the range, the chart of requests over it, then every browser session and every other person.
export function home(h: PhoneHost, screen: ListedScreen, directory: Directory, layout: {readonly beside: boolean}) {
	const [members, waiting] = Array.partition(
		directory.people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	const palette = palettes[directory.scheme]
	// What no slot a finger crosses changes is built once: the bars and the chart's axis, and the rows of people.
	const drawn = Option.map(directory.board, board => ({
		board,
		chart: {
			...boardAxis(board, screen.home.range),
			...requestBars(board, (_at, count) => [{color: palette.accent.auth, value: count.allowed}], palette.error)
		}
	}))
	const waitingSection =
		Array.isReadonlyArrayNonEmpty(waiting) &&
		section<never>(
			system,
			'answer',
			'',
			Array.map(waiting, person => personEntry(screen, directory.scheme, person))
		)
	const peopleSection =
		Array.isReadonlyArrayNonEmpty(members) &&
		section<never>(
			system,
			'people',
			'People',
			Array.map(members, person => personEntry(screen, directory.scheme, person))
		)
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: screen.home.range
		},
		view: state => {
			// The slot a finger is on, else the whole range: every number follows it.
			const span = Option.map(drawn, found => ({
				...found,
				slots: spanOf(
					found.board,
					Option.flatMap(state.slot, slot => indexOf(found.board, slot))
				)
			}))
			return list<never>(system, {
				key: 'home',
				rows: [
					waitingSection,
					...Option.toArray(
						Option.map(span, found =>
							chartCell<never>(system, {
								...figure(directory.scheme, countOver(found.board.moments, found.slots)),
								chart: found.chart,
								pick: state.pick,
								range: rangeOf(screen, directory.scheme)
							})
						)
					),
					// An answered read with no sessions says so here, since the detail that also explains it is hidden when folded.
					...Option.toArray(
						Option.map(span, found =>
							section<never>(
								system,
								'sessions',
								'Sessions',
								Array.isReadonlyArrayNonEmpty(found.board.rows)
									? Array.map(found.board.rows, session => sessionRow(screen, directory.scheme, session, found.slots))
									: fact<never>(system, {
											id: 'no-sessions',
											name: NO_SESSIONS.title,
											subtitle: NO_SESSIONS.cause,
											wrap: true
										})
							)
						)
					),
					peopleSection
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

function missing() {
	return unavailableColumn({
		cause: 'This session or person is no longer listed.',
		symbol: 'questionmark.folder',
		title: 'Not Found'
	})
}

// A session's page: its requests over the range heading their chart, then where it is from and End Session. Over the list it carries the range; beside the list, the list's own chart does.
function sessionColumn(h: PhoneHost, screen: ListedScreen, directory: Directory, id: BoardRow['id']) {
	const board = Option.getOrUndefined(directory.board)
	if (board === undefined) return missing()
	const session = Option.getOrUndefined(Array.findFirst(board.rows, found => found.id === id))
	if (session === undefined) return missing()
	const scheme = directory.scheme
	const palette = palettes[scheme]
	const chart = {
		...boardAxis(board, screen.home.range),
		...sessionBars(board, session, palette.accent.auth, palette.error)
	}
	return {
		content: layout =>
			BoardState(h, {
				key: `detail:${session.id}`,
				props: {first: board.first, span: screen.home.range},
				view: state => {
					const slots = spanOf(
						board,
						Option.flatMap(state.slot, slot => indexOf(board, slot))
					)
					const sent = countOver(session.counts, slots)
					return sessionDetail(screen, {
						// Its requests and the denied among them, each over its label.
						chart: chartCell<never>(system, {
							chart,
							figures: [
								{
									color: sent.denied > 0 ? palette.error : undefined,
									label: 'Denied',
									value: compactCountFormat.format(sent.denied)
								}
							],
							pick: state.pick,
							range: layout.beside ? undefined : rangeOf(screen, scheme),
							total: Option.some({unit: 'Requests', value: compactCountFormat.format(totalOf(sent))})
						}),
						session
					})
				}
			}),
		read: READY,
		title: sessionName(session)
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the person or session chosen, else this browser, else the first item; while the reads it comes from wait or failed, it says so itself. What fails on an item is an alert, so its page stays.
export function detail(h: PhoneHost, screen: ListedScreen, directory: Directory) {
	const read = detailRead(screen)
	if (read.loading || Option.isSome(read.problem)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	return Option.match(screen.shown, {
		onNone: () => unavailableColumn({...NO_SESSIONS, symbol: 'person.2'}),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					pipe(
						directory.people,
						Array.findFirst(person => person.item.id === found.id),
						Option.match({
							onNone: missing,
							// Their name heads the page under their face, so the bar carries none.
							onSome: person =>
								({
									content: () => personPage(directory.scheme, person),
									read: READY,
									title: ''
								}) satisfies ColumnOptions<never>
						})
					),
				Session: found => sessionColumn(h, screen, directory, found.id)
			})
	})
}
