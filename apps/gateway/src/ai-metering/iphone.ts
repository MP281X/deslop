import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {ToolbarOptions} from '@deslop/components/model'
import {hosted} from '@deslop/components/native/expo-ui'
import {placedToolbar} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {NO_SEPARATOR} from '@deslop/components/native/row-action'
import {LogoTile} from '@deslop/components/native/tile'
import {formField} from '@deslop/components/native/writing-field'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import {keyTile, listRow, listSection, system} from '#ai-proxy/iphone.ts'
import type {PhoneUi} from '#ai-proxy/iphone.ts'

const BUDGET = 'budget'
const DETENTS = [{fraction: 0.58}, 'large']

function bar(title: string, content: Native.NoTextInput<never>, toolbar?: ToolbarOptions, placement?: string) {
	return placedToolbar<never>(
		system,
		system
			.List<never>()
			.prop('modifiers', [
				{$type: 'listStyle', style: 'plain'},
				NO_SEPARATOR,
				{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
				{$type: 'navigationTitle', title},
				{$type: 'keyboardDismiss'}
			])
			.children(content),
		toolbar,
		placement
	)
}

// Spend and budgets in a sheet: the ledger's sections, and the budget editor pushed inside it with Save above the keyboard.
export function ledgerSheet(host: Native.H<never>, screen: GatewayScreen, ui: PhoneUi, scheme: Scheme) {
	if (!screen.ledger.open) return undefined
	return screen.ledger.close(system.Sheet<never>().key('sheet').prop('isPresented', true), 'dismiss').children(
		screen.aiUsage
			.cancelBudget(system.Navigation<never>(), 'pathChange')
			.prop('path', Boolean.match(screen.aiUsage.editor === undefined, {onFalse: () => [BUDGET], onTrue: Array.empty}))
			.prop('modifiers', [
				{$type: 'tint', tint: {color: palettes[scheme].accent.gateway, type: 'color'}},
				{$type: 'presentationDetents', detents: DETENTS},
				{$type: 'interactiveDismissDisabled', isDisabled: screen.busy}
			])
			.children(
				bar(
					'Provider totals & budgets',
					[
						...Option.match(Option.fromUndefinedOr(screen.aiUsage.budgets), {
							onNone: Array.empty,
							onSome: rows => [
								system
									.Section<never>()
									.key('budgets')
									.children(
										system
											.Slot<never>()
											.prop('name', 'header')
											.children(
												system.Stack<never>().children(
													systemText<never>(system, `${screen.aiUsage.month} budgets`, 'caption'),
													system.Spacer<never>(),
													screen.aiUsage.chooseBudget(
														system
															.Button<never>()
															.prop(
																'label',
																Boolean.match(screen.aiUsage.choosingBudget, {
																	onFalse: Function.constant('Edit'),
																	onTrue: Function.constant('Done')
																})
															)
															.prop('modifiers', [
																{$type: 'buttonStyle', style: 'borderless'},
																{$type: 'disabled', disabled: screen.busy || screen.aiUsage.budgetReadOnly}
															]),
														'buttonPress'
													)
												)
											),
										system
											.Slot<never>()
											.prop('name', 'content')
											.children(
												pipe(
													rows,
													Array.filter(budget => budget.listed || screen.aiUsage.choosingBudget),
													Array.map(budget =>
														listRow(host, scheme, {
															active: false,
															item: budget.item,
															select: (el, event) => screen.aiUsage.openBudget(el, event, budget.payer)
														})
													)
												)
											)
									)
							]
						}),
						Array.isReadonlyArrayNonEmpty(screen.aiUsage.providers ?? []) &&
							listSection(
								'provider-totals',
								'Provider totals · selected range',
								Array.map(screen.aiUsage.providers ?? [], row =>
									listRow(host, scheme, {
										active: false,
										cover: Option.match(Option.fromUndefinedOr(row.provider), {
											onNone: () => LogoTile<never>(system, {scheme, symbol: 'cube', tint: palettes[scheme].secondary}),
											onSome: provider => keyTile(scheme, provider)
										}),
										item: {id: row.id, line: `${row.tokens} tokens`, title: row.title, trailing: row.cost}
									})
								)
							),
						Array.isReadonlyArrayNonEmpty(screen.aiUsage.rows ?? []) &&
							listSection(
								'payers',
								'Payer totals · selected range',
								Array.map(screen.aiUsage.rows ?? [], row =>
									listRow(host, scheme, {
										active: false,
										item: row.item,
										trailing: ui.metric(host, {trend: row, value: row.item.trailing})
									})
								)
							),
						...pipe(
							Option.fromUndefinedOr(screen.aiUsage.problem),
							Option.map(text =>
								system
									.Section<never>()
									.key('problem')
									.children(
										system
											.Slot<never>()
											.prop('name', 'content')
											.children(
												hosted(
													host,
													system,
													ui.notice(
														host,
														text,
														Option.getOrUndefined(Option.liftPredicate(screen.retry, () => screen.aiUsage.retry))
													)
												)
											)
									)
							),
							Option.toArray
						),
						screen.aiUsage.loading && system.Progress<never>().key('loading'),
						screen.aiUsage.rows?.length === 0 &&
							system
								.Unavailable<never>()
								.key('empty')
								.prop('title', 'No AI calls with a recorded payer')
								.prop('systemImage', 'tray')
					],
					{
						actions: [{disabled: screen.busy, id: 'close', label: 'Close', symbol: 'xmark'}],
						choose: (el, event) => screen.ledger.close(el, event)
					},
					'topBarTrailing'
				),
				screen.aiUsage.editor !== undefined &&
					system
						.Slot<never>()
						.prop('name', 'destination')
						.prop('extraProps', {value: BUDGET})
						.children(
							bar(
								'Monthly budget',
								formField<never>(host, system, {
									autoFocus: true,
									disabled: screen.busy,
									footer: screen.aiUsage.editor.error,
									input: screen.aiUsage.editBudget,
									key: 'budget-amount',
									keyboard: 'decimal',
									label: 'Monthly amount (USD)',
									placeholder: '0.00',
									title: screen.aiUsage.editor.label,
									value: screen.aiUsage.editor.amount
								}),
								{
									actions: [{disabled: screen.busy, id: 'save', label: 'Save'}],
									choose: (el, event) => screen.aiUsage.saveBudget(el, event)
								},
								'keyboard'
							)
						)
			)
	)
}
