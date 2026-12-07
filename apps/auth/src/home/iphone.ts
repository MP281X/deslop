import type {Native} from '@effect/ui-native'

import {Array, Function, Number, Option, pipe} from 'effect'

import {gaugeStyle, navigationBarTitleDisplayMode, navigationTitle, tint} from '@expo/ui/swift-ui/modifiers'
import {Dimensions} from 'react-native'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {updateBar} from '@deslop/components/native'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import type {Modifier} from '@deslop/components/native/host'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {
	boardNavigation,
	placedToolbar,
	rangePicker,
	signOutOf,
	unavailable,
	withProfile
} from '@deslop/components/native/navigation'
import {Rail} from '@deslop/components/native/rail'
import {pulling, refreshing} from '@deslop/components/native/refresh'
import type {Scheme} from '@deslop/components/styles'
import {systemColor, systemTextColor} from '@deslop/components/system-colors'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DENIED_COLOR, barsOf, bucketOf, figureOf, indexOf, momentAt, shareLabel, shareOf, totalOf} from './screen.ts'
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

// What a read that failed says, each with its Retry.
function noticeViews(options: {screen: HomeScreen; system: ExpoUi}) {
	const system = options.system
	return Array.map(options.screen.home.notices, notice =>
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
				Option.match(notice.retry, {
					onNone: Function.constUndefined,
					onSome: target => options.screen.reload(system.Button<never>().prop('label', 'Retry'), 'buttonPress', target)
				})
			)
	)
}

