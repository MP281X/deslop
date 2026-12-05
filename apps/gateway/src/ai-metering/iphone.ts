import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {sectionRows} from '@deslop/components/components'
import type {Absent, SheetOptions} from '@deslop/components/model'

import type {GatewayScreen} from '#app'

import type {PhoneLeaf, PhoneUi} from '#ai-proxy/iphone.ts'

const HEADER = {display: 'flex', flexDirection: 'column', gap: 8} as const
const HEADING = {alignItems: 'center', display: 'flex', flexDirection: 'row', justifyContent: 'space-between'} as const

function noticeWhen(host: Native.H<never>, ui: PhoneUi, show: boolean, text: string) {
	return Boolean.match(show, {onFalse: Array.empty, onTrue: () => [ui.notice(host, text)]})
}

export function ledgerSheet(
	host: Native.H<never>,
	screen: GatewayScreen,
	ui: PhoneUi
): SheetOptions<PhoneLeaf> | Absent {
	if (!screen.ledger.open) return undefined
	if (screen.aiUsage.editor === undefined) {
		return {
			actions: [ui.button(host, {label: 'Close', press: screen.ledger.close})],
			body: ui.view(host, {key: 'ledger', style: HEADER}, [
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
						...sectionRows<Native.H<never>, PhoneLeaf, View.Content<never>>(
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
				...sectionRows<Native.H<never>, PhoneLeaf, View.Content<never>>(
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
				...sectionRows<Native.H<never>, PhoneLeaf, View.Content<never>>(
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
				...noticeWhen(host, ui, screen.aiUsage.loading, 'Loading AI spend…'),
				...noticeWhen(host, ui, screen.aiUsage.rows?.length === 0, 'No AI calls with a recorded payer')
			]),
			dismiss: screen.ledger.close,
			label: 'Provider totals & budgets',
			open: true
		}
	}
	return {
		actions: [
			ui.button(host, {disabled: screen.busy, label: 'Cancel', press: screen.aiUsage.cancelBudget}),
			ui.button(host, {disabled: screen.busy, label: 'Save', press: screen.aiUsage.saveBudget})
		],
		body: ui.form(host, 'monthly-budget', screen.aiUsage.saveBudget, [
			ui.caption(host, screen.aiUsage.editor.label),
			ui.textField(host, {
				disabled: screen.busy,
				input: screen.aiUsage.editBudget,
				keyboard: 'decimal',
				label: 'Monthly amount (USD)',
				placeholder: '0.00',
				value: screen.aiUsage.editor.amount
			}),
			...Array.map(Option.toArray(Option.fromUndefinedOr(screen.aiUsage.editor.error)), text => ui.notice(host, text))
		]),
		dismiss: screen.aiUsage.cancelBudget,
		height: ui.regularSheetHeight,
		label: 'Edit monthly budget',
		open: true,
		pending: screen.busy
	}
}
