import {Array, Function, Option, pipe} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {countedSection, list, opensMark, row, rowAction} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {loadingView, unavailable, unavailableView} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {LOADING, PaneRead, READY, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import {type ListRead, lookupRead, problemOf, spendLabel} from './screen.ts'

import {keyColumn, spendSections} from '#ai-proxy/iphone.ts'
import {serverColumn, serverFix, serverTile, serverTone} from '#connections/iphone.ts'
import {ADD_ITEMS} from '#entry/screen.ts'
import {failures} from '#figure/iphone.ts'
import {DirectoryPane, paneId, shownPane, type DirectoryData} from '#gateway/screen.ts'

// Whether the keys or the servers wait on their first read.
function loading(screen: GatewayScreen) {
	return Array.some([screen.keys.read, screen.servers.read], PaneRead.is('Loading'))
}

export function home(
	screen: GatewayScreen,
	theme: Theme,
	directory: DirectoryData,
	layout: {readonly beside: boolean}
) {
	if (
		Array.isReadonlyArrayEmpty(directory.keys) &&
		Array.isReadonlyArrayEmpty(directory.servers) &&
		!Option.exists(screen.aiUsage.value, usage => Array.isReadonlyArrayNonEmpty(usage.report.series))
	) {
		// One list answered empty while the other is still read, or failed: nothing is known to be missing yet.
		if (loading(screen)) return loadingView<never>(system)
		return pipe(
			[screen.servers, screen.keys],
			Array.findFirst(problemOf),
			Option.match({
				// Nothing saved yet: the list says so and offers the one thing to do.
				onNone: () =>
					unavailableView<never>(
						system,
						{cause: 'Paste an AI key or an MCP server URL.', symbol: 'key', title: 'No Keys or Servers'},
						Array.map(ADD_ITEMS, item =>
							screen.toolbar.choose(
								system
									.Button<never>()
									.key(item.id)
									.prop('label', item.label)
									.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'glass'})]),
								'buttonPress',
								() => Option.some(item.id)
							)
						)
					),
				onSome: failed =>
					unavailable<never>(system, {
						retry: failed.retry ? screen.retry : undefined,
						symbol: 'exclamationmark.triangle',
						title: failed.text
					})
			})
		)
	}
	return list<never>(system, {
		key: 'home',
		rows: [
			failures(screen, theme, [screen.servers, screen.keys, screen.aiUsage, screen.mcpUsage]),
			Array.isReadonlyArrayNonEmpty(directory.keys) &&
				countedSection<never>(
					system,
					theme,
					'keys',
					'Keys',
					'Spend',
					Array.map(directory.keys, key =>
						row<never>(system, theme, {
							action: Option.isSome(key.problem)
								? rowAction<never>(system, {disabled: screen.busy || !screen.writable, label: 'Replace'}, el =>
										screen.replace(el, 'buttonPress', key.provider)
									)
								: opensMark<never>(system, 'inside'),
							id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
							mark: LogoTile<never>(system, {
								scheme: theme.scheme,
								symbol: 'key',
								tint: iphonePalettes[theme.scheme].ink2
							}),
							name: key.name,
							subtitle: Option.getOrElse(key.problem, () => key.tail),
							subtitleColor: Option.isSome(key.problem) ? iphonePalettes[theme.scheme].error : undefined,
							value: Option.isNone(key.problem)
								? Option.match(key.spend, {onNone: Function.constant('—'), onSome: spent => spendLabel(spent.total)})
								: undefined
						})
					)
				),
			Array.isReadonlyArrayNonEmpty(directory.servers) &&
				countedSection<never>(
					system,
					theme,
					'servers',
					'Servers',
					'Calls',
					Array.map(directory.servers, server => {
						const fix = serverFix(screen, server)
						return row<never>(system, theme, {
							action: fix.action ?? opensMark<never>(system, 'inside'),
							id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
							mark: serverTile(theme.scheme, server),
							name: server.name,
							pending: fix.pending,
							subtitle: Option.getOrUndefined(server.problem),
							subtitleColor: serverTone(theme.scheme, server),
							value: Option.isNone(server.action)
								? Option.match(server.calls, {onNone: Function.constant('—'), onSome: called => called.total})
								: undefined
						})
					})
				),
			...Option.match(directory.spend, {onNone: Array.empty, onSome: spent => spendSections(theme, spent)})
		],
		selection: {
			id: shownItem({
				beside: layout.beside,
				chosen: screen.directory.selection.id,
				opensOn: Option.map(shownPane(screen.directory.pane, directory), paneId)
			}),
			select: screen.directory.chosen
		}
	})
}

// A chosen key or server its list no longer holds: Not Found once that list answered; until then it waits, and a failed one says so with Retry.
function missing(lists: readonly ListRead<unknown>[]) {
	return Option.match(lookupRead(lists), {
		onNone: () =>
			({
				content: () =>
					unavailable<never>(system, {
						cause: 'Gateway no longer has this key or server.',
						symbol: 'questionmark.folder',
						title: 'Not Found'
					}),
				read: READY,
				title: ''
			}) satisfies ColumnOptions<never>,
		onSome: read => ({content: Function.constUndefined, read, title: ''}) satisfies ColumnOptions<never>
	})
}

export function detail(screen: GatewayScreen, theme: Theme, directory: DirectoryData) {
	return Option.match(shownPane(screen.directory.pane, directory), {
		onNone: () =>
			({
				content: Function.constUndefined,
				read: loading(screen) ? LOADING : READY,
				title: ''
			}) satisfies ColumnOptions<never>,
		onSome: pane =>
			DirectoryPane.match(pane, {
				Key: key =>
					pipe(
						directory.keys,
						Array.findFirst(found => found.provider === key.provider),
						Option.match({onNone: () => missing([screen.keys]), onSome: found => keyColumn(screen, theme, found)})
					),
				Server: server =>
					pipe(
						directory.servers,
						Array.findFirst(found => found.id === server.id),
						Option.match({onNone: () => missing([screen.servers]), onSome: found => serverColumn(screen, theme, found)})
					)
			})
	})
}
