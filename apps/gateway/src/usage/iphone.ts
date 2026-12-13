import {Array, Filter, Function, Option, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {loadingView, unavailable, unavailableView} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {READY, shownItem} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import {callsOver, keyOver, lookupRead, spendLabel, spendParts, totalOver} from './screen.ts'

import {keyColumn, keyTile, spendSections} from '#ai-proxy/iphone.ts'
import {serverColumn, serverFix, serverTile} from '#connections/iphone.ts'
import {ADD_ITEMS} from '#entry/screen.ts'
import {HOME_CHART, RESERVED_SPEND, spanned, spendFigure, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

// The home: what needs him and why, what AI cost over the range and its chart, every other key and server with its one number, then the same spend by app and by model.
export function home(
	h: PhoneHost,
	screen: GatewayScreen,
	scheme: Scheme,
	directory: Directory,
	layout: {readonly beside: boolean}
) {
	if (
		Array.isReadonlyArrayEmpty(directory.keys) &&
		Array.isReadonlyArrayEmpty(directory.servers) &&
		!Option.exists(screen.aiUsage.value, usage => Array.isReadonlyArrayNonEmpty(usage.report.series))
	) {
		// One list answered empty while the other is still read, or failed: nothing is known to be missing yet.
		if (screen.keys.loading || screen.servers.loading) return loadingView<never>(system)
		return pipe(
			Array.map([screen.servers, screen.keys], read =>
				Option.map(read.problem, problem => ({problem, retry: read.retry}))
			),
			Array.getSomes,
			Array.head,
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
						title: failed.problem
					})
			})
		)
	}
	const [calm, needs] = Array.partition(
		directory.servers,
		Filter.fromPredicate(server => Option.isNone(server.problem))
	)
	const [keys, refused] = Array.partition(
		directory.keys,
		Filter.fromPredicate(key => Option.isNone(key.problem))
	)
	// What needs him, first: each server and each key with why in the error colour and the one action that answers it.
	const answer = [
		...Array.getSomes(
			Array.map(
				[
					screen.servers,
					screen.keys,
					screen.mcpUsage,
					...(Option.isSome(screen.aiUsage.value) ? [screen.aiUsage] : [])
				],
				(read: PaneRead) =>
					Option.map(read.problem, problem =>
						row<never>(system, {
							action: read.retry
								? rowAction<never>(system, {disabled: false, hue: directory.hue, label: 'Retry'}, el =>
										screen.retry(el, 'buttonPress')
									)
								: undefined,
							id: problem,
							name: problem,
							wrap: true
						})
					)
			)
		),
		...Array.map(needs, server =>
			row<never>(system, {
				...serverFix(screen, directory.hue, server),
				id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
				mark: serverTile(scheme, server),
				name: server.name,
				subtitle: Option.getOrUndefined(server.problem),
				subtitleColor: palettes[scheme].error,
				wrap: true
			})
		),
		...Array.map(refused, key =>
			row<never>(system, {
				action: rowAction<never>(system, {disabled: screen.busy, hue: directory.hue, label: 'Replace'}, el =>
					screen.replace(el, 'buttonPress', key.provider)
				),
				id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
				mark: keyTile(scheme, key.provider),
				name: key.name,
				subtitle: Option.getOrUndefined(key.problem),
				subtitleColor: palettes[scheme].error,
				wrap: true
			})
		)
	]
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
					Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
					usageCell(screen, scheme, {
						drawn: Option.map(spent, found => ({
							axis: found.drawing.axis,
							figure: spendFigure(totalOver(found.board, found.slots)),
							up: found.drawing.bars.up
						})),
						failed: 'Couldn’t Load Spend',
						height: HOME_CHART,
						pick: state.pick,
						ranged: !layout.beside,
						read: screen.aiUsage,
						reserved: RESERVED_SPEND
					}),
					Array.isReadonlyArrayNonEmpty(keys) &&
						section<never>(
							system,
							'keys',
							'Keys',
							Array.map(keys, key =>
								row<never>(system, {
									id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
									mark: keyTile(scheme, key.provider),
									name: key.name,
									value: Option.match(spent, {
										onNone: Function.constant('—'),
										onSome: found => spendLabel(keyOver(found.board, found.slots, key.provider))
									})
								})
							)
						),
					Array.isReadonlyArrayNonEmpty(calm) &&
						section<never>(
							system,
							'servers',
							'Servers',
							Array.map(calm, server =>
								row<never>(system, {
									id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
									mark: serverTile(scheme, server),
									name: server.name,
									value: Option.match(called, {
										onNone: Function.constant('—'),
										onSome: found => {
											const calls = callsOver(found.board, found.slots, server.id)
											return `${countFormat.format(calls)} ${calls === 1 ? 'call' : 'calls'}`
										}
									})
								})
							)
						),
					// Last, so the rows above keep their place when the spend lands.
					...Option.match(spent, {
						onNone: Array.empty,
						onSome: found =>
							spendSections(scheme, spendParts(screen.aiUsage.value, found.board, found.slots, Option.none()))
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
function missing(lists: readonly PaneRead[]) {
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
export function detail(h: PhoneHost, screen: GatewayScreen, scheme: Scheme, directory: Directory) {
	return Option.match(shownPane(screen.directory.pane, directory), {
		onNone: () =>
			({
				content: Function.constUndefined,
				read: {...READY, loading: screen.keys.loading || screen.servers.loading},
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
							onSome: found => keyColumn(h, screen, scheme, directory, found)
						})
					),
				Server: server =>
					pipe(
						directory.servers,
						Array.findFirst(found => found.id === server.id),
						Option.match({
							onNone: () => missing([screen.servers]),
							onSome: found => serverColumn(h, screen, scheme, directory, found)
						})
					)
			})
	})
}
