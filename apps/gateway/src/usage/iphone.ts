import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Number, Option, Record, pipe} from 'effect'

import {Dimensions} from 'react-native'

import {updateBar} from '@deslop/components/native'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {RANGE_GLYPHS, Rail} from '@deslop/components/native/rail'
import {pulling, refreshing} from '@deslop/components/native/refresh'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {remainderColor, systemColor, systemTextColor} from '@deslop/components/system-colors'
import {compactCountOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import {
	barsOf,
	boardOf,
	callsAt,
	callsLabel,
	colorIndexes,
	failedFill,
	failing,
	indexOf,
	keyAt,
	momentLabel,
	spendLabel,
	ticksOf,
	tokensLabel
} from './screen.ts'

import {SPEND_SYMBOLS} from '#ai-metering/screen.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {providerName} from '#ai-proxy/screen.ts'
import {markOf} from '#connections/screen.ts'
import {DirectoryPane} from '#gateway/screen.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const TERTIARY = {$type: 'foregroundStyle', style: {hierarchical: 'tertiary', type: 'hierarchical'}}
const NUMERIC = {$type: 'contentTransition', transitionType: 'numericText'}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
// The gutter beside the charts: the chart's scales above, each row's logo below.
const GUTTER = 30
// The time axis under the chart, which its gutter leaves room for.
const AXIS = 18
const CHART_SHARE = 0.36
const STOPS = Array.reverse(TimeFrame.literals)

type Bars = {readonly down: MirrorOptions['down']; readonly slots: number; readonly up: MirrorOptions['up']}

function scaleText(system: ExpoUi, text: string, style: object) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			{$type: 'font', size: 9, weight: 'semibold'},
			{$type: 'monospacedDigit'},
			ONE_LINE,
			{$type: 'minimumScaleFactor', factor: 0.7},
			style
		])
}

function figure(system: ExpoUi, text: string, style: object) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [{$type: 'monospacedDigit'}, style, NUMERIC])
}

type Content = Exclude<Native.NoTextInput<never>, readonly unknown[]>

// The rail beside the content: the app's icon, a ring for the failing servers, and the range.
function Frame(h: Native.H<never>, options: Parameters<typeof UsageBoard>[1], content: Content) {
	return h.view.style({flex: 1}).children(
		options.system
			.Host<never>()
			.prop('colorScheme', options.scheme)
			.style({flex: 1})
			.children(
				options.system.Navigation<never>().children(
					Rail<never>(
						options.system,
						{
							choose: options.screen.toolbar(false).choose,
							icon: {id: 'all', label: 'All keys and servers', source: options.icon},
							rings: [{fill: failedFill(options.screen.servers.value), symbol: 'exclamationmark.triangle'}],
							selected: pipe(
								STOPS,
								Array.findFirstIndex(stop => stop === options.screen.directory.period),
								Option.getOrElse(Function.constant(0))
							),
							stops: Array.map(STOPS, range => ({glyph: RANGE_GLYPHS[range], label: range}))
						},
						content
					)
				)
			),
		updateBar(h, options.system)
	)
}

