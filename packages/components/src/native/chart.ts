import type {Native} from '@effect/ui-native'

import {Array, Number, Option, String, pipe} from 'effect'

import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {BoardState, MirrorChart} from './mirror.ts'
import {Modifier} from './modifiers.ts'
import {NO_SEPARATOR, system} from './swift-ui.ts'
import {nativeColor} from './theme.ts'

import {SLOTS} from '#src/shared/board.ts'
import {PERCENT, restartPositions, traceSegments} from '#src/shared/chart.ts'
import type {StackedOptions} from '#src/shared/chart.ts'
import type {HistoryOptions, SparklineOptions} from '#src/shared/components.ts'
import {historySlots, stackedSlots} from '#src/shared/slots.ts'
import type {SlotChart} from '#src/shared/slots.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

const POSITION = 'absolute'
const SECONDARY = Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})
const NUMERIC = Modifier.cases.contentTransition.make({transitionType: 'numericText'})
const ONE_LINE = Modifier.cases.lineLimit.make({limit: 1})
// The legend's items to a line.
const LEGEND_ROW = 3

export function Sparkline<M>(h: Native.H<M>, options: SparklineOptions, scheme: Scheme) {
	const segments = traceSegments(options.readings, options.now, PERCENT, options.duration)
	if (Array.isArrayEmpty(segments) && options.marks === undefined) return h.view
	const color = Option.match(Option.fromUndefinedOr(options.hue), {
		onNone: () => palettes[scheme].secondary,
		onSome: name => palettes[scheme].accent[name]
	})
	const plot = h.view.style({
		flexShrink: 1000,
		height: 18,
		overflow: 'hidden',
		width: options.marks === undefined ? 36 : 64
	})
	return (
		options.marks === undefined
			? plot
			: plot.prop('accessible', true).prop('accessibilityLabel', options.marks.label).prop('accessibilityRole', 'image')
	).children(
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
		options.marks !== undefined &&
			Array.map(restartPositions(options.marks.restarts, options.now, options.duration), (at, index) =>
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

export type LegendItemOptions = {readonly color: string; readonly label: string; readonly opacity?: number}

export type TimelineOptions = {
	readonly accent?: string
	readonly caption?: string
	readonly empty?: string
	readonly key: string
	readonly legend?: readonly LegendItemOptions[]
	readonly plot: SlotChart
	readonly title: string
}

// A flat chart under its title. The figure beside the title starts at the busiest moment, one tap on the chart moves it and a second returns; a finger dragging across moves only the chart's own rule and readout.
function Timeline<M>(h: Native.H<M>, options: TimelineOptions) {
	// A folded Duo is the only screen under 600 wide. The plot is 200 tall, 150 on a narrower window and 110 on the folded screen, and in landscape never over 22% of the window's height.
	const window = Dimensions.get('window')
	const unfolded = window.width < 400 ? 150 : 200
	const height = Number.min(
		window.width > window.height ? Math.floor(window.height * 0.22) : Infinity,
		Number.min(window.width, window.height) < 600 ? 110 : unfolded
	)
	const empty = Array.isArrayEmpty(options.plot.bars) && Array.isArrayEmpty(options.plot.restarts)
	return BoardState(h, {
		key: options.key,
		props: {first: 0, span: Option.none()},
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
										.prop('modifiers', [
											Modifier.cases.font.make({size: Option.some(15), weight: Option.some('semibold')}),
											ONE_LINE
										]),
									system.Spacer<M>(),
									!empty &&
										system
											.Text<M>()
											.prop('text', options.plot.figures[slot] ?? '')
											.prop('modifiers', [Modifier.cases.monospacedDigit.make({}), ONE_LINE, SECONDARY, NUMERIC])
								),
							options.caption !== undefined &&
								system
									.Text<M>()
									.prop('text', options.caption)
									.prop('modifiers', [
										Modifier.cases.font.make({textStyle: Option.some('caption')}),
										SECONDARY,
										ONE_LINE
									]),
							empty
								? system
										.Text<M>()
										.prop('text', options.empty ?? '')
										.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY])
								: system
										.Stack<M>()
										.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(height)})])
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
																Modifier.cases.font.make({size: Option.some(7)}),
																Modifier.cases.foregroundStyle.make({style: item.color}),
																Modifier.cases.opacity.make({value: item.opacity ?? 1})
															]),
														system
															.Text<M>()
															.prop('text', item.label)
															.prop('modifiers', [
																Modifier.cases.font.make({textStyle: Option.some('caption')}),
																SECONDARY,
																ONE_LINE
															])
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
