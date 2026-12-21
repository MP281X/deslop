import {Array, Option, Predicate} from 'effect'

import {countOf, inZone} from '@deslop/components/format'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {text} from '@deslop/components/native/grouped'
import {MirrorChart, historyTicks} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {fact, foldRow, rowAction, section} from '@deslop/components/native/pane'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'

import {END_SYMBOL, END_WORDS} from './shared.ts'

import type {Board, BoardRow} from '#home/screen.ts'
import {ACTIVITY_TICKS, Fold, foldId, sessionBars} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// The chart's height, which the activity keeps while it loads and when it has nothing to draw, so the facts under it never move.
const ACTIVITY_HEIGHT = 56

// End, asked first in a dialog grown out of its button; the session in use signs out from the account instead.
function endAction(screen: ListedScreen, session: BoardRow) {
	if (session.current) return undefined
	const asked = Option.filter(screen.ending, found => found.id === session.id)
	return confirmFrom<never>(
		system,
		rowAction<never>(
			system,
			{
				destructive: true,
				disabled: !screen.canEndSession,
				label: END_WORDS.action,
				spoken: session.endLabel,
				symbol: END_SYMBOL
			},
			el => screen.askEndSession(el, 'buttonPress', session.id)
		),
		{
			action: END_WORDS.action,
			asked: Option.isSome(asked),
			confirm: (el, event) => screen.endSession(el, event, session.id),
			dismiss: screen.endingCancel,
			symbol: END_SYMBOL,
			...Option.getOrUndefined(Option.map(asked, found => ({message: found.description}))),
			title: Option.match(asked, {onNone: () => END_WORDS.action, onSome: found => found.title})
		}
	)
}

// The open session's last day under its row: the hour axis, its allowed requests above the line and denied below, or why there is nothing to draw, in the same height.
function activity(screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	const detail = Option.getOrUndefined(screen.home.activity)
	if (Predicate.isUndefined(detail)) return undefined
	const palette = iphonePalettes[theme.scheme]
	const frame = [
		Modifier.cases.frame.make({height: Option.some(ACTIVITY_HEIGHT)}),
		Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})
	]
	return system
		.Column<never>()
		.key(`activity:${session.id}`)
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [
			NO_SEPARATOR,
			Modifier.cases.accessibilityElement.make({children: 'ignore'}),
			Modifier.cases.accessibilityLabel.make({label: detail.label})
		])
		.children(
			detail.chart &&
				text(detail.label, [
					Modifier.cases.font.make({textStyle: Option.some('footnote')}),
					Modifier.cases.monospacedDigit.make({}),
					SECONDARY
				]),
			historyTicks(ACTIVITY_TICKS),
			detail.chart
				? MirrorChart<never>({
						...sessionBars(session, palette.ink2, palette.error),
						activity: true,
						readouts: [],
						slots: board.slots,
						span: screen.home.range,
						ticks: []
					}).prop('modifiers', frame)
				: system
						.Text<never>()
						.prop('text', detail.label)
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY, ...frame])
		)
}

// What an open session holds under its row: its last day, where and on what it runs, when it was last active, and when it ends beside End.
export function sessionMore(screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	const ends = session.current
		? 'When you sign out'
		: `${inZone(session.endsAt, 'day')} · in ${countOf(session.daysLeft, 'day', 'days')}`
	return [
		activity(screen, theme, board, session),
		fact<never>(system, theme, {
			id: `${session.id}:device`,
			name: 'Device',
			value: `${session.device} · ${session.browser}`
		}),
		fact<never>(system, theme, {id: `${session.id}:address`, name: 'Address', value: session.endpoint}),
		fact<never>(system, theme, {id: `${session.id}:active`, name: session.time.label, value: session.time.value}),
		// When it ends by itself, and End to end it now.
		fact<never>(system, theme, {
			action: endAction(screen, session),
			id: `${session.id}:ends`,
			name: 'Ends',
			subtitle: ends
		})
	]
}

// A browser session as the shared row: where it runs, its browser and when it was last active; a tap opens its last day and facts under it, a second shuts them.
function sessionRow(
	screen: ListedScreen,
	theme: Theme,
	board: Board,
	session: BoardRow,
	options: {readonly beside: boolean}
) {
	const fold = Fold.cases.Session.make({id: session.id})
	const open = Option.exists(screen.fold, found => foldId(found) === foldId(fold))
	return [
		foldRow<never>(system, theme, {
			expanded: open,
			id: session.id,
			label: session.activityLabel,
			mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'globe'}),
			name: session.title,
			subtitle: `${session.browser} · ${session.current ? session.subtitle : session.time.spoken}`,
			toggle: el => screen.toggle(el, 'buttonPress', fold),
			wrap: true
		}),
		...(open && !options.beside ? sessionMore(screen, theme, board, session) : [])
	]
}

// Each session's row in one section, headed where it stands among other kinds, as in the search's results.
export function sessionRows(
	screen: ListedScreen,
	theme: Theme,
	options: {readonly beside: boolean; readonly title?: string}
) {
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(board)) return []
	return [
		section<never>(
			system,
			'sessions',
			options.title ?? '',
			Array.flatMap(board.rows, session => sessionRow(screen, theme, board, session, {beside: options.beside})),
			Predicate.isUndefined(options.title) ? {} : {count: board.rows.length}
		)
	]
}
