import {Array, Function, Option, Record, pipe} from 'effect'

import {font, frame, listRowBackground, listRowInsets} from '@expo/ui/swift-ui/modifiers'

import {KEPT_ROW} from '@deslop/components/native/expo-ui'
import {SECONDARY, bordered, page, section, system, text, titled, waitingRow} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {rangePicker} from '@deslop/components/native/navigation'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {remainderColor, systemColor, systemTextColor} from '@deslop/components/system-colors'
import {compactCountFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import {
	barsOf,
	callsLabel,
	callsOver,
	failing,
	indexOf,
	keyOver,
	momentLabel,
	spanOf,
	spendLabel,
	ticksOf,
	tokensLabel,
	totalsOver
} from './screen.ts'
import type {Board} from './screen.ts'

import {SPEND_SYMBOLS} from '#ai-metering/screen.ts'
import {figure, heading, keyRow, keyTile} from '#ai-proxy/iphone.ts'
import type {Leaf} from '#ai-proxy/iphone.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import type {WatchedConnection} from '#connections/contract.ts'
import {serverRow} from '#connections/iphone.ts'
import type {ServerRow} from '#connections/screen.ts'
import {DirectoryPane, paneId} from '#gateway/screen.ts'

// The chart over the keys and servers, of the whole range.
const CHART_HEIGHT = 150

// The Servers section's place among the home's sections, under the range, the rings, the usage and the keys when there are any.
export function serversSection(screen: GatewayScreen) {
	return Option.exists(screen.keys.rows, Array.isReadonlyArrayNonEmpty) ? 4 : 3
}

// The home's sections: the range under the title, what stands, the keys and servers over time, then what the range cost. A pending range keeps the keys and servers and waits only in the chart.
export function usageSections(
	h: PhoneHost,
	options: {
		readonly board: Option.Option<Board>
		// What stands: the rings under the range.
		readonly health: Option.Option<Leaf>
		readonly indexes: Readonly<Record<string, number>>
		// The open Duo's sidebar, where a row has no chevron.
		readonly open: boolean
		readonly scheme: Scheme
		readonly screen: GatewayScreen
		readonly state: Parameters<Parameters<typeof BoardState>[1]['view']>[0]
	}
) {
	const aiRead = Option.isSome(options.screen.aiUsage.value)
	const mcpRead = Option.isSome(options.screen.mcpUsage.value)
	const shown = Option.map(options.board, board => ({
		bars: barsOf(
			board,
			name => systemColor(options.scheme, options.indexes[name] ?? 0),
			remainderColor[options.scheme]
		),
		board,
		readouts: Array.makeBy(board.length, index => momentLabel(board, options.screen.directory.usagePeriod, index))
	}))
	// The slot the finger chose, else the whole range: every figure says the range's total until the chart is scrubbed.
	const scrubbed = Option.flatMap(shown, found =>
		Option.flatMap(Option.fromUndefinedOr(options.state.slot), slot => indexOf(found.board, slot))
	)
	const named = pipe(
		options.screen.servers.value,
		Option.getOrElse(Array.empty<WatchedConnection>),
		Record.fromIterableWith(server => [server.id, server])
	)
	const keyRows = pipe(
		options.screen.keys.rows,
		Option.getOrElse(Array.empty<KeyRow>),
		Array.map(row => {
			const target = DirectoryPane.cases.Key.make({provider: row.provider})
			const use = Option.map(shown, found => keyOver(found.board, spanOf(found.board, scrubbed), row.provider))
			return keyRow(h, options.scheme, row, {
				chevron: !options.open,
				color: systemTextColor(options.scheme, options.indexes[row.provider] ?? 0),
				id: paneId(target),
				more: Option.match(use, {
					onNone: Function.constant('—'),
					onSome: found => `${spendLabel(found)} · ${tokensLabel(found)}`
				}),
				select: (el, event) => options.screen.directory.open(el, event, target)
			})
		})
	)
	const serverRows = pipe(
		options.screen.servers.rows,
		Option.getOrElse(Array.empty<ServerRow>),
		Array.map(row => {
			const target = DirectoryPane.cases.Server.make({id: row.id})
			const calls = Option.map(shown, found => callsOver(found.board, spanOf(found.board, scrubbed), row.id))
			return serverRow(h, options.screen, options.scheme, row, {
				chevron: !options.open,
				id: paneId(target),
				more: `${Option.match(calls, {onNone: Function.constant('—'), onSome: callsLabel})} · ${
					Option.exists(Option.fromNullishOr(named[row.id]), failing) ? 'failed' : '0 failed'
				}`,
				select: (el, event) => options.screen.directory.open(el, event, target)
			})
		})
	)
	const empty = Option.exists(shown, found => aiRead && mcpRead && found.board.tokens === 0 && found.board.calls === 0)
	return [
		section(
			'range',
			'',
			system
				.Group<never>()
				.prop('modifiers', [
					listRowBackground('#00000000'),
					listRowInsets({bottom: 0, leading: 0, top: 0, trailing: 0}),
					KEPT_ROW
				])
				.children(
					rangePicker<never>(system, {
						choose: options.screen.toolbar(false).choose,
						ranges: TimeFrame.literals,
						selected: options.screen.directory.period
					})
				)
		),
		...Option.toArray(options.health),
		section(
			'usage',
			`Usage · ${options.screen.directory.usagePeriod}`,
			Option.match(shown, {
				onNone: () =>
					system
						.Stack<never>()
						.key('pending')
						.prop('modifiers', [KEPT_ROW])
						.children(system.Spacer<never>(), system.Progress<never>(), system.Spacer<never>()),
				onSome: found => {
					if (empty) {
						return text(`No usage in the last ${options.screen.directory.usagePeriod}`, [SECONDARY, KEPT_ROW]).key(
							'none'
						)
					}
					const moment = totalsOver(found.board, spanOf(found.board, scrubbed))
					return [
						system
							.Column<never>()
							.key('chart')
							.prop('modifiers', [frame({height: CHART_HEIGHT}), KEPT_ROW])
							.children(
								MirrorChart<never>(
									{
										down: found.bars.down,
										readouts: found.readouts,
										slots: found.board.length,
										span: options.screen.directory.usagePeriod,
										ticks: Array.filter(
											ticksOf(found.board, options.screen.directory.usagePeriod),
											(_tick, index) => index % 2 === 0
										),
										up: found.bars.up
									},
									options.state.pick
								)
							),
						system
							.Stack<never>()
							.key('moment')
							.prop('spacing', 24)
							.prop('modifiers', [KEPT_ROW])
							.children(
								titled(
									aiRead ? compactCountFormat.format(moment.tokens) : '—',
									`Tokens · ${Option.match(scrubbed, {
										onNone: () => options.screen.directory.usagePeriod,
										onSome: at => momentLabel(found.board, options.screen.directory.usagePeriod, at)
									})}`
								),
								titled(mcpRead ? callsLabel(moment.calls) : '—', 'MCP')
							)
					]
				}
			})
		),
		!Array.isReadonlyArrayEmpty(keyRows) && section('keys', 'Keys', keyRows),
		!Array.isReadonlyArrayEmpty(serverRows) && section('servers', 'Servers', serverRows),
		...pipe(
			options.screen.aiUsage.spend,
			Option.filter(spend => Array.isReadonlyArrayNonEmpty(spend)),
			Option.match({
				onNone: Array.empty,
				onSome: spend => [
					section(
						'spend',
						`Spend · ${options.screen.directory.usagePeriod}`,
						Array.map(spend, item =>
							system
								.Stack<never>()
								.key(item.id)
								.prop('spacing', 12)
								.prop('modifiers', [KEPT_ROW])
								.children(
									LogoTile<never>(system, {
										scheme: options.scheme,
										symbol: SPEND_SYMBOLS[item.kind],
										tint: palettes[options.scheme].secondary
									}),
									titled(item.name, item.kind),
									figure(item.cost, font({textStyle: 'body'}))
								)
						)
					)
				]
			})
		),
		...pipe(
			[options.screen.keys, options.screen.servers, options.screen.aiUsage, options.screen.mcpUsage],
			Array.findFirst((read: {readonly problem: Option.Option<string>; readonly retry: boolean}) =>
				Option.map(read.problem, problem =>
					section(
						'stale',
						'',
						waitingRow(
							'stale',
							problem,
							'',
							read.retry ? Option.some(options.screen.retry(bordered('Retry'), 'buttonPress')) : Option.none()
						)
					)
				)
			),
			Option.toArray
		)
	]
}

// A key's page before its own read: what the home already has for it, its spend and tokens over the range and its chart.
export function keySummary(
	h: PhoneHost,
	options: {
		readonly board: Board
		readonly indexes: Readonly<Record<string, number>>
		readonly row: KeyRow
		readonly scheme: Scheme
		readonly screen: GatewayScreen
	}
) {
	const chart = barsOf(
		options.board,
		name => systemColor(options.scheme, options.indexes[name] ?? 0),
		remainderColor[options.scheme]
	)
	const total = keyOver(options.board, spanOf(options.board, Option.none()), options.row.provider)
	return page(
		`key:${options.row.provider}`,
		[
			section(
				'heading',
				'',
				heading(options.scheme, {
					cover: keyTile(options.scheme, options.row.provider),
					line: Option.match(options.row.item.problem, {
						onNone: () => options.row.masked,
						onSome: problem => problem.reason
					}),
					problem: options.row.refused
				})
			),
			section(
				'chart',
				`Tokens · ${options.screen.directory.period}`,
				BoardState(h, {
					key: `summary:${options.row.provider}:${options.screen.directory.period}`,
					props: {first: options.board.first, span: Option.none()},
					view: state =>
						system
							.Column<never>()
							.prop('modifiers', [frame({height: CHART_HEIGHT})])
							.children(
								MirrorChart<never>(
									{
										down: [],
										readouts: Array.makeBy(options.board.length, index =>
											momentLabel(options.board, options.screen.directory.period, index)
										),
										slots: options.board.length,
										ticks: ticksOf(options.board, options.screen.directory.period),
										up: chart.keys[options.row.provider] ?? []
									},
									state.pick
								)
							)
				})
			),
			section(
				'totals',
				'',
				system
					.Stack<never>()
					.key('totals')
					.prop('spacing', 24)
					.children(titled(tokensLabel(total), 'Tokens'), titled(spendLabel(total), 'Cost'))
			)
		],
		Option.none()
	)
}
