import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Number, Option, String, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {defaultSystem} from './expo-ui.ts'
import {BoardState, MirrorChart} from './mirror.ts'
import {NO_SEPARATOR} from './row-action.ts'
import {nativeColor} from './theme.ts'

import {SLOTS} from '#src/shared/board.ts'
import {PERCENT, historySlots, restartPositions, stackedSlots, traceSegments} from '#src/shared/chart.ts'
import type {SlotChart, StackedOptions} from '#src/shared/chart.ts'
import type {HistoryOptions, SparklineOptions} from '#src/shared/components.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

const POSITION = 'absolute'
const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const NUMERIC = {$type: 'contentTransition', transitionType: 'numericText'}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
// The legend's items to a line.
const LEGEND_ROW = 3

export function Sparkline<M>(h: Native.H<M>, options: SparklineOptions, scheme: Scheme) {
	const marks = options.marks
	const segments = traceSegments(options.readings, options.now, PERCENT, options.duration)
	if (Array.isArrayEmpty(segments) && marks === undefined) return h.view
	const color = Option.match(Option.fromUndefinedOr(options.hue), {
		onNone: () => palettes[scheme].secondary,
		onSome: name => palettes[scheme].accent[name]
	})
	const plot = h.view.style({
		flexShrink: 1000,
		height: 18,
		overflow: 'hidden',
		width: Boolean.match(marks === undefined, {onFalse: Function.constant(64), onTrue: Function.constant(36)})
	})
	return Boolean.match(marks === undefined, {
		onFalse: () =>
			plot.prop('accessible', true).prop('accessibilityLabel', marks?.label).prop('accessibilityRole', 'image'),
		onTrue: () => plot
	}).children(
		Array.map(segments, (point, i) => {
			const previous = segments[i - 1]
			const left = `${point.left}%` as const
			return h.view
				.key(String.String(i))
				.style({inset: 0, position: POSITION})
				.children(
					h.view.style({
						backgroundColor: color,
						height: 1,
						left,
						marginTop: -0.5,
						position: POSITION,
						top: `${point.y}%`,
						width: `${point.right - point.left}%`
					}),
					previous !== undefined &&
						previous.right === point.left &&
						h.view.style({
							backgroundColor: color,
							height: `${Number.max(previous.y, point.y) - Number.min(previous.y, point.y)}%`,
							left,
							marginLeft: -0.5,
							position: POSITION,
							top: `${Number.min(previous.y, point.y)}%`,
							width: 1
						})
				)
		}),
		marks !== undefined &&
			Array.map(restartPositions(marks.restarts, options.now, options.duration), (at, index) =>
				h.view
					.key(`restart-${index}`)
					.style({
						backgroundColor: palettes[scheme].error,
						bottom: 0,
						left: `${at}%`,
						position: POSITION,
						top: 0,
						width: 1
					})
			)
	)
}

export type TimelineOptions = {
	readonly accent?: string
	readonly caption?: string
	readonly empty?: string
	readonly key: string
	readonly legend?: readonly {readonly color: string; readonly label: string; readonly opacity?: number}[]
	readonly plot: SlotChart
	readonly title: string
}

