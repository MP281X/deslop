import {Array, Filter, Function, HashSet, Option, Predicate, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {Modifier} from '@deslop/components/native/modifiers'
import {countedSection, fact, list, row, section} from '@deslop/components/native/pane'
import {rangeMenu} from '@deslop/components/native/range'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system, neutralTint} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {PaneRead, READY, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {NO_SESSIONS, Pane, detailRead, paneId, sessionName} from './screen.ts'
import type {SessionRow} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {memberEntry, personEntry, personPage} from '#people/iphone.ts'
import type {AuthRow} from '#people/screen.ts'
import {endItem, endQuestion, sessionDetail} from '#sessions/iphone.ts'
import {deviceSymbol} from '#sessions/shared.ts'

export type Directory = {
	readonly people: readonly AuthRow[]
	readonly sessions: Option.Option<readonly SessionRow[]>
	readonly theme: Theme
}

// Ending a session is a swipe action. The current session cannot be ended here.
function sessionRow(screen: ListedScreen, theme: Theme, session: SessionRow) {
	const id = paneId(Pane.cases.Session.make({id: session.id}))
	const pending = HashSet.has(screen.endPending, session.id)
	return swipeRow<never>(system, {
		actions: session.current ? [] : [endItem(session, 'list')],
		choose: screen.chooseSession,
		confirmation: endQuestion(screen, session, 'list'),
		content: row<never>(system, theme, {
			id,
			mark: LogoTile<never>(system, {
				scheme: theme.scheme,
				symbol: deviceSymbol(session.device),
				tint: iphonePalettes[theme.scheme].ink2
			}),
			name: sessionName(session),
			pending,
			subtitle: Option.match(session.seen, {
				onNone: () => session.address,
				onSome: age => `${session.address} · ${age}`
			}),
			value: countFormat.format(session.requests)
		}),
		id,
		pending
	})
}

function controls(screen: ListedScreen, theme: Theme) {
	return (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>()).children(
		...Option.toArray(
			Option.map(screen.idle, idle =>
				confirmFrom<never>(
					system,
					idle.ask(
						system
							.Button<never>()
							.prop('label', idle.label)
							.prop('modifiers', [
								neutralTint,
								Modifier.cases.buttonStyle.make({style: 'glass'}),
								Modifier.cases.disabled.make({disabled: idle.pending})
							]),
						'buttonPress'
					),
					{
						action: idle.action,
						asked: idle.asked,
						confirm: idle.confirm,
						dismiss: screen.endingCancel,
						message: idle.description,
						title: idle.title
					}
				)
			)
		),
		!theme.large && system.Spacer<never>(),
		rangeMenu<never>(system, {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.home.range})
	)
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
					Array.map(waiting, person => personEntry(screen, directory.theme, person))
				),
			// An answered read with no sessions says so here, since the detail that also explains it is hidden when folded.
			...Option.toArray(
				Option.map(directory.sessions, sessions =>
					countedSection<never>(system, directory.theme, 'sessions', 'Sessions', 'Requests', [
						controls(screen, directory.theme),
						...(Array.isReadonlyArrayNonEmpty(sessions)
							? Array.map(sessions, session => sessionRow(screen, directory.theme, session))
							: [
									fact<never>(system, directory.theme, {
										id: 'no-sessions',
										name: NO_SESSIONS.title,
										subtitle: NO_SESSIONS.cause,
										wrap: true
									})
								])
					])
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

function sessionColumn(screen: ListedScreen, directory: Directory, id: SessionRow['id']) {
	const sessions = Option.getOrUndefined(directory.sessions)
	if (Predicate.isUndefined(sessions)) return missing()
	const session = Option.getOrUndefined(Array.findFirst(sessions, found => found.id === id))
	if (Predicate.isUndefined(session)) return missing()

	return {
		content: () => sessionDetail(screen, directory.theme, session),
		read: READY,
		title: sessionName(session)
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the person or session chosen, else this browser, else the first item; while the reads it comes from wait or failed, it says so itself. What fails on an item is an alert, so its page stays.
export function detail(screen: ListedScreen, directory: Directory) {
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
				Session: found => sessionColumn(screen, directory, found.id)
			})
	})
}
