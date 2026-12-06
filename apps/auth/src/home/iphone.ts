import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Number, Option, pipe} from 'effect'

import {Dimensions} from 'react-native'

import {updateBar} from '@deslop/components/native'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {placedToolbar, signOutOf, withProfile} from '@deslop/components/native/navigation'
import {RANGE_GLYPHS, Rail} from '@deslop/components/native/rail'
import {pulling, refreshing} from '@deslop/components/native/refresh'
import type {Scheme} from '@deslop/components/styles'
import {systemColor, systemTextColor} from '@deslop/components/system-colors'
import {compactCountOf, countOf} from '@deslop/runtime/shared/format'
import {timeFrameLabel} from '@deslop/runtime/shared/time'

import {
	DENIED_COLOR,
	RANGES,
	barsOf,
	bucketOf,
	indexOf,
	momentAt,
	momentLabel,
	shareOf,
	ticksOf,
	totalOf
} from './screen.ts'
import type {Board, HomeScreen} from './screen.ts'

import {marks} from '#identity/shared.ts'
import {Portrait} from '#people/iphone.ts'
import {SessionTile} from '#sessions/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const TERTIARY = {$type: 'foregroundStyle', style: {hierarchical: 'tertiary', type: 'hierarchical'}}
const NUMERIC = {$type: 'contentTransition', transitionType: 'numericText'}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
// The gutter beside the charts: each half's scale.
const GUTTER = 30
// The time axis under the chart, which its gutter leaves room for.
const AXIS = 18
const CHART_SHARE = 0.36
const PERSON = 44
const AVATAR = 36

const drawings = new WeakMap<Board, {key: Scheme; value: ReturnType<typeof barsOf>}>()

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