// A flat chart under its title. The figure beside the title starts at the busiest moment, one tap on the chart moves it and a second returns; a finger dragging across moves only the chart's own rule and readout.
export function Timeline<M>(h: Native.H<M>, options: TimelineOptions) {
	const system = defaultSystem(expoUiPackage)
	// A folded Duo is the only screen under 600 wide. The plot is 200 tall, 150 on a narrower window and 110 on the folded screen, and in landscape never over 22% of the window's height.
	const window = Dimensions.get('window')
	const height = pipe(
		window.width > window.height,
		Boolean.match({onFalse: () => Infinity, onTrue: () => Math.floor(window.height * 0.22)}),
		Number.min(
			Boolean.match(Number.min(window.width, window.height) < 600, {
				onFalse: () =>
					Boolean.match(window.width < 400, {onFalse: Function.constant(200), onTrue: Function.constant(150)}),
				onTrue: Function.constant(110)
			})
		)
	)
	const empty = Array.isArrayEmpty(options.plot.bars) && Array.isArrayEmpty(options.plot.restarts)
	return BoardState(h, {
		key: options.key,
		props: {first: 0},
		view: state => {
			const slot = state.slot ?? options.plot.peak
			return system
				.Host<M>()
				.prop('matchContentsVertical', true)
				.prop('modifiers', [NO_SEPARATOR])
				.children(
					system
						.Column<M>()
						.prop('alignment', 'leading')
						.prop('spacing', 6)
						.children(
							system
								.Stack<M>()
								.prop('spacing', 8)
								.children(
									system
										.Text<M>()
										.prop('text', options.title)
										.prop('modifiers', [{$type: 'font', size: 15, weight: 'semibold'}, ONE_LINE]),
									system.Spacer<M>(),
									!empty &&
										system
											.Text<M>()
											.prop('text', options.plot.figures[slot] ?? '')
											.prop('modifiers', [{$type: 'monospacedDigit'}, ONE_LINE, SECONDARY, NUMERIC])
								),
							options.caption !== undefined &&
								system
									.Text<M>()
									.prop('text', options.caption)
									.prop('modifiers', [{$type: 'font', textStyle: 'caption'}, SECONDARY, ONE_LINE]),
							Boolean.match(empty, {
								onFalse: () =>
									system
										.Stack<M>()
										.prop('modifiers', [{$type: 'frame', height}])
										.children(
											MirrorChart<M>(
												{
													down: [],
													readouts: options.plot.readouts,
													restarts: options.plot.restarts,
													slots: SLOTS,
													ticks: options.plot.ticks,
													up: options.plot.bars,
													whole: true
												},
												state.pick
											)
										),
								onTrue: () =>
									system
										.Text<M>()
										.prop('text', options.empty ?? '')
										.prop('modifiers', [{$type: 'font', textStyle: 'subheadline'}, SECONDARY])
							}),
							pipe(
								options.legend ?? [],
								Array.chunksOf(LEGEND_ROW),
								Array.map(row =>
									system
										.Stack<M>()
										.key(
											pipe(
												row,
												Array.map(item => item.label),
												Array.join('|')
											)
										)
										.prop('spacing', 10)
										.children(
											Array.map(row, item =>
												system
													.Stack<M>()
													.key(item.label)
													.prop('spacing', 4)
													.children(
														system
															.Image<M>()
															.prop('systemName', 'circle.fill')
															.prop('modifiers', [
																{$type: 'font', size: 7},
																{$type: 'foregroundStyle', style: {color: item.color, type: 'color'}},
																{$type: 'opacity', opacity: item.opacity ?? 1}
															]),
														system
															.Text<M>()
															.prop('text', item.label)
															.prop('modifiers', [{$type: 'font', textStyle: 'caption'}, SECONDARY, ONE_LINE])
													)
											)
										)
								)
							)
						)
				)
		}
	})
}

export function History<M>(h: Native.H<M>, hue: string, options: HistoryOptions) {
	return Timeline(h, {
		caption: options.summary,
		empty: options.empty,
		key: options.pointKey,
		plot: historySlots(options, hue),
		title: options.title
	})
}

export function Stacked<M>(h: Native.H<M>, options: StackedOptions, scheme: Scheme) {
	if (options.window === undefined) return h.view
	return Timeline(h, {
		caption: options.summary,
		empty: options.window.empty,
		key: options.pointKey,
		legend: Array.map(options.series, series => ({
			color: nativeColor(scheme, series.color),
			label: series.label,
			...(series.opacity !== undefined && {opacity: series.opacity})
		})),
		plot: stackedSlots(options, options.window),
		title: options.title
	})
}
