import type {Native} from '@effect/ui-native'

import {Array, Function, Number, Option, pipe} from 'effect'

import {Dimensions} from 'react-native'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {updateBar} from '@deslop/components/native'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import type {Modifier} from '@deslop/components/native/host'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {RANGE_GLYPHS, Rail} from '@deslop/components/native/rail'
import {pulling, refreshing} from '@deslop/components/native/refresh'
import {LogoTile} from '@deslop/components/native/tile'
import type {Scheme} from '@deslop/components/styles'
import {remainderColor, systemColor, systemTextColor} from '@deslop/components/system-colors'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {barsOf, boardOf, colorOrder, cpuLabel, indexOf, memoryLabel, servicesAt} from './screen.ts'
import type {Board} from './screen.ts'

import {artwork} from '#inventory/artwork.gen.ts'
import type {AppId} from '#inventory/contract.ts'
import {markOf, symbolOf} from '#inventory/screen.ts'
import {itemOwner, workloadName} from '#inventory/shared.ts'
import type {MachineHistory} from '#metrics/contract.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const TERTIARY = {$type: 'foregroundStyle', style: {hierarchical: 'tertiary', type: 'hierarchical'}}
const NUMERIC = {$type: 'contentTransition', transitionType: 'numericText'}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
// The gutter beside the charts: the machine's scale above, each service's logo below.
const GUTTER = 30
// The time axis under the machine chart, which its gutter leaves room for.
const AXIS = 18
const MACHINE_SHARE = 0.36
const STOPS = Array.reverse(TimeFrame.literals)

const boards = new WeakMap<MachineHistory, Board>()
const drawings = new WeakMap<Board, {key: string; value: ReturnType<typeof barsOf>}>()