// Requests over time across the person's sessions, and one row per session under it, beside the Duo rail.
export function AuthBoard(h: Native.H<never>, options: {scheme: Scheme; screen: HomeScreen; system: ExpoUi}) {
	const home = options.screen.home
	const board = home.board
	const system = options.system
	const notices = Array.map(home.notices, notice =>
		system
			.Column<never>()
			.key(notice.text)
			.prop('alignment', 'leading')
			.prop('spacing', 4)
			.children(
				system
					.Text<never>()
					.prop('text', notice.text)
					.prop('modifiers', [{$type: 'font', size: 13}, SECONDARY]),
				Option.match(Option.fromUndefinedOr(notice.retry), {
					onNone: Function.constUndefined,
					onSome: target => options.screen.reload(system.Button<never>().prop('label', 'Retry'), 'buttonPress', target)
				})
			)
	)
	if (board === undefined) {
		return h.view.style({flex: 1}).children(
			system
				.Host<never>()
				.prop('colorScheme', options.scheme)
				.style({flex: 1})
				.children(
					Boolean.match(home.loading && Array.isReadonlyArrayEmpty(notices), {
						onFalse: () =>
							system
								.Column<never>()
								.prop('modifiers', [{$type: 'padding', all: 16}])
								.children(notices),
						onTrue: () => system.Progress<never>()
					})
				)
		)
	}
	// A board's bars depend only on its readings and colours, so a tap redraws the figures and leaves the charts as they were.
	const saved = drawings.get(board)
	const chart = Boolean.match(saved?.key === options.scheme, {
		onFalse: () =>
			barsOf(board, index => systemColor(options.scheme, index), systemColor(options.scheme, DENIED_COLOR)),
		onTrue: () =>
			saved?.value ??
			barsOf(board, index => systemColor(options.scheme, index), systemColor(options.scheme, DENIED_COLOR))
	})
	drawings.set(board, {key: options.scheme, value: chart})
	const ticks = ticksOf(board, home.range)
	const readouts = Array.makeBy(board.slots, index => momentLabel(board, home.range, index))
	const bucket = bucketOf(home.range)
	const profile = home.profile
	// Figures not read yet are held as a dash, never a zero.
	function figure(text: string) {
		return Boolean.match(home.requested, {onFalse: Function.constant('—'), onTrue: Function.constant(text)})
	}
	const rail = pipe(
		RANGES,
		Array.findFirstIndex(stop => stop === home.range),
		Option.getOrElse(Function.constant(0))
	)
	return BoardState(h, {
		key: home.range,
		props: {first: board.first},
		view: state => {
			const index = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.flatMap(slot => indexOf(board, slot)),
				Option.getOrElse(() => board.peak)
			)
			const moment = momentAt(board, index)
			const pane = Boolean.match(state.height > 0, {
				onFalse: () => Dimensions.get('window').height * 0.85,
				onTrue: Function.constant(state.height)
			})
			const chartHeight = pane * CHART_SHARE
			const rowHeight = Number.clamp(
				(pane - chartHeight - PERSON - 22 - 14 * board.rows.length) / Number.max(board.rows.length, 1),
				{maximum: 120, minimum: 64}
			)
			const requests = system
				.Stack<never>()
				.key('requests')
				.prop('spacing', 10)
				.prop('modifiers', [{$type: 'frame', height: chartHeight}])
				.children(
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 1)
						.prop('modifiers', [
							{$type: 'frame', alignment: 'topLeading', height: chartHeight - AXIS, width: GUTTER},
							{$type: 'padding', bottom: AXIS}
						])
						.children(
							scaleText(system, 'REQ', SECONDARY),
							scaleText(system, `per ${bucket.short}`, TERTIARY),
							scaleText(system, figure(compactCountOf(chart.all.upScale)), TERTIARY),
							system.Spacer<never>(),
							scaleText(system, 'DENIED', SECONDARY),
							scaleText(system, `per ${bucket.short}`, TERTIARY),
							system.Spacer<never>(),
							scaleText(system, figure(compactCountOf(chart.all.downScale)), TERTIARY)
						),
					MirrorChart<never>({down: chart.all.down, readouts, slots: board.slots, ticks, up: chart.all.up}, state.pick)
				)
			const rows = Array.map(board.rows, row => {
				const color = systemColor(options.scheme, row.color)
				const textColor = systemTextColor(options.scheme, row.color)
				const count = row.counts[index]
				return system
					.Stack<never>()
					.key(row.id)
					.prop('alignment', 'center')
					.prop('spacing', 10)
					.prop('modifiers', [{$type: 'frame', height: rowHeight}])
					.children(
						SessionTile(system, options.scheme, row, color),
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
										system.Text<never>().prop('text', `${row.device} · ${row.address}`).prop('modifiers', [ONE_LINE]),
										system.Spacer<never>(),
										system
											.Text<never>()
											.prop(
												'text',
												Boolean.match(home.requested, {
													onFalse: Function.constant('—'),
													onTrue: () => countOf(totalOf(count ?? {allowed: 0, denied: 0}))
												})
											)
											.prop('modifiers', [
												{$type: 'monospacedDigit'},
												{$type: 'foregroundStyle', style: {color: textColor, type: 'color'}},
												NUMERIC
											]),
										row.seen !== undefined &&
											system
												.Text<never>()
												.prop('text', row.seen)
												.prop('modifiers', [{$type: 'font', size: 12}, SECONDARY])
									),
								MirrorChart<never>(
									{
										down: chart.rows[row.id]?.down ?? [],
										readouts,
										slots: board.slots,
										ticks: [],
										up: chart.rows[row.id]?.up ?? []
									},
									state.pick
								)
							)
					)
			})
			return withProfile<never>(h, system, signOutOf(options.screen.toolbar), account =>
				h.view.style({flex: 1}).children(
					system
						.Host<never>()
						.prop('colorScheme', options.scheme)
						.style({flex: 1})
						.children(
							system.Navigation<never>().children(
								placedToolbar<never>(
									system,
									Rail<never>(
										system,
										{
											choose: options.screen.toolbar.choose,
											icon: {id: 'list', label: 'People and sessions', source: marks.auth},
											rings: [{fill: shareOf(moment), symbol: 'hand.raised'}],
											selected: rail,
											stops: Array.map(RANGES, range => ({glyph: RANGE_GLYPHS[range], label: range}))
										},
										state.measure(
											system
												.Column<never>()
												.prop('modifiers', [
													{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000},
													{$type: 'onGeometryChange'}
												])
												.children(
													// A pull reads the sessions and requests again; the spinner holds until the read answers.
													refreshing<never, never>(
														h,
														pulling(options.screen.pull, options.screen.pulling).list,
														bind => {
															const scroll = system
																.Scroll<never>()
																.prop(
																	'modifiers',
																	Boolean.match(bind === undefined, {
																		onFalse: () => [{$type: 'refreshable'}],
																		onTrue: Array.empty
																	})
																)
															return (bind?.(scroll) ?? scroll).children(
																system
																	.Column<never>()
																	.prop('spacing', 14)
																	.prop('modifiers', [{$type: 'padding', horizontal: 16, top: 8}])
																	.children(
																		profile !== undefined &&
																			system
																				.Stack<never>()
																				.key('person')
																				.prop('spacing', 10)
																				.prop('modifiers', [{$type: 'frame', height: PERSON}])
																				.children(
																					Portrait(system, options.scheme, profile, AVATAR),
																					system
																						.Column<never>()
																						.prop('alignment', 'leading')
																						.prop('spacing', 1)
																						.children(
																							system
																								.Text<never>()
																								.prop('text', profile.name)
																								.prop('modifiers', [
																									{$type: 'font', size: 15, weight: 'bold'},
																									ONE_LINE
																								]),
																							system
																								.Text<never>()
																								.prop('text', profile.line)
																								.prop('modifiers', [{$type: 'font', size: 12}, SECONDARY, ONE_LINE])
																						)
																				),
																		requests,
																		!home.requested && system.Progress<never>().key('requests-loading'),
																		home.empty &&
																			system
																				.Text<never>()
																				.key('empty')
																				.prop('text', `No requests in the ${timeFrameLabel(home.range)}`)
																				.prop('modifiers', [{$type: 'font', size: 12}, SECONDARY]),
																		notices,
																		Array.isReadonlyArrayEmpty(board.rows) &&
																			system
																				.Text<never>()
																				.key('no-sessions')
																				.prop('text', 'No browser sessions')
																				.prop('modifiers', [{$type: 'font', size: 12}, SECONDARY]),
																		rows
																	)
															)
														}
													)
												)
										)
									),
									undefined,
									'bottomBar',
									undefined,
									undefined,
									account
								)
							)
						),
					updateBar(h, system)
				)
			)
		}
	})
}
