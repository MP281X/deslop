import {Array, Option, Predicate} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, SheetOptions} from '@deslop/components/model'

import type {GatewayScreen} from '#app'

import type {KeyCost} from '#ai-metering/screen.ts'
import {ledgerBody} from '#ai-metering/view.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'

const COLUMN = {flex: 1, minWidth: 0} as const
const HEADER = {display: 'flex', flexDirection: 'column', gap: 8} as const

export const ADD_LABEL = 'MCP server URL or provider key'
export const ADD_PLACEHOLDER = 'Key or server URL'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return payload.value
	return undefined
}

// The hosts draw the cost trace, marks and field; the directory keeps their shared model and layout.
export type GatewayUi<H, C, S> = Components<H, C, S> & {
	costTrace: (host: H, chart: KeyCost, key: string) => PaneLeaf<C>
	logos: Record<AiProvider, string>
	mark: string | Absent
	pasteField: (host: H, screen: GatewayScreen) => PaneLeaf<C>
	tokenMark: (host: H) => PaneLeaf<C>
}

export function ledgerSheet<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>): SheetOptions<C> | Absent {
	if (!screen.ledger.open) return undefined
	if (screen.aiUsage.editor === undefined) {
		return {
			actions: [ui.button(host, {label: 'Close', press: screen.ledger.close})],
			body: ui.view(host, {key: 'ledger', style: HEADER}, ledgerBody(host, screen, ui)),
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
		body: ui.view(host, {style: COLUMN}, [
			ui.caption(host, screen.aiUsage.editor.label),
			ui.textField(host, {
				disabled: screen.busy,
				input: screen.aiUsage.editBudget,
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
