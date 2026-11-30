import {Array, Option, Predicate, pipe} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, Press, SheetOptions} from '@deslop/components/model'
import {shellProblem} from '@deslop/components/shell'

import type {GatewayScreen} from '#app'

import type {AiProvider} from '#ai-proxy/contract.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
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

// The pieces the hosts draw differently: the providers' logos, the spend beside a key, the paste field and the key sheet.
export type GatewayUi<H, C, S> = Components<H, C, S> & {
	keySheet: (host: H, screen: GatewayScreen, actions: {cancel: C; save: C}) => SheetOptions<C> | Absent
	logos: Record<AiProvider, string>
	// The web's list header shows the app's pixel-art mark; the iPhone has none.
	mark: string | Absent
	pasteField: (host: H, screen: GatewayScreen) => PaneLeaf<C>
	spend: (host: H, row: KeyRow) => PaneLeaf<C>
}

// The notice for a text, if there is one.
function noticesOf<H, C, S>(host: H, ui: GatewayUi<H, C, S>, text: string | Absent, retry?: Press) {
	return Array.map(Option.toArray(Option.fromUndefinedOr(text)), line => ui.notice(host, line, retry))
}

function retryWhen(screen: GatewayScreen, enabled: boolean) {
	if (enabled) return screen.retry
	return undefined
}

// A titled card of rows and the notice that stands in for them; nothing if there is neither.
function group<H, C, S>(host: H, ui: GatewayUi<H, C, S>, title: string, key: string, children: readonly PaneLeaf<C>[]) {
	if (Array.isReadonlyArrayEmpty(children)) return []
	return [ui.section(host, title, ui.view(host, {key}, children))]
}

function keysSection<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	return group(host, ui, 'AI keys', 'keys', [
		...Array.map(screen.keys.rows ?? [], row => keyRow(host, ui, row)),
		...noticesOf(host, ui, screen.keys.problem, retryWhen(screen, screen.keys.retry))
	])
}

function serversSection<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	return group(host, ui, 'MCP servers', 'servers', [
		...Array.map(screen.servers.rows ?? [], row => serverRow(host, screen, ui, row)),
		...noticesOf(host, ui, screen.servers.problem, retryWhen(screen, screen.servers.retry))
	])
}

// The keys and the servers, side by side once the pane is wide enough for two columns.
function groups<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>, wide: boolean) {
	const sections = [...keysSection(host, screen, ui), ...serversSection(host, screen, ui)]
	if (Array.isReadonlyArrayEmpty(sections)) {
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

export function Workspace<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	return ui.listDetail(host, {
		header: ui.view(host, {key: 'header', style: HEADER}, [
			ui.pasteField(host, screen),
			...noticesOf(host, ui, screen.menuFeedback),
			...noticesOf(host, ui, screen.signOutProblem),
			...pipe(
				Option.fromUndefinedOr(screen.chart),
				Option.toArray,
				Array.map(chart => ui.history(host, chart))
			)
		]),
		list: (_active, wide) => groups(host, screen, ui, wide),
		loading: screen.keys.loading !== undefined || screen.servers.loading !== undefined,
		mark: ui.mark,
		name: 'Gateway',
		selection: screen.selection,
		sheet: keySheetOf(host, screen, ui),
		// The web, which draws the mark, names the account in the menu.
		toolbar: screen.toolbar(ui.mark !== undefined)
	})
}
