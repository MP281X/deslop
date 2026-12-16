import {Array, HashSet, Option, Predicate} from 'effect'

import {browserMark} from '@deslop/components/marks'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {MirrorChart, historyTicks} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {fact} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import {deviceSymbol} from './shared.ts'

import type {Board, BoardRow} from '#home/screen.ts'
import {ACTIVITY_TICKS, NO_SESSIONS, sessionBars} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

function endButton(screen: ListedScreen, theme: Theme, session: BoardRow) {
	if (session.current) return undefined
	const asked = Option.filter(screen.ending, found => found.id === session.id)
	return confirmFrom<never>(
		system,
		screen.askEndSession(
			system
				.Button<never>()
				.prop('buttonRole', 'destructive')
				.prop('modifiers', [
					Modifier.cases.buttonStyle.make({style: 'plain'}),
					Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].error}),
					Modifier.cases.accessibilityLabel.make({label: session.endLabel}),
					Modifier.cases.disabled.make({disabled: !screen.canEndSession})
				])
				.children(
					system
						.Text<never>()
						.prop('text', 'End')
						.prop('modifiers', [
							Modifier.cases.frame.make({minHeight: Option.some(44), minWidth: Option.some(44)}),
							Modifier.cases.contentShape.make({shape: 'rectangle'})
						])
				),
			'buttonPress',
			session.id
		),
		{
			action: 'End Session',
			asked: Option.isSome(asked),
			confirm: (el, event) => screen.endSession(el, event, session.id),
			dismiss: screen.endingCancel,
			...Option.getOrUndefined(Option.map(asked, found => ({message: found.description}))),
			title: 'End Session?'
		}
	)
}

function activity(screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	const detail = Option.getOrUndefined(screen.home.activity)
	if (Predicate.isUndefined(detail)) return undefined
	const palette = iphonePalettes[theme.scheme]
	return system
		.Column<never>()
		.prop('spacing', 8)
		.prop('modifiers', [
			Modifier.cases.padding.make({all: Option.some(12)}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(12),
				shape: Option.some('roundedRectangle'),
				style: palette.canvas
			})
		])
		.children(
			system
				.Stack<never>()
				.prop('modifiers', [SECONDARY, Modifier.cases.font.make({textStyle: Option.some('caption')})])
				.children(
					system.Image<never>().prop('systemName', deviceSymbol(session.device)),
					system.Text<never>().prop('text', session.endpoint),
					system.Spacer<never>().prop('minLength', 0)
				),
			detail.chart && historyTicks(ACTIVITY_TICKS),
			detail.chart
				? MirrorChart<never>({
						...sessionBars(session, palette.new, palette.error),
						activity: true,
						readouts: [],
						slots: board.slots,
						span: screen.home.range,
						ticks: []
					}).prop('modifiers', [
						Modifier.cases.frame.make({height: Option.some(56), maxWidth: Option.some(Infinity)}),
						Modifier.cases.accessibilityElement.make({children: 'ignore'}),
						Modifier.cases.accessibilityLabel.make({label: detail.label})
					])
				: system
						.Text<never>()
						.prop('text', detail.label)
						.prop('modifiers', [SECONDARY, Modifier.cases.font.make({textStyle: Option.some('subheadline')})])
		)
}

function sessionRow(screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	const pending = HashSet.has(screen.endPending, session.id)
	const expanded = Option.contains(screen.expanded, session.id)
	const label = `${session.activityLabel}, ${expanded ? 'Hide' : 'Show'} activity`
	const mark = Option.match(browserMark(session.browser), {
		onNone: () => system.Image<never>().prop('systemName', 'globe'),
		onSome: uri =>
			system.sourceImage<never>(uri, [Modifier.cases.frame.make({height: Option.some(24), width: Option.some(24)})])
	})
	const open = screen.toggleActivity(
		system
			.Button<never>()
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				Modifier.cases.accessibilityLabel.make({label})
			])
			.children(
				fact<never>(system, theme, {
					action:
						session.current &&
						system
							.Image<never>()
							.prop('systemName', 'checkmark.circle')
							.prop('modifiers', [Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].new})]),
					id: session.id,
					mark,
					name: session.title,
					subtitle: session.subtitle
				}).prop('modifiers', [
					Modifier.cases.frame.make({
						alignment: Option.some('leading'),
						maxWidth: Option.some(Infinity),
						minHeight: Option.some(44)
					}),
					Modifier.cases.contentShape.make({shape: 'rectangle'})
				])
			),
		'buttonPress',
		session.id
	)
	return system
		.Column<never>()
		.key(session.id)
		.prop('spacing', 8)
		.prop('modifiers', [Modifier.cases.rowAnchor.make({key: session.id})])
		.children(
			system
				.Stack<never>()
				.prop('spacing', 8)
				.children(open, pending ? system.Progress<never>() : endButton(screen, theme, session)),
			expanded && activity(screen, theme, board, session)
		)
}

export function sessionRows(screen: ListedScreen, theme: Theme) {
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(board) || Array.isReadonlyArrayEmpty(board.rows)) {
		return [fact<never>(system, theme, {id: 'empty', name: NO_SESSIONS.title, wrap: true})]
	}
	return Array.map(board.rows, session => sessionRow(screen, theme, board, session))
}
