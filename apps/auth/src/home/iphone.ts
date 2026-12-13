import {Array, Filter, Function, HashSet, Option, pipe} from 'effect'

import {compactCountFormat, countFormat} from '@deslop/components/format'
import type {ToolbarActionOptions} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, fact, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {READY, shownItem} from '@deslop/components/panes'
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
import {endId} from '#sessions/screen.ts'

// Apple's system green, by its index among the system colours: the live dot of the browser in hand.
const LIVE_COLOR = 7

// What both columns draw from: the board of the viewer's own sessions over the range, and the other people.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly people: readonly AuthRow[]
	readonly scheme: Scheme
}

// The range every count is over, as the toolbar's menu: the system's clock, each range checked when chosen.
export function rangeAction(screen: ListedScreen) {
	return {
		id: 'range',
		label: `Range, ${screen.home.range}`,
		menu: Array.map(TimeFrame.literals, range => ({checked: range === screen.home.range, id: range, label: range})),
		nativeSymbol: 'clock'
	} satisfies ToolbarActionOptions
}

// A group's heading: its name, and what its rows' trailing column holds.
function group(key: string, title: string, column: string, rows: Parameters<typeof section<never>>[3]) {
	return system
		.Section<never>()
		.key(key)
		.children(
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(
					system
						.Stack<never>()
						.prop('alignment', 'firstTextBaseline')
						.children(
							system
								.Text<never>()
								.prop('text', title)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('headline'), weight: Option.some('semibold')}),
									Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}})
								]),
							system.Spacer<never>().prop('minLength', 8),
							system
								.Text<never>()
								.prop('text', column)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('footnote')}),
									Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})
								])
						)
				),
			system.Slot<never>().prop('name', 'content').children(rows)
		)
}

// What trails a session's name: the refused among its requests in the error colour, how many it sent, and this browser's live dot or End, which asks from the row as its swipe does.
function sessionTrail(
	screen: ListedScreen,
	scheme: Scheme,
	session: BoardRow,
	sent: Count,
	options: {readonly pending: boolean}
) {
	const palette = palettes[scheme]
	const name = sessionName(session)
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
							Modifier.cases.frame.make({width: Option.some(28)}),
							Modifier.cases.accessibilityLabel.make({label: 'This browser'})
						])
				: screen.chooseSession(
						system
							.Button<never>()
							.key('end')
							.prop('label', `End ${name}`)
							.prop('systemImage', 'rectangle.portrait.and.arrow.right')
							.prop('modifiers', [
								Modifier.cases.labelStyle.make({style: 'iconOnly'}),
								Modifier.cases.accessibilityLabel.make({label: `End ${name}`}),
								Modifier.cases.buttonStyle.make({style: 'glass'}),
								Modifier.cases.buttonBorderShape.make({shape: 'circle'}),
								Modifier.cases.tint.make({tint: palette.secondary}),
								Modifier.cases.disabled.make({disabled: options.pending})
							]),
						'buttonPress',
						() => (options.pending ? Option.none() : Option.some(endId('list', session.id)))
					)
		)
}

// A session's row: its device, its browser and device over where it is from, and what trails it. Any session but this browser's also ends by a trailing swipe; both ask from the row, and while it ends the row waits in place.
function sessionRow(screen: ListedScreen, scheme: Scheme, board: Board, session: BoardRow) {
	const sent = countOver(session.counts, spanOf(board, Option.none()))
	const id = paneId(Pane.cases.Session.make({id: session.id}))
	const pending = HashSet.has(screen.endPending, session.id)
	return swipeRow<never>(system, {
		actions: session.current ? [] : [endItem(session, 'list')],
		choose: screen.chooseSession,
		confirmation: endQuestion(screen, session, 'list'),
		content: row<never>(system, {
			action: sessionTrail(screen, scheme, session, sent, {pending}),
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

// The home: who is waiting for an answer, then every browser session with what it sent over the range, then every other person with when they joined.
export function home(screen: ListedScreen, directory: Directory, layout: {readonly beside: boolean}) {
	const [members, waiting] = Array.partition(
		directory.people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	return list<never>(system, {
		key: 'home',
		rows: [
			Array.isReadonlyArrayNonEmpty(waiting) &&
				section<never>(
					system,
					'answer',
					'',
					Array.map(waiting, person => personEntry(screen, directory.scheme, person))
				),
			// An answered read with no sessions says so here, since the detail that also explains it is hidden when folded.
			...Option.toArray(
				Option.map(directory.board, board =>
					group(
						'sessions',
						'Sessions',
						'Requests',
						Array.isReadonlyArrayNonEmpty(board.rows)
							? Array.map(board.rows, session => sessionRow(screen, directory.scheme, board, session))
							: fact<never>(system, {
									id: 'no-sessions',
									name: NO_SESSIONS.title,
									subtitle: NO_SESSIONS.cause,
									wrap: true
								})
					)
				)
			),
			Array.isReadonlyArrayNonEmpty(members) &&
				group(
					'people',
					'People',
					'Joined',
					Array.map(members, person => memberEntry(person))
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

// A session's page: its requests over the range heading their chart, then where it is from and End Session. Over the list it carries the range; beside the list, the list's own chart does.
function sessionColumn(h: PhoneHost, screen: ListedScreen, directory: Directory, id: BoardRow['id']) {
	const board = Option.getOrUndefined(directory.board)
	if (board === undefined) return missing()
	const session = Option.getOrUndefined(Array.findFirst(board.rows, found => found.id === id))
	if (session === undefined) return missing()

	const palette = palettes[directory.scheme]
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
							// Over the list it carries the range as the pull-down beside its figure; beside the list, the list's toolbar does.
							range: layout.beside
								? undefined
								: {
										choose: screen.toolbar.choose,
										ranges: TimeFrame.literals,
										selected: screen.home.range,
										tint: palette.accent.auth
									},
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
