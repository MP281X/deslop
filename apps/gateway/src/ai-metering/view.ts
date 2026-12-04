import {Array, Boolean, Function, Option, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'

import type {GatewayScreen} from '#app'
import type {GatewayUi} from '#view'

import {paneId} from '#gateway/screen.ts'
import type {DirectoryPane} from '#gateway/screen.ts'

const GRAPHS = {display: 'flex', flexDirection: 'column', gap: 16} as const
const HEADING = {alignItems: 'center', display: 'flex', flexDirection: 'row', justifyContent: 'space-between'} as const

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
	const id = paneId(pane)
	return [
		ui.view(host, {key: id, style: GRAPHS}, [
			...notices,
			ui.history(host, {
				...screen.directory.key.report.tokens,
				pointKey: `${id}:${screen.directory.key.report.tokens.pointKey}`
			}),
			ui.history(host, {
				...screen.directory.key.report.cost,
				pointKey: `${id}:${screen.directory.key.report.cost.pointKey}`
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
							onTrue: Function.constant('Done editing')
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
			'Payer totals · selected range',
			Array.map(screen.aiUsage.rows ?? [], row =>
				ui.row(host, {active: false, item: row.item, trailing: ui.metric(host, {trend: row, value: row.item.trailing})})
			)
		),
		...noticeWhen(host, ui, screen.aiUsage.loading, 'Loading AI spend…'),
		...noticeWhen(host, ui, screen.aiUsage.rows?.length === 0, 'No AI calls with a recorded payer')
	]
}