function scaleText(system: ExpoUi, text: string, style: Modifier) {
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

export function DeployBoard(h: Native.H<never>, options: {scheme: Scheme; screen: DeployScreen; system: ExpoUi}) {
	return pipe(
		options.screen.machine,
		Option.flatMap(machine => Option.map(machine.history, history => ({history, labels: machine.workloadNames}))),
		Option.match({
			onNone: () => {
				// What a read that failed or came back empty says, with the way to read again; until a read answers, progress.
				const notices = Array.getSomes([
					Option.map(options.screen.listStatus, text => ({retry: options.screen.inventoryFailed, text})),
					Option.fromUndefinedOr(options.screen.historyStatus)
				])
				return h.view.style({flex: 1}).children(
					options.system
						.Host<never>()
						.prop('colorScheme', options.scheme)
						.style({flex: 1})
						.children(
							options.screen.loading || options.screen.historyLoading
								? options.system.Progress<never>()
								: options.system
										.Column<never>()
										.prop('alignment', 'leading')
										.prop('spacing', 12)
										.prop('modifiers', [{$type: 'padding', all: 16}])
										.children(
											Array.map(notices, notice =>
												options.system
													.Column<never>()
													.key(notice.text)
													.prop('alignment', 'leading')
													.prop('spacing', 4)
													.children(
														options.system
															.Text<never>()
															.prop('text', notice.text)
															.prop('modifiers', [{$type: 'font', size: 13}, SECONDARY]),
														notice.retry &&
															options.screen.retry(options.system.Button<never>().prop('label', 'Retry'), 'buttonPress')
													)
											),
											Array.isReadonlyArrayEmpty(notices) &&
												options.system
													.Text<never>()
													.prop('text', 'No readings')
													.prop('modifiers', [{$type: 'font', size: 13}, SECONDARY])
										)
						)
				)
			},
			onSome: drawn => {
				// A board's bars depend only on its readings and colours, so a tap redraws the figures and leaves the charts as they were.
				const board = boards.get(drawn.history) ?? boardOf(drawn.history, options.screen.historyRange)
				boards.set(drawn.history, board)
				const known = colorOrder(drawn.labels, board)
				const colorKey = `${options.scheme}:${Array.join(known, '|')}`
				function colorIndex(id: AppId) {
					return pipe(
						known,
						Array.findFirstIndex(name => name === id),
						Option.getOrElse(Function.constant(0))
					)
				}
				function colorOf(id: AppId) {
					return systemColor(options.scheme, colorIndex(id))
				}
				const saved = drawings.get(board)
				const chart = saved?.key === colorKey ? saved.value : barsOf(board, colorOf, remainderColor[options.scheme])
				drawings.set(board, {key: colorKey, value: chart})
				const ticks = ticksOf(board, options.screen.historyRange)
				const readouts = Array.makeBy(board.moments.length, index =>
					momentLabel(board, options.screen.historyRange, index)
				)
				const system = options.system
				return BoardState(h, {
					key: options.screen.historyRange,
					props: {first: board.first, span: Option.none()},
					view: state => {
						const index = pipe(
							Option.fromUndefinedOr(state.slot),
							Option.flatMap(slot => indexOf(board, slot)),
							Option.getOrElse(() => board.peak)
						)
						const fills = Option.match(Option.flatten(Option.fromUndefinedOr(board.moments[index])), {
							onNone: () => ({cpu: 0, memory: 0, storage: 0}),
							onSome: found => ({
								cpu: Option.getOrElse(found.cpu, Function.constant(0)) / 100,
								memory: found.memoryFill,
								storage: Option.getOrElse(found.storageFill, Function.constant(0))
							})
						})
						const services = servicesAt(board, index)
						const pane = state.height > 0 ? state.height : Dimensions.get('window').height * 0.85
						const machineHeight = pane * MACHINE_SHARE
						const rowHeight = Number.clamp(
							(pane - machineHeight - 22 - 14 * services.length) / Number.max(services.length, 1),
							{maximum: 120, minimum: 64}
						)
						const machine = system
							.Stack<never>()
							.key('machine')
							.prop('spacing', 10)
							.prop('modifiers', [{$type: 'frame', height: machineHeight}])
							.children(
								system
									.Column<never>()
									.prop('alignment', 'leading')
									.prop('spacing', 1)
									.prop('modifiers', [
										{$type: 'frame', alignment: 'topLeading', height: machineHeight - AXIS, width: GUTTER},
										{$type: 'padding', bottom: AXIS}
									])
									.children(
										scaleText(system, 'CPU', SECONDARY),
										scaleText(system, '100%', TERTIARY),
										system.Spacer<never>(),
										scaleText(system, 'RAM', SECONDARY),
										system.Spacer<never>(),
										scaleText(system, memoryLabel(chart.machine.memoryScale), TERTIARY)
									),
								MirrorChart<never>(
									{down: chart.machine.down, readouts, slots: board.moments.length, ticks, up: chart.machine.up},
									state.pick
								)
							)
						const rows = Array.map(services, use => {
							const item = pipe(
								options.screen.rows,
								Array.findFirst(row => itemOwner(row.item) === use.id),
								Option.map(row => row.item)
							)
							const name = Option.match(Option.fromUndefinedOr(drawn.labels[use.id]), {
								onNone: () => Option.match(item, {onNone: () => use.id, onSome: workloadName}),
								onSome: Function.identity
							})
							const mark = markOf(name, item)
							const color = colorOf(use.id)
							const textColor = systemTextColor(options.scheme, colorIndex(use.id))
							const row = system
								.Stack<never>()
								.key(use.id)
								.prop('alignment', 'center')
								.prop('spacing', 10)
								.prop('modifiers', [
									{$type: 'frame', height: rowHeight},
									{$type: 'contentShape', shape: 'rectangle'},
									...(Option.isSome(item) ? [{$type: 'onTapGesture'}] : Array.empty())
								])
								.children(
									LogoTile<never>(system, {...mark, scheme: options.scheme, symbol: symbolOf(name), tint: color}),
									system
										.Column<never>()
										.prop('alignment', 'leading')
										.prop('spacing', 4)
										.children(
											system
												.Stack<never>()
												.prop('spacing', 6)
												.prop('modifiers', [{$type: 'font', size: 14, weight: 'medium'}])
												.children(
													system.Text<never>().prop('text', name).prop('modifiers', [ONE_LINE]),
													system.Spacer<never>(),
													system
														.Text<never>()
														.prop('text', use.cpuRead ? cpuLabel(use.cpu) : '—')
														.prop('modifiers', [
															{$type: 'monospacedDigit'},
															{$type: 'foregroundStyle', style: {color: textColor, type: 'color'}},
															NUMERIC
														]),
													system
														.Text<never>()
														.prop('text', use.read ? memoryLabel(use.memory) : '—')
														.prop('modifiers', [{$type: 'monospacedDigit'}, SECONDARY, NUMERIC])
												),
											MirrorChart<never>(
												{
													down: chart.rows[use.id]?.down ?? [],
													readouts,
													slots: board.moments.length,
													ticks: [],
													up: chart.rows[use.id]?.up ?? []
												},
												state.pick
											)
										)
								)
							return Option.match(item, {
								onNone: () => row,
								onSome: found => options.screen.selectNative(row, 'globalEvent', found.id)
							})
						})
						return h.view.style({flex: 1}).children(
							system
								.Host<never>()
								.prop('colorScheme', options.scheme)
								.style({flex: 1})
								.children(
									system.Navigation<never>().children(
										Rail<never>(
											system,
											{
												choose: options.screen.choose,
												icon: {id: 'services', label: 'All services', source: artwork.deploy},
												rings: [
													{fill: fills.cpu, symbol: 'cpu'},
													{fill: fills.memory, symbol: 'memorychip'},
													{fill: fills.storage, symbol: 'internaldrive'}
												],
												selected: pipe(
													STOPS,
													Array.findFirstIndex(stop => stop === options.screen.range),
													Option.getOrElse(Function.constant(0))
												),
												stops: Array.map(STOPS, range => ({glyph: RANGE_GLYPHS[range], label: range}))
											},
											state.measure(
												system
													.Column<never>()
													.prop('modifiers', [
														{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000},
														{$type: 'onGeometryChange'}
													])
													.children(
														// A pull reads the machine and its services again; the spinner holds until the read answers.
														refreshing(
															h,
															Option.some(pulling(options.screen.pull, {busy: options.screen.pulling}).list),
															bind => {
																const scroll = system
																	.Scroll<never>()
																	.prop('modifiers', Option.isNone(bind) ? Array.empty() : [{$type: 'refreshable'}])
																return Option.match(bind, {
																	onNone: () => scroll,
																	onSome: part => part(scroll)
																}).children(
																	system
																		.Column<never>()
																		.prop('spacing', 14)
																		.prop('modifiers', [{$type: 'padding', horizontal: 16, top: 8}])
																		.children(machine, rows)
																)
															}
														)
													)
											)
										)
									)
								),
							updateBar(h, system)
						)
					}
				})
			}
		})
	)
}