// The board itself once a signed-in person's sessions are read.
function BoardScreen(h: Native.H<never>, options: {scheme: Scheme; screen: HomeScreen; system: ExpoUi}, board: Board) {
	const home = options.screen.home
	const system = options.system
	const notices = noticeViews(options)
	// A board's bars depend only on its readings and colours, so a tap redraws the figures and leaves the charts as they were.
	const saved = drawings.get(board)
	const chart =
		saved?.key === options.scheme
			? saved.value
			: barsOf(board, index => systemColor(options.scheme, index), systemColor(options.scheme, DENIED_COLOR))
	drawings.set(board, {key: options.scheme, value: chart})
	const ticks = ticksOf(board, home.range)
	const readouts = Array.makeBy(board.slots, index => momentLabel(board, home.range, index))
	const bucket = bucketOf(home.range)
	const person = pipe(
		home.profile,
		Option.map(profile =>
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
								.prop('modifiers', [{$type: 'font', size: 15, weight: 'bold'}, ONE_LINE]),
							system
								.Text<never>()
								.prop('text', profile.line)
								.prop('modifiers', [{$type: 'font', size: 12}, SECONDARY, ONE_LINE])
						)
				)
		),
		Option.getOrUndefined
	)
	// Figures not read yet are held as a dash, never a zero.
	function figure(text: string) {
		return home.requested ? text : '—'
	}
	return BoardState(h, {
		key: home.range,
		props: {first: board.first, span: Option.none()},
		view: state => {
			const index = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.flatMap(slot => indexOf(board, slot)),
				Option.getOrElse(() => board.peak)
			)
			const moment = momentAt(board, index)
			const pane = state.height > 0 ? state.height : Dimensions.get('window').height * 0.85
			const chartHeight = pane * CHART_SHARE
			const rowHeight = Number.clamp(
				(pane - chartHeight - PERSON - 22 - 14 * board.rows.length) / Number.max(board.rows.length, 1),
				{maximum: 120, minimum: 64}
			)
			// The share of the moment's requests refused, as a ring with an empty centre beside its number and what it counts, as Fitness draws its rings.
			const denied = system
				.Stack<never>()
				.key('denied')
				.prop('spacing', 16)
				.children(
					system
						.Gauge<never>()
						.prop('value', shareOf(moment))
						.prop('modifiers', [gaugeStyle('circularCapacity'), tint(systemColor(options.scheme, DENIED_COLOR))]),
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.children(
							system
								.Text<never>()
								.prop('text', `Denied ${figure(shareLabel(moment))}`)
								.prop('modifiers', [{$type: 'font', size: 15, weight: 'semibold'}, NUMERIC, ONE_LINE]),
							system
								.Text<never>()
								.prop('text', `${figure(figureOf(moment.denied))} of ${figure(figureOf(totalOf(moment)))} requests`)
								.prop('modifiers', [{$type: 'font', size: 12}, SECONDARY, NUMERIC, ONE_LINE])
						)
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
							scaleText(system, figure(compactCountFormat.format(chart.all.upScale)), TERTIARY),
							system.Spacer<never>(),
							scaleText(system, 'DENIED', SECONDARY),
							scaleText(system, `per ${bucket.short}`, TERTIARY),
							system.Spacer<never>(),
							scaleText(system, figure(compactCountFormat.format(chart.all.downScale)), TERTIARY)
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
												home.requested ? countFormat.format(totalOf(count ?? {allowed: 0, denied: 0})) : '—'
											)
											.prop('modifiers', [
												{$type: 'monospacedDigit'},
												{$type: 'foregroundStyle', style: {color: textColor, type: 'color'}},
												NUMERIC
											]),
										pipe(
											row.seen,
											Option.map(seen =>
												system
													.Text<never>()
													.prop('text', seen)
													.prop('modifiers', [{$type: 'font', size: 12}, SECONDARY])
											),
											Option.getOrUndefined
										)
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
			return withProfile<never>(h, system, signOutOf(Option.some(options.screen.toolbar)), account =>
				h.view.style({flex: 1}).children(
					system
						.Host<never>()
						.prop('colorScheme', options.scheme)
						.style({flex: 1})
						.children(
							boardNavigation<never>(system).children(
								placedToolbar<never>(
									system,
									Rail<never>(
										system,
										{
											choose: options.screen.toolbar.choose,
											icon: {id: 'list', label: 'People and sessions', source: marks.auth}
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
													refreshing(
														h,
														Option.some(pulling(options.screen.pull, {busy: options.screen.pulling}).list),
														bind => {
															const scroll = system
																.Scroll<never>()
																.prop('modifiers', [
																	navigationTitle('Auth'),
																	navigationBarTitleDisplayMode('large'),
																	...(Option.isNone(bind) ? Array.empty() : [{$type: 'refreshable'}])
																])
															return Option.match(bind, {onNone: () => scroll, onSome: part => part(scroll)}).children(
																system
																	.Column<never>()
																	.prop('spacing', 14)
																	.prop('modifiers', [{$type: 'padding', horizontal: 16, top: 8}])
																	.children(
																		rangePicker<never>(system, {
																			choose: options.screen.toolbar.choose,
																			ranges: TimeFrame.literals,
																			selected: home.range
																		}),
																		denied,
																		person,
																		requests,
																		!home.requested && system.Progress<never>().key('requests-loading'),
																		home.empty &&
																			system
																				.Text<never>()
																				.key('empty')
																				.prop('text', 'No requests')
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
									{profile: account, toolbar: Option.none()}
								)
							)
						),
					updateBar(h, system)
				)
			)
		}
	})
}

// Requests over time across the person's sessions, and one row per session under it, beside the Duo rail.
export function AuthBoard(h: Native.H<never>, options: {scheme: Scheme; screen: HomeScreen; system: ExpoUi}) {
	const home = options.screen.home
	const system = options.system
	const notices = noticeViews(options)
	return Option.match(home.board, {
		onNone: () =>
			h.view.style({flex: 1}).children(
				system
					.Host<never>()
					.prop('colorScheme', options.scheme)
					.style({flex: 1})
					.children(
						// A first read that failed is Apple's empty-state view with Retry.
						Option.match(Array.head(home.notices), {
							onNone: () => (home.loading ? system.Progress<never>() : system.Column<never>()),
							onSome: notice =>
								Option.match(notice.retry, {
									onNone: () => unavailable(system, notice.text, Option.none(), 'exclamationmark.triangle'),
									onSome: target =>
										unavailable(
											system,
											notice.text,
											Option.some({label: 'Retry', press: (el, event) => options.screen.reload(el, event, target)}),
											'exclamationmark.triangle'
										)
								})
						})
					)
			),
		onSome: board => BoardScreen(h, options, board)
	})
}
