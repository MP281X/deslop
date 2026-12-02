import {Array, Boolean, Function, Option, Predicate, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, Press, SheetOptions} from '@deslop/components/model'
import {shellProblem} from '@deslop/components/shell'

import type {GatewayScreen} from '#app'

import {spendReportView} from '#ai-metering/view.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {keyRow, keySheetOf} from '#ai-proxy/view.ts'
import {serverRow} from '#connections/view.ts'

// A column of its own beside the other when the pane is wide.
const COLUMNS = {alignItems: 'flex-start', display: 'flex', flexDirection: 'row', gap: 12} as const
const COLUMN = {flex: 1, minWidth: 0} as const
const HEADER = {display: 'flex', flexDirection: 'column', gap: 8} as const

export const ADD_LABEL = 'MCP server URL or provider key'
export const ADD_PLACEHOLDER = 'Paste a key or a server URL'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return payload.value
	return undefined
}

// The pieces the hosts draw differently: the providers' logos, the paste field and the key sheet.
export type GatewayUi<H, C, S> = Components<H, C, S> & {
	keySheet: (host: H, screen: GatewayScreen, actions: {cancel: C; save: C}) => SheetOptions<C> | Absent
	logos: Record<AiProvider, string>
	spendPicker?: (items: readonly string[], label: string, selected: string, segmented: boolean) => PaneLeaf<C>
	// The web's list header shows the app's pixel-art mark; the iPhone has none.
	mark: string | Absent
	pasteField: (host: H, screen: GatewayScreen) => PaneLeaf<C>
}

// The notice for a text, if there is one.
function noticesOf<H, C, S>(host: H, ui: GatewayUi<H, C, S>, text: string | Absent, retry?: Press) {
	return Array.map(Option.toArray(Option.fromUndefinedOr(text)), line => ui.notice(host, line, retry))
}

function retryWhen(screen: GatewayScreen, enabled: boolean) {
	if (enabled) return screen.retry
	return undefined
}

function noticeWhen<H, C, S>(host: H, ui: GatewayUi<H, C, S>, show: boolean, text: string) {
	return Boolean.match(show, {onFalse: Array.empty, onTrue: () => [ui.notice(host, text)]})
}

export function Workspace<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	const web = ui.mark !== undefined
	const spend = [
		...Array.map(Option.toArray(Option.fromUndefinedOr(screen.aiUsage.budgets)), budgets =>
			ui.view(host, {key: 'monthly-budgets', style: HEADER}, [
				ui.view(host, {style: {...COLUMNS, alignItems: 'center', justifyContent: 'space-between'}}, [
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
		...spendReportView(host, screen.aiUsage, ui),
		...noticesOf(host, ui, screen.aiUsage.problem, retryWhen(screen, screen.aiUsage.retry)),
		...sectionRows(
			host,
			ui,
			'payers',
			'Payer totals · entire range',
			Array.map(screen.aiUsage.rows ?? [], row =>
				ui.row(host, {active: false, item: row.item, trailing: ui.metric(host, {trend: row, value: row.item.trailing})})
			)
		),
		...sectionRows(host, ui, 'spend', 'AI spend', [
			...noticeWhen(host, ui, screen.aiUsage.loading, 'Loading AI spend…'),
			...Boolean.match(screen.aiUsage.rows?.length === 0 && !web, {
				onFalse: Array.empty,
				onTrue: () => [ui.empty(host, {line: 'No AI calls with a recorded payer', mark: ''})]
			}),
			...noticeWhen(host, ui, web && screen.aiUsage.rows?.length === 0, 'No AI calls with a recorded payer')
		])
	]
	const calls = pipe(
		Option.fromUndefinedOr(screen.chart),
		Option.toArray,
		Array.map(chart => ui.history(host, chart))
	)
	return ui.listDetail(host, {
		list: {
			leading: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(ui.mark), source => ui.image(host, {pixel: true, size: 28, source}))
			),

			// The keys and the servers, side by side once the pane is wide enough for two columns.
			rows: (_active, wide) => {
				const sections = [
					...sectionRows(host, ui, 'keys', 'AI keys', [
						...Array.map(screen.keys.rows ?? [], row => keyRow(host, ui, row)),
						...noticesOf(host, ui, screen.keys.problem, retryWhen(screen, screen.keys.retry))
					]),
					...sectionRows(host, ui, 'servers', 'MCP servers', [
						...Array.flatMap(screen.servers.rows ?? [], row => serverRow(host, screen, ui, row)),
						...noticesOf(host, ui, screen.servers.problem, retryWhen(screen, screen.servers.retry))
					])
				]
				if (
					Array.isReadonlyArrayEmpty(sections) &&
					screen.keys.rows?.length === 0 &&
					screen.servers.rows?.length === 0
				) {
					return [
						ui.section(
							host,
							'',
							ui.view(host, {key: 'empty'}, [
								Boolean.match(web, {
									onFalse: () => ui.empty(host, {line: 'No AI keys or MCP servers yet', mark: ''}),
									onTrue: () => ui.notice(host, 'No AI keys or MCP servers yet')
								})
							])
						)
					]
				}
				if (!wide || sections.length < 2) return sections
				return [
					ui.view(
						host,
						{key: 'columns', style: COLUMNS},
						Array.map(sections, (section, index) => ui.view(host, {key: `column-${index}`, style: COLUMN}, [section]))
					)
				]
			},
			state: {
				state: Boolean.match((screen.keys.loading || screen.servers.loading) && screen.aiUsage.rows === undefined, {
					onFalse: Function.constant('ready'),
					onTrue: Function.constant('loading')
				})
			},
			title: 'Gateway',
			// The web, which draws the mark, names the account in the menu.
			toolbar: screen.toolbar(web),
			top: ui.view(host, {key: 'header', style: HEADER}, [
				...pipe(
					Option.fromUndefinedOr(screen.copyFeedback),
					Option.map(text =>
						ui.view(host, {key: 'copy-feedback', style: {alignSelf: 'flex-end'}}, [ui.notice(host, text)])
					),
					Option.toArray
				),
				...Boolean.match(web, {onFalse: () => calls, onTrue: Array.empty}),
				ui.pasteField(host, screen),
				...noticeWhen(host, ui, screen.adding, 'Connecting…'),
				...noticesOf(host, ui, screen.signOutProblem),
				...noticesOf(host, ui, screen.mcpUsage.problem, retryWhen(screen, screen.mcpUsage.retry)),
				...noticeWhen(host, ui, screen.mcpUsage.loading, 'Loading MCP usage…'),
				...Boolean.match(web, {onFalse: Array.empty, onTrue: () => calls})
			])
		},
		region: spend,
		selection: screen.selection,
		sheet: Option.match(Option.fromUndefinedOr(screen.aiUsage.editor), {
			onNone: () => keySheetOf(host, screen, ui),
			onSome: editor => ({
				actions: [
					ui.button(host, {disabled: screen.busy, label: 'Cancel', press: screen.aiUsage.cancelBudget}),
					ui.button(host, {disabled: screen.busy, label: 'Save', press: screen.aiUsage.saveBudget})
				],
				body: ui.view(host, {style: COLUMN}, [
					ui.caption(host, editor.label),
					ui.textField(host, {
						disabled: screen.busy,
						input: screen.aiUsage.editBudget,
						label: 'Monthly amount (USD)',
						placeholder: '0.00',
						value: editor.amount
					}),
					...noticesOf(host, ui, editor.error)
				]),
				dismiss: screen.aiUsage.cancelBudget,
				height: ui.regularSheetHeight,
				label: 'Edit monthly budget',
				open: true,
				pending: screen.busy
			})
		})
	})
}