// The keys and servers over the range, in one rail and one scroll: what the Gateway app opens on.
export function UsageBoard(
	h: Native.H<never>,
	options: {
		// The app's icon, as a data URL.
		readonly icon: string
		// The provider marks, as data URLs.
		readonly logos: Readonly<Record<AiProvider, string>>
		// A read's notice, with a retry when the read can be asked for again.
		readonly notice: (text: string, retry: boolean) => Exclude<Native.NoTextInput<never>, readonly unknown[]>
		readonly scheme: Scheme
		readonly screen: GatewayScreen
		readonly system: ExpoUi
	}
) {
	const reads = [options.screen.keys, options.screen.servers, options.screen.aiUsage, options.screen.mcpUsage]
	const range = options.screen.directory.period
	const board = boardOf(range, {
		ai: options.screen.aiUsage.value,
		keys: options.screen.keys.value,
		mcp: options.screen.mcpUsage.value,
		servers: options.screen.servers.value
	})
	// One notice stands for every read that failed: its retry asks for them all again.
	const problems = Option.toArray(
		pipe(
			reads,
			Array.findFirst(read => read.problem !== undefined),
			Option.map(read => options.notice(read.problem ?? '', read.retry))
		)
	)
	if (board === undefined) {
		return Frame(
			h,
			options,
			options.system
				.Column<never>()
				.prop('spacing', 12)
				.prop('modifiers', [
					{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000},
					{$type: 'padding', all: 16}
				])
				.children(
					problems,
					Array.some(reads, read => read.loading) &&
						Array.isReadonlyArrayEmpty(problems) &&
						options.system.Progress<never>()
				)
		)
	}
	const indexes = colorIndexes(board)
	// The figures read in the accessible variant of the same colour.
	function textOf(name: string) {
		return systemTextColor(options.scheme, indexes[name] ?? 0)
	}
	const named = Record.fromIterableWith(options.screen.servers.value ?? [], server => [server.id, server])
	const chart = barsOf(board, name => systemColor(options.scheme, indexes[name] ?? 0), remainderColor[options.scheme])
	const ticks = ticksOf(board, range)
	const readouts = Array.makeBy(board.length, index => momentLabel(board, range, index))
	// A half that has not been read is unknown, never zero.
	const aiRead = options.screen.aiUsage.value !== undefined
	const mcpRead = options.screen.mcpUsage.value !== undefined
	const empty = aiRead && mcpRead && board.tokens === 0 && board.calls === 0
	return BoardState(h, {
		key: range,
		props: {first: board.first},
		view: state => {
			const at = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.flatMap(slot => indexOf(board, slot)),
				Option.getOrElse(() => board.peak)
			)
			const pane = Boolean.match(state.height > 0, {
				onFalse: () => Dimensions.get('window').height * 0.85,
				onTrue: Function.constant(state.height)
			})
			const count = board.keys.length + board.servers.length
			const chartHeight = pane * CHART_SHARE
			const rowHeight = Number.clamp((pane - chartHeight - 52 - 14 * count) / Number.max(count, 1), {
				maximum: 120,
				minimum: 64
			})
			const overview = options.system
				.Stack<never>()
				.key('overview')
				.prop('spacing', 10)
				.prop('modifiers', [{$type: 'frame', height: chartHeight}])
				.children(
					options.system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 1)
						.prop('modifiers', [
							{$type: 'frame', alignment: 'topLeading', height: chartHeight - AXIS, width: GUTTER},
							{$type: 'padding', bottom: AXIS}
						])
						.children(
							scaleText(options.system, 'TOKENS', SECONDARY),
							scaleText(
								options.system,
								Boolean.match(aiRead, {onFalse: Function.constant('—'), onTrue: () => compactCountOf(board.tokens)}),
								TERTIARY
							),
							options.system.Spacer<never>(),
							scaleText(options.system, 'MCP', SECONDARY),
							options.system.Spacer<never>(),
							scaleText(
								options.system,
								Boolean.match(mcpRead, {onFalse: Function.constant('—'), onTrue: () => callsLabel(board.calls)}),
								TERTIARY
							)
						),
					MirrorChart<never>({down: chart.down, readouts, slots: board.length, ticks, up: chart.up}, state.pick)
				)
			function row(
				id: string,
				target: DirectoryPane,
				tile: Content,
				name: string,
				figures: readonly Content[],
				bars: Bars
			) {
				return options.screen.directory.open(
					options.system
						.Stack<never>()
						.key(id)
						.prop('alignment', 'center')
						.prop('spacing', 10)
						.prop('modifiers', [
							{$type: 'frame', height: rowHeight},
							{$type: 'contentShape', shape: 'rectangle'},
							{$type: 'onTapGesture'}
						])
						.children(
							tile,
							options.system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 4)
								.children(
									options.system
										.Stack<never>()
										.prop('spacing', 6)
										.prop('modifiers', [{$type: 'font', size: 14, weight: 'medium'}])
										.children(
											options.system.Text<never>().prop('text', name).prop('modifiers', [ONE_LINE]),
											options.system.Spacer<never>(),
											figures
										),
									MirrorChart<never>({...bars, readouts, ticks: []}, state.pick)
								)
						),
					'globalEvent',
					target
				)
			}
			// The figures below read this moment.
			const moment = options.system
				.Text<never>()
				.prop('text', momentLabel(board, range, at))
				.prop('modifiers', [{$type: 'font', size: 12, weight: 'semibold'}, {$type: 'monospacedDigit'}, SECONDARY])
			const keys = Array.map(board.keys, provider => {
				const use = keyAt(board, at, provider)
				return row(
					`key:${provider}`,
					DirectoryPane.cases.Key.make({provider}),
					LogoTile<never>(options.system, {
						scheme: options.scheme,
						source: options.logos[provider],
						tint: textOf(provider)
					}),
					providerName(provider),
					[
						figure(
							options.system,
							Boolean.match(aiRead, {onFalse: Function.constant('—'), onTrue: () => spendLabel(use)}),
							{$type: 'foregroundStyle', style: {color: textOf(provider), type: 'color'}}
						),
						figure(
							options.system,
							Boolean.match(aiRead, {onFalse: Function.constant('—'), onTrue: () => tokensLabel(use)}),
							SECONDARY
						)
					],
					{down: [], slots: board.length, up: chart.keys[provider] ?? []}
				)
			})
			const servers = Array.map(board.servers, id => {
				const server = Option.fromNullishOr(named[id])
				return row(
					`server:${id}`,
					DirectoryPane.cases.Server.make({id}),
					LogoTile<never>(options.system, {
						...markOf(Option.getOrUndefined(server)),
						scheme: options.scheme,
						symbol: 'link',
						tint: textOf(id)
					}),
					Option.match(server, {onNone: Function.constant<string>(id), onSome: found => found.name}),
					[
						figure(
							options.system,
							Boolean.match(mcpRead, {
								onFalse: Function.constant('—'),
								onTrue: () => callsLabel(callsAt(board, at, id))
							}),
							{$type: 'foregroundStyle', style: {color: textOf(id), type: 'color'}}
						),
						figure(
							options.system,
							pipe(
								server,
								Option.exists(failing),
								Boolean.match({onFalse: Function.constant('0 failed'), onTrue: Function.constant('failed')})
							),
							SECONDARY
						)
					],
					{down: chart.servers[id] ?? [], slots: board.length, up: []}
				)
			})
			const spend = Array.map(options.screen.aiUsage.spend ?? [], item =>
				options.system
					.Stack<never>()
					.key(item.id)
					.prop('alignment', 'center')
					.prop('spacing', 10)
					.children(
						LogoTile<never>(options.system, {
							scheme: options.scheme,
							symbol: SPEND_SYMBOLS[item.kind],
							tint: palettes[options.scheme].secondary
						}),
						options.system
							.Text<never>()
							.prop('text', item.name)
							.prop('modifiers', [{$type: 'font', size: 14, weight: 'medium'}, ONE_LINE]),
						options.system.Spacer<never>(),
						figure(options.system, item.cost, {$type: 'font', size: 14, weight: 'medium'}),
						figure(options.system, item.kind, SECONDARY)
					)
			)
			return Frame(
				h,
				options,
				state.measure(
					options.system
						.Column<never>()
						.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}, {$type: 'onGeometryChange'}])
						.children(
							// A pull reads the keys, servers and usage again; the spinner holds until they answer.
							refreshing<never, never>(h, pulling(options.screen.pull, options.screen.pulling).list, bind => {
								const scroll = options.system
									.Scroll<never>()
									.prop(
										'modifiers',
										Boolean.match(bind === undefined, {onFalse: () => [{$type: 'refreshable'}], onTrue: Array.empty})
									)
								return (bind?.(scroll) ?? scroll).children(
									options.system
										.Column<never>()
										.prop('spacing', 14)
										.prop('modifiers', [{$type: 'padding', horizontal: 16, top: 8}])
										.children(
											problems,
											Boolean.match(empty, {
												onFalse: () => overview,
												onTrue: () =>
													options.system
														.Text<never>()
														.prop('text', `No usage in the last ${range}`)
														.prop('modifiers', [SECONDARY])
											}),
											!empty && moment,
											keys,
											servers,
											spend
										)
								)
							})
						)
				)
			)
		}
	})
}
