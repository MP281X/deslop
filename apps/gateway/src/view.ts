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
import {CHART_NOW} from '#usage/screen.ts'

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

function keysSection<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	return sectionRows(host, ui, 'keys', 'AI keys', [
		...Array.map(screen.keys.rows ?? [], row => keyRow(host, ui, row)),
		...noticesOf(host, ui, screen.keys.problem, retryWhen(screen, screen.keys.retry))
	])
}

function serversSection<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	return sectionRows(host, ui, 'servers', 'MCP servers', [
		...Array.flatMap(screen.servers.rows ?? [], row => serverRow(host, screen, ui, row)),
		...noticesOf(host, ui, screen.servers.problem, retryWhen(screen, screen.servers.retry))
	])
}

// The keys and the servers, side by side once the pane is wide enough for two columns.
function directories<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>, wide: boolean) {
	const sections = [...keysSection(host, screen, ui), ...serversSection(host, screen, ui)]
	if (Array.isReadonlyArrayEmpty(sections) && screen.keys.rows?.length === 0 && screen.servers.rows?.length === 0) {
		return [ui.section(host, '', ui.view(host, {key: 'empty'}, [ui.notice(host, 'No AI keys or MCP servers yet')]))]
	}
	if (!wide || sections.length < 2) return sections
	return [
		ui.view(
			host,
			{key: 'columns', style: COLUMNS},
			Array.map(sections, (section, index) => ui.view(host, {key: `column-${index}`, style: COLUMN}, [section]))
		)
	]
}

function spendSection<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	return [
		...spendReportView(host, screen.aiUsage, ui),
		...noticesOf(host, ui, screen.aiUsage.problem, retryWhen(screen, screen.aiUsage.retry)),
		...sectionRows(
			host,
			ui,
			'payers',
			'Payer totals · entire range',
			Array.map(screen.aiUsage.rows ?? [], row =>
				ui.row(host, {
					active: false,
					item: row.item,
					trailing: ui.metric(host, {trend: {now: CHART_NOW, readings: row.readings}, value: row.item.trailing})
				})
			)
		),
		...sectionRows(host, ui, 'spend', 'AI spend', [
			...noticeWhen(host, ui, screen.aiUsage.loading, 'Loading AI spend…'),
			...noticeWhen(host, ui, screen.aiUsage.rows?.length === 0, 'No AI calls with a recorded payer')
		])
	]
}

export function Workspace<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	const web = ui.mark !== undefined
	const spend = spendSection(host, screen, ui)
	return ui.listDetail(host, {
		list: {
			leading: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(ui.mark), source => ui.image(host, {pixel: true, size: 28, source}))
			),

			rows: (_active, wide) => [
				...directories(host, screen, ui, wide),
				...Boolean.match(web, {onFalse: () => spend, onTrue: Array.empty})
			],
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
				ui.pasteField(host, screen),
				...noticeWhen(host, ui, screen.adding, 'Connecting…'),
				...noticesOf(host, ui, screen.signOutProblem),
				...noticesOf(host, ui, screen.mcpUsage.problem, retryWhen(screen, screen.mcpUsage.retry)),
				...noticeWhen(host, ui, screen.mcpUsage.loading, 'Loading MCP usage…'),
				...pipe(
					Option.fromUndefinedOr(screen.chart),
					Option.toArray,
					Array.map(chart => ui.history(host, chart))
				)
			])
		},
		region: Boolean.match(web, {onFalse: Function.constUndefined, onTrue: () => spend}),
		selection: screen.selection,
		sheet: keySheetOf(host, screen, ui)
	})
}
