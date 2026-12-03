import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'
import type {Absent, PaletteAction, ToolbarAction} from '@deslop/components/model'
import {shellProblem} from '@deslop/components/shell'
import type {Account} from '@deslop/runtime/shared/schema'
import {TimeFrame, timeFrameLabel, timeFrameMenu} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'
import {ledgerSheet} from '#view'
import type {GatewayUi} from '#view'

import {DirectoryPane, paneId} from './screen.ts'

import {keyDetail} from '#ai-metering/view.ts'
import {keyRow} from '#ai-proxy/view.ts'
import {serverDetail, serverRow} from '#connections/view.ts'

function readNotice<H, C, S>(
	host: H,
	ui: GatewayUi<H, C, S>,
	screen: GatewayScreen,
	read: {problem: string | Absent; retry: boolean}
) {
	return pipe(
		Option.fromUndefinedOr(read.problem),
		Option.map(text => {
			const retry = Option.getOrUndefined(Option.liftPredicate(screen.retry, () => read.retry))
			return ui.notice(host, text, retry)
		}),
		Option.toArray
	)
}

export function Directory<H, C, S>(host: H, screen: GatewayScreen, ui: GatewayUi<H, C, S>) {
	const problem = shellProblem(host, ui, {...screen, selection: screen.directory.selection})
	if (problem !== undefined) return problem
	const directory = screen.directory
	function location(pane: DirectoryPane, label: string) {
		return {id: paneId(pane), label, press: (el, event) => directory.open(el, event, pane)} satisfies PaletteAction
	}
	const keys = Array.map(screen.keys.rows ?? [], row => ({
		entry: location(DirectoryPane.cases.Key.make({provider: row.provider}), row.item.title),
		row
	}))
	const servers = Array.map(screen.servers.rows ?? [], row => ({
		entry: location(DirectoryPane.cases.Server.make({id: row.id}), row.item.title),
		row
	}))
	return ui.listDetail(host, {
		detail: {
			content: Option.match(Option.fromUndefinedOr(directory.pane), {
				onNone: () => [ui.empty(host, {line: 'Select a key or server', mark: ''})],
				onSome: pane =>
					DirectoryPane.match(pane, {
						Key: key => keyDetail(host, ui, screen, key),
						Server: server => [
							...readNotice(host, ui, screen, screen.mcpUsage),
							...serverDetail(host, screen, ui, server.id)
						]
					})
			}),
			state: {state: 'ready'}
		},
		list: {
			bottom: ui.view(host, {key: 'add-entry', style: {padding: 8}}, [ui.pasteField(host, screen)]),
			commands: [...Array.map(keys, item => item.entry), ...Array.map(servers, item => item.entry)],
			leading: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(ui.mark), source => ui.image(host, {pixel: true, size: 22, source}))
			),
			rows: () => [
				...sectionRows(host, ui, 'keys', 'AI keys', [
					...Array.map(keys, item =>
						keyRow(host, ui, item.row, directory.selection.id === item.entry.id, (el, event) =>
							item.entry.press(el, event)
						)
					),
					...readNotice(host, ui, screen, screen.keys)
				]),
				...sectionRows(host, ui, 'servers', 'MCP servers', [
					...Array.map(servers, item => serverRow(host, screen, ui, item.row, item.entry)),
					...readNotice(host, ui, screen, screen.servers)
				])
			],
			state: {state: 'ready'},
			title: 'Gateway',
			toolbar: screen.toolbar(ui.mark !== undefined),
			top: ui.view(
				host,
				{key: 'directory-status'},
				Array.map(
					Array.getSomes([Option.fromUndefinedOr(screen.copyFeedback), Option.fromUndefinedOr(screen.signOutProblem)]),
					text => ui.notice(host, text)
				)
			)
		},
		selection: directory.selection,
		sheet: ledgerSheet(host, screen, ui)
	})
}

export function toolbarActions(
	range: TimeFrame,
	account: Account | Absent,
	accountCaption: boolean,
	savedSignOut: boolean,
	signingOut: boolean
): readonly ToolbarAction[] {
	const items = Boolean.match(account?.signOut === true || savedSignOut, {
		onFalse: Array.empty,
		onTrue: () => [
			...Option.toArray(
				pipe(
					Option.fromUndefinedOr(account),
					Option.filter(() => accountCaption),
					Option.map(viewer => ({disabled: true, id: 'account', label: `@${viewer.name}`}))
				)
			),
			{disabled: signingOut, id: 'sign-out', label: 'Sign out', symbol: 'rectangle.portrait.and.arrow.right' as const}
		]
	})
	return [
		{
			id: 'options',
			label: 'Gateway controls',
			menu: [{id: 'ledger', label: 'Provider totals & budgets', palette: true}, ...items],
			symbol: 'ellipsis'
		},
		{
			id: 'range',
			label: `Range: ${range}`,
			menu: Array.map(timeFrameMenu(range, Function.identity), item => ({...item, palette: true})),
			symbol: 'clock'
		},
		{id: 'copy', label: 'Copy MCP URL', palette: true, symbol: 'doc.on.clipboard'}
	]
}

export function nativeActions(
	actions: readonly ToolbarAction[],
	range: TimeFrame,
	focused: boolean,
	draft: string,
	busy: boolean,
	edge: boolean
) {
	const options = Array.filter(actions, action => action.id !== 'range' && action.id !== 'copy')
	const copy = Array.findFirst(actions, action => action.id === 'copy')
	const more = Array.findFirst(options, action => action.id === 'options')
	const overflow = {
		id: 'native-more',
		label: 'Gateway controls',
		menu: [...Option.toArray(copy), ...(Option.getOrUndefined(more)?.menu ?? [])],
		symbol: 'ellipsis'
	} satisfies ToolbarAction
	return [
		...Boolean.match(edge, {
			onFalse: () => [
				{id: 'range', label: `Range: ${range}`, menu: timeFrameMenu(range, Function.identity), symbol: 'clock' as const}
			],
			onTrue: () =>
				Array.map(TimeFrame.literals, frame => ({
					id: frame,
					label: timeFrameLabel(frame),
					nativeText: frame,
					selected: frame === range
				}))
		}),
		...pipe(
			Option.liftPredicate(draft, value => String.trim(value) !== ''),
			Option.map(() => ({disabled: busy, id: 'submit-entry', label: 'Submit entry', symbol: 'checkmark' as const})),
			Option.toArray
		),
		...Boolean.match(focused, {
			onFalse: Array.empty,
			onTrue: () => [{id: 'dismiss-entry', label: 'Dismiss keyboard', nativeSymbol: 'keyboard.chevron.compact.down'}]
		}),
		overflow
	]
}
