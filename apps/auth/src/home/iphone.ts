import {Array, Filter, Function, HashSet, Option, Predicate, pipe} from 'effect'

import {countOf, figureText} from '@deslop/components/format'
import {command, swipeRow} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {countedSection, fact, list, meter, opensMark, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {PaneRead, READY, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import {NO_SESSIONS, Pane, daysLeftFigure, detailRead, paneId, sessionName} from './screen.ts'
import type {Board, BoardRow} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {memberEntry, personPage, removeAccessory, requestEntry} from '#people/iphone.ts'
import type {AuthRow} from '#people/screen.ts'
import {endItem, endQuestion, sessionDetail} from '#sessions/iphone.ts'
import {deviceSymbol, IDLE_DAYS} from '#sessions/shared.ts'

// What both columns draw from: the board of the viewer's own sessions over the range, and the people.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly people: readonly AuthRow[]
	readonly theme: Theme
}

function sessionRow(screen: ListedScreen, theme: Theme, session: BoardRow, layout: ColumnLayout) {
	const days = countOf(session.daysLeft, 'day', 'days')
	const end = system
		.Stack<never>()
		.prop('spacing', 8)
		.children(
			meter<never>(system, theme.scheme, session.daysLeft / IDLE_DAYS, {label: `Ends in ${days}`, ring: 18}),
			system
				.Text<never>()
				.prop('text', figureText(daysLeftFigure(session.daysLeft, '')))
				.prop('modifiers', [
					SECONDARY,
					Modifier.cases.monospacedDigit.make({}),
					Modifier.cases.accessibilityHidden.make({hidden: true})
				]),
			!layout.beside && opensMark<never>(system, 'inside')
		)
	const id = paneId(Pane.cases.Session.make({id: session.id}))
	const pending = HashSet.has(screen.endPending, session.id)
	return swipeRow<never>(system, {
		actions: session.current ? [] : [endItem(session, 'list')],
		choose: screen.chooseSession,
		confirmation: endQuestion(screen, session, 'list'),
		content: row<never>(system, theme, {
			action: end,
			id,
			mark: LogoTile<never>(system, {
				scheme: theme.scheme,
				state: session.active ? 'healthy' : 'inactive',
				symbol: deviceSymbol(session.device)
			}),
			name: sessionName(session),
			pending,
			subtitle: session.active ? 'Active' : 'Idle',
			subtitleColor: session.active ? iphonePalettes[theme.scheme].healthy : undefined,
			subtitleDetail: pipe(
				[...Option.toArray(session.seen), ...(session.current ? ['This browser'] : [])],
				Array.map(activity => ` · ${activity}`),
				Array.join('')
			)
		}),
		id,
		pending
	})
}

// The home: who is waiting for an answer, then everyone else with their state, then every browser session with its time left.
export function home(screen: ListedScreen, directory: Directory, layout: ColumnLayout) {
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
					'Access requests',
					Array.map(waiting, person => requestEntry(screen, directory.theme, person))
				),
			Array.isReadonlyArrayNonEmpty(members) &&
				section<never>(
					system,
					'people',
					'People',
					Array.map(members, person => memberEntry(screen, directory.theme, person))
				),
			// An answered read with no sessions says so here, since the detail that also explains it is hidden when folded.
			...Option.toArray(
				Option.map(directory.board, board =>
					countedSection<never>(
						system,
						directory.theme,
						'sessions',
						countOf(board.rows.length, 'session', 'sessions'),
						'Ends in',
						Array.isReadonlyArrayNonEmpty(board.rows)
							? Array.map(board.rows, session => sessionRow(screen, directory.theme, session, layout))
							: fact<never>(system, directory.theme, {
									id: 'no-sessions',
									name: NO_SESSIONS.title,
									subtitle: NO_SESSIONS.cause,
									wrap: true
								})
					)
				)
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
		accessory:
			!session.current &&
			confirmFrom<never>(
				system,
				command<never>(
					system,
					{...endItem(session, 'page'), disabled: HashSet.has(screen.endPending, session.id)},
					screen.chooseSession,
					{icon: true}
				),
				endQuestion(screen, session, 'page')
			),
		content: () => sessionDetail(h, screen, directory.theme, board, session),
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
						Array.findFirst(person => person.id === found.id),
						Option.match({
							onNone: missing,
							// Their name heads the page under their face, so the bar carries none; Remove is its button.
							onSome: person =>
								({
									accessory: removeAccessory(screen, person),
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
