import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {countFormat, countOf, inZone} from '@deslop/components/format'
import {browserMark} from '@deslop/components/marks'
import type {Press} from '@deslop/components/model'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {Bars, Key} from '@deslop/components/web/chart'
import {Button} from '@deslop/components/web/controls'
import {Block, BlockLabel, Facts} from '@deslop/components/web/detail'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowFold, RowMore, RowTarget, TableRow} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import {END_SYMBOL, END_WORDS} from './shared.ts'

import {ACTIVITY_TICKS, Fold, foldId, sessionBars} from '#home/screen.ts'
import type {BoardRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

const COLUMNS = {name: {label: 'Session', width: 'minmax(0, 1fr)'}} satisfies Record<string, ColumnOptions>

// A session's last day: accepted requests above the line, refused ones below it, or why there is nothing to draw.
function activity(h: WebHost, screen: ListedScreen, session: BoardRow) {
	const history = Option.getOrUndefined(screen.home.activity)
	const board = Option.getOrUndefined(screen.home.board)
	if (Predicate.isUndefined(history) || Predicate.isUndefined(board)) return undefined
	const bars = sessionBars(session, colors.muted, colors.error)
	return Block(h, {key: 'activity', label: 'Activity'}).children(
		BlockLabel(h, {label: 'Activity · 24h'}),
		history.chart
			? [
					Key(h, [
						{color: colors.muted, label: 'Allowed'},
						{color: colors.error, label: 'Denied'}
					]),
					Bars(h, {
						down: bars.down,
						height: '64px',
						hover: {
							key: session.id,
							read: slot =>
								pipe(
									Array.get(session.counts, slot),
									Option.map(count => ({
										label: momentLabel(board, screen.home.range, slot),
										note:
											count.denied > 0
												? ({text: `${countFormat.format(count.denied)} denied`, tone: 'error'} as const)
												: undefined,
										value: `${countFormat.format(count.allowed)} allowed`
									})),
									Option.toArray
								)
						},
						label: history.label,
						slots: session.counts.length,
						ticks: [
							{label: ACTIVITY_TICKS[0], x: 0},
							{label: ACTIVITY_TICKS[1], x: Number.decrement(session.counts.length)}
						],
						up: bars.up
					})
				]
			: Meta(h, history.label)
	)
}

// What a session holds under its row: its last day, where and on what it runs, when it was last active and when it ends, then End for any browser but this one.
function sessionMore(h: WebHost, screen: ListedScreen, session: BoardRow) {
	return RowMore(h, `${session.id}:more`).children(
		activity(h, screen, session),
		Facts(h, 'facts', [
			{label: 'Device', value: `${session.device} · ${session.browser}`},
			{label: 'Address', value: session.endpoint},
			{label: session.time.label, value: session.time.value},
			{
				label: 'Ends',
				value: session.current
					? 'When you sign out'
					: `${inZone(session.endsAt, 'day')} · in ${countOf(session.daysLeft, 'day', 'days')}`
			}
		]),
		!session.current &&
			screen
				.askEndSession(
					Button(h, {disabled: !screen.canEndSession, variant: 'danger'}).attr('aria-label', session.endLabel),
					'click',
					session.id
				)
				.children(Icon(h, END_SYMBOL, 14), END_WORDS.action)
	)
}

export function sessionRows(h: WebHost, screen: ListedScreen, session: BoardRow) {
	const fold = Fold.cases.Session.make({id: session.id})
	const open = Option.exists(screen.fold, found => foldId(found) === foldId(fold))
	return [
		TableRow(h, {key: session.id, lines: 2}).children(
			Cell(h, COLUMNS.name, {depth: 1, name: true}).children(
				screen.toggle(RowFold(h, {expanded: open, label: `${open ? 'Hide' : 'Show'} ${session.title}`}), 'click', fold),
				Option.match(browserMark(session.browser), {
					onNone: () => Mark(h, {symbol: 'globe'}),
					onSome: source => Mark(h, {plain: true, source})
				}),
				RowTarget(
					h,
					{href: screen.foldHref(fold), open: link => screen.toggle(link, ROW_OPEN, fold)},
					{label: session.activityLabel}
				).children(session.title),
				Meta(h, session.subtitle)
			)
		),
		open && sessionMore(h, screen, session)
	]
}

// The question before a browser session ends; it stays drawn while closed.
export function endingDialog(h: WebHost, screen: ListedScreen) {
	const confirm: Press = Option.match(screen.ending, {
		onNone: () => screen.endingCancel,
		onSome: asked => (el, event) => screen.endSession(el, event, asked.id)
	})
	return {
		actions: [
			screen.endingCancel(Button(h), 'click').children('Cancel'),
			confirm(Button(h, {variant: 'danger'}), 'click').children(END_WORDS.action)
		],
		dismiss: screen.endingCancel,
		label: Option.match(screen.ending, {onNone: () => END_WORDS.action, onSome: found => found.title}),
		open: Option.isSome(screen.ending),
		pending: false,
		text: Option.getOrUndefined(Option.map(screen.ending, Struct.get('description')))
	} satisfies DialogOptions<never>
}
