import {Array, Function, Number, Option, pipe} from 'effect'

import type {PhoneHost} from '@deslop/components/native/grouped'
import {countedSection, list} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {loadingView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LOADING, PaneRead, READY, shownItem} from '@deslop/components/panes'

import type {GatewayScreen} from '#app'

import {callsOver, keyOver, lookupRead, problemOf, spendParts} from './screen.ts'
import type {ListRead} from './screen.ts'

import {keyColumn, keyRow, spendSections} from '#ai-proxy/iphone.ts'
import {serverColumn, serverRow} from '#connections/iphone.ts'
import {failures, spanned} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

// Whether the keys or the servers wait on their first read.
function loading(screen: GatewayScreen) {
	return Array.some([screen.keys.read, screen.servers.read], PaneRead.is('Loading'))
}

export function home(screen: GatewayScreen, theme: Theme, directory: Directory, layout: ColumnLayout) {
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
				onNone: () =>
					unavailable<never>(system, {
						cause: screen.writable ? 'Use Add to paste an AI key or an MCP server URL.' : undefined,
						symbol: 'key',
						title: 'No keys or servers'
					}),
				onSome: failed =>
					unavailable<never>(system, {
						retry: failed.retry ? screen.retry : undefined,
						symbol: 'exclamationmark.triangle',
						title: failed.text
					})
			})
		)
	}
	// A range change keeps the old detail chart until the next read. Never label old spend as the new range.
	const current = Option.filter(
		spanned(directory, Option.none()),
		() => screen.directory.usagePeriod === screen.directory.period
	)
	const spent = Option.filter(current, () => Option.isSome(screen.aiUsage.value))
	const called = Option.filter(current, () => Option.isSome(screen.mcpUsage.value))
	const keys = Array.map(directory.keys, key => ({
		key,
		use: Option.map(spent, found => keyOver(found.board, found.slots, key.provider))
	}))
	const peak = Array.reduce(keys, 0, (cost, entry) => Number.max(cost, Option.getOrUndefined(entry.use)?.cost ?? 0))
	const servers = Array.map(directory.servers, server => ({
		calls: Option.map(called, found => callsOver(found.board, found.slots, server.id)),
		server
	}))
	const most = Array.reduce(servers, 0, (top, entry) =>
		Number.max(top, Option.getOrElse(entry.calls, Function.constant(0)))
	)
	return list<never>(system, {
		key: 'home',
		rows: [
			failures(screen, theme, [screen.servers, screen.keys, screen.aiUsage, screen.mcpUsage]),
			Array.isReadonlyArrayNonEmpty(keys) &&
				countedSection<never>(
					system,
					theme,
					'keys',
					'Keys',
					'Spend',
					Array.map(keys, entry => keyRow(screen, theme, entry.key, entry.use, peak, layout))
				),
			Array.isReadonlyArrayNonEmpty(servers) &&
				countedSection<never>(
					system,
					theme,
					'servers',
					'Servers',
					'Calls',
					Array.map(servers, entry => serverRow(screen, theme, entry.server, layout, entry.calls, most))
				),
			...Option.match(spent, {
				onNone: Array.empty,
				onSome: found => spendSections(theme, spendParts(screen.aiUsage.value, found.board, found.slots, Option.none()))
			})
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
						title: 'Not found'
					}),
				read: READY,
				title: ''
			}) satisfies ColumnOptions<never>,
		onSome: read => ({content: Function.constUndefined, read, title: ''}) satisfies ColumnOptions<never>
	})
}

// The detail uses the same selection as the list.
export function detail(h: PhoneHost, screen: GatewayScreen, theme: Theme, directory: Directory) {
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
						Option.match({
							onNone: () => missing([screen.keys]),
							onSome: found => keyColumn(h, screen, theme, directory, found)
						})
					),
				Server: server =>
					pipe(
						directory.servers,
						Array.findFirst(found => found.id === server.id),
						Option.match({
							onNone: () => missing([screen.servers]),
							onSome: found => serverColumn(h, screen, theme, directory, found)
						})
					)
			})
	})
}
