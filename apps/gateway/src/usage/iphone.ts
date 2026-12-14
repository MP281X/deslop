import {Array, Function, Option, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {countedSection, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {loadingView, unavailable, unavailableView} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LOADING, PaneRead, READY, shownItem} from '@deslop/components/panes'

import type {GatewayScreen} from '#app'

import {callsOver, keyOver, lookupRead, problemOf, spendLabel, spendParts, totalOver} from './screen.ts'
import type {ListRead} from './screen.ts'

import {keyColumn, keyTile, spendSections} from '#ai-proxy/iphone.ts'
import {serverColumn, serverFix, serverTile} from '#connections/iphone.ts'
import {ADD_ITEMS} from '#entry/screen.ts'
import {RESERVED_SPEND, compactRow, spanned, spendFigure, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

// Whether the keys or the servers wait on their first read.
function loading(screen: GatewayScreen) {
	return Array.some([screen.keys.read, screen.servers.read], PaneRead.is('Loading'))
}

// The home: a list read that failed, what AI cost over the range with the range in its header and its bars across the row under it, every key and server on one line with its mark and number or, where it needs him, a word why and the action that answers it, then the same spend by app and by model.
export function home(
	h: PhoneHost,
	screen: GatewayScreen,
	theme: Theme,
	directory: Directory,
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
	// A list read that failed, with Retry where asking again can help. The spend's own failure stays with its figure.
	const failures = Array.getSomes(
		Array.map([screen.servers, screen.keys, screen.mcpUsage], (read: ListRead<unknown>) =>
			Option.map(problemOf(read), problem =>
				row<never>(system, theme, {
					action: problem.retry
						? rowAction<never>(system, {disabled: false, hue: directory.hue, label: 'Retry'}, el =>
								screen.retry(el, 'buttonPress')
							)
						: undefined,
					id: problem.text,
					name: problem.text,
					wrap: true
				})
			)
		)
	)
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: screen.directory.usagePeriod
		},
		view: state => {
			// The slot a finger is on, else the whole range: every number follows it.
			const span = spanned(directory, state.slot)
			// Each figure is drawn only from its own read: an AI read that failed leaves the keys at —, not at nothing spent.
			const spent = Option.filter(span, () => Option.isSome(screen.aiUsage.value))
			const called = Option.filter(span, () => Option.isSome(screen.mcpUsage.value))
			return list<never>(system, {
				key: 'home',
				rows: [
					...(Array.isReadonlyArrayNonEmpty(failures) ? [section<never>(system, 'failures', '', failures)] : []),
					...usageCell(screen, theme, {
						drawn: Option.map(spent, found => ({
							axis: found.drawing.axis,
							figure: spendFigure(totalOver(found.board, found.slots)),
							up: found.drawing.bars.up
						})),
						failed: 'Couldn’t Load Spend',
						pick: state.pick,
						// Beside the open detail, the detail's chart holds the range.
						ranged: !layout.beside,
						read: screen.aiUsage,
						reserved: RESERVED_SPEND
					}),
					Array.isReadonlyArrayNonEmpty(directory.keys) &&
						countedSection<never>(
							system,
							theme,
							'keys',
							'Keys',
							'Spend',
							Array.map(directory.keys, key =>
								compactRow(theme, {
									action: Option.map(key.problem, () =>
										rowAction<never>(
											system,
											{disabled: screen.busy || !screen.writable, hue: directory.hue, label: 'Replace'},
											el => screen.replace(el, 'buttonPress', key.provider)
										)
									),
									flag: key.flag,
									id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
									mark: keyTile(theme.scheme, key.provider),
									name: key.name,
									note: Option.some(key.tail),
									pending: false,
									problem: key.problem,
									value: Option.match(spent, {
										onNone: Function.constant('—'),
										onSome: found => spendLabel(keyOver(found.board, found.slots, key.provider))
									})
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
							Array.map(directory.servers, server =>
								compactRow(theme, {
									action: Option.fromUndefinedOr(serverFix(screen, directory.hue, server).action),
									flag: server.flag,
									id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
									mark: serverTile(theme.scheme, server),
									name: server.name,
									note: Option.none(),
									pending: Option.contains(screen.connecting, server.id),
									problem: server.problem,
									value: Option.match(called, {
										onNone: Function.constant('—'),
										onSome: found => countFormat.format(callsOver(found.board, found.slots, server.id))
									})
								})
							)
						),
					// Last, so the rows above keep their place when the spend lands.
					...Option.match(spent, {
						onNone: Array.empty,
						onSome: found =>
							spendSections(theme, spendParts(screen.aiUsage.value, found.board, found.slots, Option.none()))
					})
				],
				// Beside the open detail, the key or server it shows is selected before any tap.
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

// The detail beside or over the list: the chosen key or server, else the one saved last; its chart is the home's, cut to it. With nothing saved the list alone says so.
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
