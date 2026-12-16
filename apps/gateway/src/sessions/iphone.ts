import {Array, HashSet, Number, Option, Predicate} from 'effect'

import {browserMark} from '@deslop/components/marks'
import {Control} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {MirrorChart, historyTicks} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {fact} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import {endId} from './screen.ts'
import type {Ending} from './screen.ts'
import {deviceSymbol} from './shared.ts'

import type {Board, BoardRow} from '#home/screen.ts'
import {NO_SESSIONS, axisLabels, sessionBars, sessionName} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

export function endItem(session: BoardRow, from: Ending['from']) {
	return Control.cases.Command.make({
		destructive: true,
		id: endId(from, session.id),
		label: from === 'list' ? 'End' : 'End Session',
		symbol: Option.some('rectangle.portrait.and.arrow.right')
	})
}

// The question before a session ends, opened from where it was asked: its row in the list, or the button on its page.
export function endQuestion(screen: ListedScreen, session: BoardRow, from: Ending['from']) {
	return {
		action: 'End Session',
		asked: Option.exists(screen.ending, asked => asked.id === session.id && asked.from === from),
		confirm: (el, event) => screen.endSession(el, event, session.id),
		dismiss: screen.endingCancel,
		title: `End ${sessionName(session)} session?`
	} satisfies AnchoredConfirmation
}

function sessionRow(
	screen: ListedScreen,
	theme: Theme,
	board: Board,
	session: BoardRow,
	options: {readonly last: boolean}
) {
	const pending = HashSet.has(screen.endPending, session.id)
	const palette = iphonePalettes[theme.scheme]
	const ticks = axisLabels(board)
	const label = `${sessionName(session)}, ${session.endpoint}, ${session.current ? 'This browser, ' : ''}${session.time.spoken}`
	const source = browserMark(session.browser)
	return swipeRow<never>(system, {
		actions: session.current || !screen.canEndSession ? [] : [endItem(session, 'list')],
		choose: screen.chooseSession,
		confirmation: endQuestion(screen, session, 'list'),
		content: system
			.Stack<never>()
			.key(session.id)
			.prop('spacing', 8)
			.prop('modifiers', [
				Modifier.cases.accessibilityElement.make({children: 'combine'}),
				Modifier.cases.accessibilityLabel.make({label})
			])
			.children(
				system
					.Image<never>()
					.prop('systemName', deviceSymbol(session.device))
					.prop('modifiers', [Modifier.cases.frame.make({width: Option.some(18)})]),
				Option.match(source, {
					onNone: () => system.Image<never>().prop('systemName', 'globe'),
					onSome: uri =>
						system.sourceImage<never>(uri, [
							Modifier.cases.frame.make({height: Option.some(18), width: Option.some(18)})
						])
				}),
				system
					.Text<never>()
					.prop('text', session.endpoint)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('caption')}),
						Modifier.cases.frame.make({alignment: Option.some('leading'), width: Option.some(92)})
					]),
				board.hasActivity
					? system
							.Column<never>()
							.prop('spacing', 4)
							.children(
								MirrorChart<never>({
									...sessionBars(session, palette.healthy, palette.error),
									activity: true,
									readouts: [],
									slots: board.slots,
									span: screen.home.range,
									ticks: []
								}).prop('modifiers', [
									Modifier.cases.frame.make({height: Option.some(27), maxWidth: Option.some(Infinity)})
								]),
								options.last && historyTicks(Array.filter(ticks, (_tick, index) => index !== 1))
							)
					: system.Text<never>().prop('text', session.time.short),
				pending && system.Progress<never>()
			),
		id: session.id,
		pending
	})
}

export function sessionRows(screen: ListedScreen, theme: Theme) {
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(board) || Array.isReadonlyArrayEmpty(board.rows)) {
		return [fact<never>(system, theme, {id: 'empty', name: NO_SESSIONS.title, wrap: true})]
	}
	return Array.map(board.rows, (session, index) =>
		sessionRow(screen, theme, board, session, {last: index === Number.decrement(board.rows.length)})
	)
}
