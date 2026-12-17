import {Array, Option, Predicate} from 'effect'

import {browserMark} from '@deslop/components/marks'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {MirrorChart, historyTicks} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MONO_LINE, row, rowAction, section} from '@deslop/components/native/pane'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'

import {END_WORDS} from './shared.ts'

import type {Board, BoardRow} from '#home/screen.ts'
import {ACTIVITY_TICKS, sessionBars} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// The chart's height, which the activity keeps while it loads and when it has nothing to draw, so the rows under it never move.
const ACTIVITY_HEIGHT = 56

// End, asked first in a dialog grown out of the row; the session that is in use signs out from the account menu instead.
function endAction(screen: ListedScreen, session: BoardRow) {
	if (session.current) return undefined
	const asked = Option.filter(screen.ending, found => found.id === session.id)
	return confirmFrom<never>(
		system,
		rowAction<never>(
			system,
			{
				disabled: !screen.canEndSession,
				label: END_WORDS.action,
				secondary: true,
				spoken: session.endLabel,
				symbol: 'rectangle.portrait.and.arrow.right'
			},
			el => screen.askEndSession(el, 'buttonPress', session.id)
		),
		{
			action: END_WORDS.confirm,
			asked: Option.isSome(asked),
			confirm: (el, event) => screen.endSession(el, event, session.id),
			dismiss: screen.endingCancel,
			symbol: 'rectangle.portrait.and.arrow.right',
			...Option.getOrUndefined(Option.map(asked, found => ({message: found.description}))),
			title: END_WORDS.title
		}
	)
}

// The chosen session's last day under its row: the hour axis, then its allowed requests above the line and denied below, or why there is nothing to draw, in the same height.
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
		.prop('modifiers', [NO_SEPARATOR])
		.children(
			// Where it runs, and Hide: the list reports no second tap on a chosen row, so the activity closes from here.
			system
				.Stack<never>()
				.prop('spacing', 8)
				.children(
					system.Text<never>().prop('text', session.endpoint).prop('modifiers', [MONO_LINE, SECONDARY]),
					system.Spacer<never>(),
					rowAction<never>(
						system,
						{disabled: false, label: 'Hide', secondary: true, spoken: 'Hide activity', symbol: 'chevron.up'},
						el => screen.toggleActivity(el, 'buttonPress', session.id)
					)
				),
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 6)
				.prop('modifiers', [
					Modifier.cases.accessibilityElement.make({children: 'ignore'}),
					Modifier.cases.accessibilityLabel.make({label: detail.label})
				])
				.children(
					historyTicks(ACTIVITY_TICKS),
					detail.chart
						? MirrorChart<never>({
								...sessionBars(session, palette.progress, palette.error),
								activity: true,
								readouts: [],
								slots: board.slots,
								span: screen.home.range,
								ticks: []
							}).prop('modifiers', frame)
						: system
								.Text<never>()
								.prop('text', detail.label)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
									SECONDARY,
									...frame
								])
				)
		)
}

// A browser session as the shared row: its browser's mark, where it runs and when it was last active, End trailing; selecting it shows its last day under it.
function sessionRow(screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	return [
		row<never>(system, theme, {
			action: endAction(screen, session),
			id: session.id,
			label: session.activityLabel,
			mark: LogoTile<never>(system, {
				...Option.match(browserMark(session.browser), {onNone: () => ({}), onSome: source => ({source})}),
				scheme: theme.scheme,
				symbol: 'globe'
			}),
			name: session.title,
			subtitle: session.subtitle
		}),
		Option.contains(screen.expanded, session.id) && activity(screen, theme, board, session)
	]
}

export function sessionRows(screen: ListedScreen, theme: Theme) {
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(board)) return []
	return [
		section<never>(
			system,
			'sessions',
			'',
			Array.flatMap(board.rows, session => sessionRow(screen, theme, board, session))
		)
	]
}
