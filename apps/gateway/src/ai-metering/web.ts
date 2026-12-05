import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {SheetOptions} from '@deslop/components/model'
import {LogoTile} from '@deslop/components/web/tile'

import type {GatewayScreen} from '#app'

import {webSection} from '#ai-proxy/web.ts'
import type {WebLeaf, WebUi} from '#ai-proxy/web.ts'

const BUDGET = 'monthly-budget'
const COLUMN = {display: 'flex', flexDirection: 'column', gap: 16} as const
const HEADING = {
	alignItems: 'center',
	display: 'flex',
	flexDirection: 'row',
	gap: 12,
	justifyContent: 'space-between'
} as const

// One dialog for the totals and the budget being edited, so it stays in place as its body changes.
export function ledgerSheet(host: Html.H<never>, screen: GatewayScreen, ui: WebUi): SheetOptions<WebLeaf> {
	if (screen.aiUsage.editor === undefined) {
		return {
			actions: ui.button(host, {label: 'Close', press: screen.ledger.close}),
			body: ui.view(host, {key: 'ledger', style: COLUMN}, [
				...Array.map(Option.toArray(Option.fromUndefinedOr(screen.aiUsage.budgets)), budgets =>
					ui.view(host, {key: 'monthly-budgets', style: COLUMN}, [
						ui.view(host, {style: HEADING}, [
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
						...webSection(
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
				...webSection(
					host,
					ui,
					'provider-totals',
					'Provider totals · selected range',
					Array.map(screen.aiUsage.providers ?? [], row =>
						ui.row(host, {
							active: false,
							cover: pipe(
								Option.fromUndefinedOr(row.provider),
								Option.map(provider => LogoTile(host, {source: ui.logos[provider], tint: 'currentColor'})),
								Option.getOrUndefined
							),
							item: {id: row.id, line: `${row.tokens} tokens`, title: row.title, trailing: row.cost}
						})
					)
				),
				...Array.map(Option.toArray(Option.fromUndefinedOr(screen.aiUsage.problem)), text =>
					ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => screen.aiUsage.retry)))
				),
				...webSection(
					host,
					ui,
					'payers',
					'Payer totals · selected range',
					Array.map(screen.aiUsage.rows ?? [], row =>
						ui.row(host, {
							active: false,
							item: row.item,
							trailing: ui.metric(host, {trend: row, value: row.item.trailing})
						})
					)
				),
				...Boolean.match(screen.aiUsage.loading, {
					onFalse: Array.empty,
					onTrue: () => [ui.message(host, 'Loading AI spend…', [])]
				}),
				...Boolean.match(screen.aiUsage.rows?.length === 0, {
					onFalse: Array.empty,
					onTrue: () => [ui.paragraph(host, 'No AI calls with a recorded payer')]
				})
			]),
			dismiss: screen.ledger.close,
			label: 'Provider totals & budgets',
			open: screen.ledger.open
		}
	}
	return {
		actions: [
			ui.button(host, {disabled: screen.busy, label: 'Cancel', press: screen.aiUsage.cancelBudget}),
			ui.button(host, {
				disabled: screen.busy,
				form: BUDGET,
				label: Boolean.match(screen.busy, {onFalse: Function.constant('Save'), onTrue: Function.constant('Saving…')}),
				press: screen.aiUsage.saveBudget
			})
		],
		body: ui.form(host, BUDGET, screen.aiUsage.saveBudget, [
			ui.caption(host, `${screen.aiUsage.editor.label} · ${screen.aiUsage.month}`),
			ui.textField(host, {
				disabled: screen.busy,
				input: screen.aiUsage.editBudget,
				keyboard: 'decimal',
				label: 'Monthly amount (USD)',
				placeholder: '0.00',
				value: screen.aiUsage.editor.amount
			}),
			...Array.map(Option.toArray(Option.fromUndefinedOr(screen.aiUsage.editor.error)), text =>
				ui.paragraph(host, text, true)
			)
		]),
		dismiss: screen.aiUsage.cancelBudget,
		height: ui.regularSheetHeight,
		label: 'Edit monthly budget',
		open: screen.ledger.open,
		pending: screen.busy
	}
}
