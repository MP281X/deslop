import {Array, Filter, Function, Option, pipe} from 'effect'

import {momentLabel, ticksOf} from '@deslop/components/board'
import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {heroMetrics} from '@deslop/components/native/hero'
import {BoardState} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {chartCell, list, rangeRow, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {READY} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import {barsOf, callsOver, indexOf, keyOver, spanOf, spendLabel, totalsOver} from './screen.ts'
import type {Board} from './screen.ts'

import {keyDetail, keyTile} from '#ai-proxy/iphone.ts'
import {PROVIDERS} from '#ai-proxy/screen.ts'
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

// The home: what needs him, the range, the chart of tokens over it, then every other key and server with its one number.
export function home(h: PhoneHost, screen: GatewayScreen, scheme: Scheme, directory: Directory) {
	const period = screen.directory.usagePeriod
	const [calm, needs] = Array.partition(
		directory.servers,
		Filter.fromPredicate(server => Option.isNone(server.item.problem))
	)
	const [refused, keys] = Array.partition(
		directory.keys,
		Filter.fromPredicate(key => key.refused)
	)
	const answer = [
		...Array.map(needs, server =>
			row<never>(system, {
				action: rowAction<never>(
					system,
					{
						disabled: screen.busy,
						hue: directory.hue,
						label: Option.contains(server.action, 'Reconnect') ? 'Reconnect' : 'Sign In'
					},
					el => screen.connect(el, 'buttonPress', server.id)
				),
				id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
				mark: serverTile(scheme, server),
				name: server.item.title
			})
		),
		...Array.map(refused, key =>
			row<never>(system, {
				color: palettes[scheme].error,
				id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
				mark: keyTile(scheme, key.provider),
				name: key.item.title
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
			// The range sits among the column's toolbar actions, never in the list.
			rangeRow(system, {
				choose: screen.toolbar(false).choose,
				ranges: TimeFrame.literals,
				selected: screen.directory.period
			})
			return list<never>(system, {
				key: 'home',
				rows: [
					Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
					...Option.toArray(
						Option.map(span, found =>
							chartCell<never>(system, {
								chart: boardChart(
									found.board,
									period,
									barsOf(found.board, Function.constant(directory.hue), directory.hue).up
								),
								pick: state.pick,
								total: Option.some({
									unit: 'tokens',
									value: compactCountFormat.format(totalsOver(found.board, found.slots).tokens)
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
									name: key.item.title,
									value: Option.match(span, {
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
									name: server.item.title,
									value: Option.match(span, {
										onNone: Function.constant('—'),
										onSome: found => countFormat.format(callsOver(found.board, found.slots, server.id))
									})
								})
							)
						)
				],
				selection: {id: screen.directory.selection.id, select: screen.directory.chosen}
			})
		}
	})
}

function unavailable(title: string, symbol: SFSymbol) {
	return {
		content: () => system.Unavailable<never>().prop('title', title).prop('systemImage', symbol),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the chosen key or server, else the one saved last; its chart is the home's, cut to it.
export function detail(h: PhoneHost, screen: GatewayScreen, scheme: Scheme, directory: Directory) {
	const period = screen.directory.usagePeriod
	return Option.match(shownPane(screen.directory.pane, directory), {
		onNone: () => unavailable('No Keys or Servers', 'key'),
		onSome: pane =>
			Option.match(
				DirectoryPane.match(pane, {
					Key: key =>
						pipe(
							directory.keys,
							Array.findFirst(found => found.provider === key.provider),
							Option.map(found => ({read: screen.aiUsage, subtitle: found.masked, title: PROVIDERS[key.provider].name}))
						),
					Server: server =>
						pipe(
							directory.servers,
							Array.findFirst(found => found.id === server.id),
							Option.map(found => ({read: screen.mcpUsage, subtitle: found.detail, title: found.item.title}))
						)
				}),
				{
					onNone: () => unavailable('Not Found', 'questionmark.folder'),
					onSome: found =>
						({
							content: () =>
								Option.getOrUndefined(
									Option.map(directory.board, board =>
										BoardState(h, {
											key: `detail:${paneId(pane)}`,
											props: {first: board.first, span: Option.some(period)},
											view: state => {
												const bars = barsOf(board, Function.constant(directory.hue), directory.hue)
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
													Server: server => {
														const names = pipe(
															screen.servers.value,
															Option.flatMap(Array.findFirst(item => item.id === server.id)),
															Option.match({
																onNone: Function.constant<readonly string[]>([]),
																onSome: item => item.names
															})
														)
														return serverDetail({
															chart: chart(bars.servers[server.id] ?? []),
															hero: heroMetrics<never>(system, 'kpis', [
																{label: 'CALLS', value: countFormat.format(callsOver(board, slots, server.id))},
																{label: 'TOOLS', value: countFormat.format(names.length)}
															]),
															id: server.id,
															names
														})
													}
												})
											}
										})
									)
								),
							// Until the board is drawn the detail waits as the read does.
							read: {...found.read, loading: Option.isNone(directory.board) && Option.isNone(found.read.problem)},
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
										choose: screen.toolbar(false).choose
									}
								: undefined
						}) satisfies ColumnOptions<never>
				}
			)
	})
}
