import {Array, Filter, Function, Option, pipe} from 'effect'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {compactCountFormat, countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {heroMetrics} from '@deslop/components/native/hero'
import {BoardState} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {chartCell, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {READY, shownItem} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import {barsOf, callsOver, indexOf, keyOver, lookupRead, spanOf, spendLabel, tokensOver} from './screen.ts'
import type {Board} from './screen.ts'

import {keyDetail, keyTile} from '#ai-proxy/iphone.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import {serverDetail, serverTile} from '#connections/iphone.ts'
import type {ServerRow} from '#connections/screen.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

// What both columns draw from: the board over the range, the app's hue, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly hue: string
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

// Bars over a board's slots: time along the foot, and a finger across them names each slot.
function boardChart(board: Board, period: TimeFrame, up: readonly MirrorBar[]) {
	return {
		down: [],
		readouts: Array.makeBy(board.length, index => momentLabel(board, period, index)),
		slots: board.length,
		span: period,
		ticks: Array.filter(ticksOf(board, period), (_tick, index) => index % 2 === 0),
		up
	} satisfies MirrorOptions
}

// The home: what needs him and why, the range, the chart of tokens over it, then every other key and server with its one number.
export function home(
	h: PhoneHost,
	screen: GatewayScreen,
	scheme: Scheme,
	directory: Directory,
	layout: {readonly beside: boolean}
) {
	const period = screen.directory.usagePeriod
	const [calm, needs] = Array.partition(
		directory.servers,
		Filter.fromPredicate(server => Option.isNone(server.problem))
	)
	const [keys, refused] = Array.partition(
		directory.keys,
		Filter.fromPredicate(key => Option.isNone(key.problem))
	)
	const answer = [
		...Array.map(needs, server =>
			row<never>(system, {
				action: Option.getOrUndefined(
					Option.map(server.action, label =>
						rowAction<never>(system, {disabled: false, hue: directory.hue, label}, el =>
							screen.connect(el, 'buttonPress', server.id)
						)
					)
				),
				id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
				mark: serverTile(scheme, server),
				name: server.name,
				pending: Option.contains(screen.connecting, server.id),
				subtitle: Option.getOrUndefined(server.problem)
			})
		),
		...Array.map(refused, key =>
			row<never>(system, {
				color: palettes[scheme].error,
				id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
				mark: keyTile(scheme, key.provider),
				name: key.name,
				subtitle: Option.getOrUndefined(key.problem)
			})
		)
	]
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: Option.some(period)
		},
		view: state => {
			// The slot a finger is on, else the whole range: every number follows it.
			const span = Option.map(directory.board, board => ({
				board,
				slots: spanOf(
					board,
					Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot))
				)
			}))
			// Each figure is drawn only from its own read: an AI read that failed leaves the keys at —, not at nothing spent.
			const spent = Option.filter(span, () => Option.isSome(screen.aiUsage.value))
			const called = Option.filter(span, () => Option.isSome(screen.mcpUsage.value))
			return list<never>(system, {
				key: 'home',
				rows: [
					Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
					...Option.toArray(
						Option.map(spent, found =>
							chartCell<never>(system, {
								chart: boardChart(found.board, period, barsOf(found.board, directory.hue).up),
								pick: state.pick,
								range: {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.directory.period},
								total: Option.some({
									unit: 'tokens',
									value: compactCountFormat.format(tokensOver(found.board, found.slots))
								})
							})
						)
					),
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
										onSome: found => countFormat.format(callsOver(found.board, found.slots, server.id))
									})
								})
							)
						)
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

// A detail with nothing to show: a system notice once the lists it is looked up in answered; until then it waits, and a failed one says so with Retry.
function unavailableColumn(lists: readonly PaneRead[], options: Parameters<typeof unavailable<never>>[1]) {
	return Option.match(lookupRead(lists), {
		onNone: () =>
			({content: () => unavailable<never>(system, options), read: READY, title: ''}) satisfies ColumnOptions<never>,
		onSome: read => ({content: Function.constUndefined, read, title: ''}) satisfies ColumnOptions<never>
	})
}

// The detail beside or over the list: the chosen key or server, else the one saved last; its chart is the home's, cut to it.
export function detail(h: PhoneHost, screen: GatewayScreen, scheme: Scheme, directory: Directory) {
	const period = screen.directory.usagePeriod
	return Option.match(shownPane(screen.directory.pane, directory), {
		onNone: () =>
			unavailableColumn([screen.keys, screen.servers], {
				cause: 'Add an AI key or an MCP server URL with +.',
				symbol: 'key',
				title: 'No Keys or Servers'
			}),
		onSome: pane =>
			Option.match(
				DirectoryPane.match(pane, {
					Key: key =>
						pipe(
							directory.keys,
							Array.findFirst(found => found.provider === key.provider),
							Option.map(found => ({names: [], read: screen.aiUsage, subtitle: found.masked, title: found.name}))
						),
					Server: server =>
						pipe(
							directory.servers,
							Array.findFirst(found => found.id === server.id),
							// A server that needs him says why under its name, where a failed connect leaves its page.
							Option.map(found => ({
								names: found.names,
								read: screen.mcpUsage,
								subtitle: Option.getOrElse(found.problem, () => found.host),
								title: found.name
							}))
						)
				}),
				{
					onNone: () =>
						unavailableColumn(DirectoryPane.match(pane, {Key: () => [screen.keys], Server: () => [screen.servers]}), {
							cause: 'Gateway no longer has this key or server.',
							symbol: 'questionmark.folder',
							title: 'Not Found'
						}),
					onSome: found =>
						({
							content: () =>
								Option.getOrUndefined(
									Option.map(directory.board, board =>
										BoardState(h, {
											key: `detail:${paneId(pane)}`,
											props: {first: board.first, span: Option.some(period)},
											view: state => {
												const bars = barsOf(board, directory.hue)
												const slots = spanOf(
													board,
													Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot))
												)
												function chart(up: readonly MirrorBar[]) {
													return chartCell<never>(system, {
														chart: boardChart(board, period, up),
														height: 110,
														pick: state.pick,
														total: Option.none()
													})
												}
												return DirectoryPane.match(pane, {
													Key: key => {
														const use = keyOver(board, slots, key.provider)
														return keyDetail({
															chart: chart(bars.keys[key.provider] ?? []),
															hero: heroMetrics<never>(system, 'kpis', [
																{label: 'SPEND', value: spendLabel(use)},
																{label: 'TOKENS', value: compactCountFormat.format(use.tokens)}
															]),
															provider: key.provider,
															scheme,
															usage: screen.aiUsage.value
														})
													},
													Server: server =>
														serverDetail({
															chart: chart(bars.servers[server.id] ?? []),
															hero: heroMetrics<never>(system, 'kpis', [
																{label: 'CALLS', value: countFormat.format(callsOver(board, slots, server.id))}
															]),
															id: server.id,
															names: found.names
														})
												})
											}
										})
									)
								),
							read: found.read,
							subtitle: found.subtitle,
							title: found.title,
							// A key is pasted again from its own page.
							toolbar: DirectoryPane.match(pane, {Key: Function.constTrue, Server: Function.constFalse})
								? {
										actions: [
											{
												id: 'replace',
												label: 'Replace',
												nativeSymbol: 'arrow.clockwise' as const,
												symbol: 'arrow.clockwise' as const
											}
										],
										choose: screen.toolbar.choose
									}
								: undefined
						}) satisfies ColumnOptions<never>
				}
			)
	})
}
