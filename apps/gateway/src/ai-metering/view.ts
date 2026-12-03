import {Array, Boolean, Function, Number, Option, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'
import {colors, styles} from '@deslop/components/styles'
import {countOf} from '@deslop/runtime/shared/format'

import type {GatewayScreen} from '#app'
import type {GatewayUi} from '#view'

import {paneId} from '#gateway/screen.ts'
import type {DirectoryPane} from '#gateway/screen.ts'

const GRAPHS = {display: 'flex', flexDirection: 'column', gap: 16} as const
const HEADING = {alignItems: 'center', display: 'flex', flexDirection: 'row', justifyContent: 'space-between'} as const
const LABEL = {alignItems: 'center', display: 'flex', flexDirection: 'row', gap: 6} as const
const SCALE_STYLE = {display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minWidth: 48} as const
const PLOT = {
	alignItems: 'flex-end',
	borderBottomColor: colors.rule,
	borderBottomStyle: 'solid',
	borderBottomWidth: 1,
	borderTopColor: colors.rule,
	borderTopStyle: 'solid',
	borderTopWidth: 1,
	display: 'flex',
	flex: 1,
	flexDirection: 'row',
	height: 96
} as const
const BAR = {backgroundColor: colors.info, opacity: 0.8, width: '75%'} as const
const FIGURE = {...styles.body, fontWeight: '600'} as const

function noticeWhen<H, C, S>(host: H, ui: GatewayUi<H, C, S>, show: boolean, text: string) {
	return Boolean.match(show, {onFalse: Array.empty, onTrue: () => [ui.notice(host, text)]})
}

export function keyDetail<H, C, S>(
	host: H,
	ui: GatewayUi<H, C, S>,
	screen: GatewayScreen,
	pane: typeof DirectoryPane.cases.Key.Type
) {
	if (screen.directory.key.loading) return [ui.notice(host, 'Loading key usage…')]
	const notices = pipe(
		Option.fromUndefinedOr(screen.directory.key.problem),
		Option.map(text =>
			ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => screen.directory.key.retry)))
		),
		Option.toArray
	)
	if (screen.directory.key.report === undefined) return notices
	if (Option.isNone(screen.directory.key.report.key)) {
		return [...notices, ui.empty(host, {line: 'No key saved', mark: ''})]
	}
	if (!screen.directory.key.report.hasCalls) {
		return [...notices, ui.empty(host, {line: 'No calls for this key in this range', mark: ''})]
	}
	const values = Array.map(screen.directory.key.report.tokens.values, value =>
		Option.getOrElse(value, Function.constant(0))
	)
	const peak = Array.reduce(values, 0, Number.max)
	const cost = screen.directory.key.report.cost
	return [
		ui.view(host, {key: paneId(pane), style: GRAPHS}, [
			...notices,
			ui.view(host, {style: HEADING}, [
				ui.view(host, {style: LABEL}, [ui.tokenMark(host), ui.text(host, FIGURE, 'Tokens')]),
				ui.text(host, FIGURE, screen.directory.key.report.tokens.label)
			]),
			ui.view(host, {style: {display: 'flex', flexDirection: 'row', gap: 8}}, [
				ui.view(host, {style: SCALE_STYLE}, [
					ui.caption(host, Boolean.match(peak > 0, {onFalse: Function.constant(''), onTrue: () => countOf(peak)})),
					ui.caption(host, '0')
				]),
				ui.view(
					host,
					{decorative: true, style: PLOT},
					Array.map(values, (value, index) =>
						ui.view(
							host,
							{key: `token:${index}`, style: {alignItems: 'center', display: 'flex', flex: 1, minWidth: 0}},
							[ui.view(host, {style: {...BAR, height: (94 * value) / Number.max(1, peak)}}, [])]
						)
					)
				)
			]),
			ui.view(host, {style: HEADING}, [
				ui.view(host, {style: LABEL}, [
					ui.view(host, {decorative: true}, [ui.text(host, styles.figure, '$')]),
					ui.text(host, FIGURE, 'Cost')
				]),
				ui.text(host, FIGURE, cost.summary)
			]),
			...Boolean.match(screen.directory.key.report.hasMeasuredCost, {
				onFalse: () => [ui.caption(host, 'No measured cost')],
				onTrue: () => [
					ui.view(host, {style: {display: 'flex', flexDirection: 'row', gap: 8}}, [
						ui.view(host, {style: SCALE_STYLE}, [ui.caption(host, cost.max), ui.caption(host, cost.zero)]),
						ui.costTrace(host, cost, `${paneId(pane)}:${cost.key}`)
					]),
					ui.view(
						host,
						{style: {...HEADING, paddingLeft: 56}},
						Array.map(cost.ruler, label => ui.caption(host, label))
					)
				]
			})
		])
	]
}

export function ledgerBody<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	return [
		...Array.map(Option.toArray(Option.fromUndefinedOr(screen.aiUsage.budgets)), budgets =>
			ui.view(host, {key: 'monthly-budgets', style: {display: 'flex', flexDirection: 'column', gap: 8}}, [
				ui.view(host, {style: {...HEADING, gap: 12}}, [
					ui.caption(host, `${screen.aiUsage.month} budgets`),
					ui.button(host, {
						disabled: screen.busy || screen.aiUsage.budgetReadOnly,
						label: Boolean.match(screen.aiUsage.choosingBudget, {
							onFalse: Function.constant('Edit'),
							onTrue: Function.constant('Done')
						}),
						press: screen.aiUsage.chooseBudget
					})
				]),
				...sectionRows(
					host,
					ui,
					'payers-this-month',
					'',
					pipe(
						budgets,
						Array.filter(budget => budget.listed || screen.aiUsage.choosingBudget),
						Array.map(budget =>
							ui.row(host, {
								active: false,
								item: budget.item,
								select: (el, event) => screen.aiUsage.openBudget(el, event, budget.payer)
							})
						)
					)
				)
			])
		),
		...sectionRows(
			host,
			ui,
			'provider-totals',
			'Provider totals · selected range',
			Array.map(screen.aiUsage.providers ?? [], row =>
				ui.row(host, {
					active: false,
					item: {id: row.id, line: `${row.tokens} tokens`, title: row.title, trailing: row.cost}
				})
			)
		),
		...pipe(
			Option.fromUndefinedOr(screen.aiUsage.problem),
			Option.map(text =>
				ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => screen.aiUsage.retry)))
			),
			Option.toArray
		),
		...sectionRows(
			host,
			ui,
			'payers',
			'Payer totals · entire range',
			Array.map(screen.aiUsage.rows ?? [], row =>
				ui.row(host, {active: false, item: row.item, trailing: ui.metric(host, {trend: row, value: row.item.trailing})})
			)
		),
		...noticeWhen(host, ui, screen.aiUsage.loading, 'Loading AI spend…'),
		...noticeWhen(host, ui, screen.aiUsage.rows?.length === 0, 'No AI calls with a recorded payer')
	]
}
