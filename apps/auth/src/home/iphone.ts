import {Array, Filter, Function, HashSet, Option, Predicate, pipe} from 'effect'

import {compactCountFormat, countFormat} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, countedSection, fact, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, READY, shownItem} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {
	NO_SESSIONS,
	Pane,
	countOver,
	deniedLabel,
	detailRead,
	indexOf,
	paneId,
	sessionBars,
	sessionLine,
	sessionName,
	spanOf,
	totalOf
} from './screen.ts'
import type {Board, BoardRow, Count} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {memberEntry, personEntry, personPage} from '#people/iphone.ts'
import type {AuthRow} from '#people/screen.ts'
import {SessionGlyph, endItem, endQuestion, sessionDetail} from '#sessions/iphone.ts'

// Apple's system green, by its index among the system colours: the live dot of the browser in hand.
const LIVE_COLOR = 7

// What both columns draw from: the board of the viewer's own sessions over the range, and the other people.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly people: readonly AuthRow[]
	readonly theme: Theme
}

// Denied and total requests, with a live dot on the current session.
function sessionTrail(scheme: Scheme, session: BoardRow, sent: Count) {
	const palette = palettes[scheme]
	return system
		.Stack<never>()
		.key('trail')
		.prop('spacing', 10)
		.children(
			sent.denied > 0 &&
				system
					.Stack<never>()
					.key('denied')
					.prop('spacing', 3)
					.prop('modifiers', [
						Modifier.cases.foregroundStyle.make({style: palette.error}),
						Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
						Modifier.cases.accessibilityLabel.make({label: deniedLabel(sent)})
					])
					.children(
						system.Image<never>().prop('systemName', 'xmark.octagon'),
						system
							.Text<never>()
							.prop('text', countFormat.format(sent.denied))
							.prop('modifiers', [Modifier.cases.monospacedDigit.make({})])
					),
			system
				.Text<never>()
				.key('count')
				.prop('text', countFormat.format(totalOf(sent)))
				.prop('modifiers', [Modifier.cases.monospacedDigit.make({})]),
			session.current
				? system
						.Image<never>()
						.key('live')
						.prop('systemName', 'circle.fill')
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('caption2')}),
							Modifier.cases.foregroundStyle.make({style: systemColor(scheme, LIVE_COLOR)}),

							Modifier.cases.accessibilityLabel.make({label: 'This browser'})
						])
				: undefined
		)
}

// Ending a session is a swipe action. The current session cannot be ended here.
function sessionRow(screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	const sent = countOver(session.counts, spanOf(board, Option.none()))
	const id = paneId(Pane.cases.Session.make({id: session.id}))
	const pending = HashSet.has(screen.endPending, session.id)
	return swipeRow<never>(system, {
		actions: session.current ? [] : [endItem(session, 'list')],
		choose: screen.chooseSession,
		confirmation: endQuestion(screen, session, 'list'),
		content: row<never>(system, theme, {
			action: sessionTrail(theme.scheme, session, sent),
			id,
			mark: SessionGlyph(session),
			name: sessionName(session),
			pending,
			subtitle: sessionLine(session)
		}),
		id,
		pending
	})
}

// Use the total on the folded list or beside a person. A session has its own chart.
function requestChart(
	h: PhoneHost,
	screen: ListedScreen,
	theme: Theme,
	board: Board,
	session: Option.Option<BoardRow>
) {
	const palette = palettes[theme.scheme]
	const counts = Option.match(session, {onNone: () => board.moments, onSome: found => found.counts})
	const chart = {
		...boardAxis(board, screen.home.range),
		...sessionBars(board, session, palette.accent.auth, palette.error)
	}
	return BoardState(h, {
		key: Option.match(session, {onNone: Function.constant('overview'), onSome: found => `detail:${found.id}`}),
		props: {first: board.first, span: screen.home.range},
		view: state => {
			const sent = countOver(
				counts,
				spanOf(
					board,
					Option.flatMap(state.slot, slot => indexOf(board, slot))
				)
			)
			const cell = chartCell<never>(system, theme, {
				chart,
				figures: [
					{
						color: sent.denied > 0 ? palette.error : undefined,
						label: 'Denied',
						value: compactCountFormat.format(sent.denied)
					}
				],
				pick: state.pick,
				range: {
					choose: screen.toolbar.choose,
					ranges: TimeFrame.literals,
					selected: screen.home.range,
					tint: palette.accent.auth
				},
				total: Option.some({unit: 'Requests', value: compactCountFormat.format(totalOf(sent))})
			})
			return Option.match(session, {
				onNone: () => system.Group<never>().children(cell),
				onSome: found => sessionDetail(screen, theme, {chart: cell, session: found})
			})
		}
	})
}

// The home: who is waiting for an answer, then every browser session with what it sent over the range, then every other person with when they joined.
export function home(h: PhoneHost, screen: ListedScreen, directory: Directory, layout: {readonly beside: boolean}) {
	const [members, waiting] = Array.partition(
		directory.people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	const overview = Option.filter(
		directory.board,
		() => !layout.beside || !Option.exists(screen.shown, Pane.isAnyOf(['Session']))
	)
	return list<never>(system, {
		key: 'home',
		rows: [
			...Option.toArray(Option.map(overview, board => requestChart(h, screen, directory.theme, board, Option.none()))),
			Array.isReadonlyArrayNonEmpty(waiting) &&
				section<never>(
					system,
					'answer',
					'',
					Array.map(waiting, person => personEntry(screen, directory.theme, person))
				),
			// An answered read with no sessions says so here, since the detail that also explains it is hidden when folded.
			...Option.toArray(
				Option.map(directory.board, board =>
					countedSection<never>(
						system,
						directory.theme,
						'sessions',
						'Sessions',
						'Requests',
						Array.isReadonlyArrayNonEmpty(board.rows)
							? Array.map(board.rows, session => sessionRow(screen, directory.theme, board, session))
							: fact<never>(system, directory.theme, {
									id: 'no-sessions',
									name: NO_SESSIONS.title,
									subtitle: NO_SESSIONS.cause,
									wrap: true
								})
					)
				)
			),
			Array.isReadonlyArrayNonEmpty(members) &&
				countedSection<never>(
					system,
					directory.theme,
					'people',
					'People',
					'Joined',
					Array.map(members, person => memberEntry(directory.theme, person))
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

function sessionColumn(h: PhoneHost, screen: ListedScreen, directory: Directory, id: BoardRow['id']) {
	const board = Option.getOrUndefined(directory.board)
	if (Predicate.isUndefined(board)) return missing()
	const session = Option.getOrUndefined(Array.findFirst(board.rows, found => found.id === id))
	if (Predicate.isUndefined(session)) return missing()

	return {
		content: () => requestChart(h, screen, directory.theme, board, Option.some(session)),
		read: READY,
		title: sessionName(session)
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the person or session chosen, else this browser, else the first item; while the reads it comes from wait or failed, it says so itself. What fails on an item is an alert, so its page stays.
export function detail(h: PhoneHost, screen: ListedScreen, directory: Directory) {
	const read = detailRead(screen)
	if (!PaneRead.is('Ready')(read)) {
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
									content: () => personPage(directory.theme, person),
									read: READY,
									title: ''
								}) satisfies ColumnOptions<never>
						})
					),
				Session: found => sessionColumn(h, screen, directory, found.id)
			})
	})
}
