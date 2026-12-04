import {Native} from '@effect/ui-native'
import type {NativeHost} from '@effect/ui-native'
import {Css, Pan} from '@effect/ui-native/kit'
import type {Gesture} from '@effect/ui-native/kit'

import {
	Array,
	Boolean,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {Component, Mount} from 'effect/ui'
import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {Measured} from './design.ts'
import {nativeColor, nativeStyle, nativeStyles} from './theme.ts'

import {
	PERCENT,
	PointMessage,
	gapSpans,
	historyChart,
	historyPoints,
	pointNear,
	pointReadout,
	restartPositions,
	stackedChart,
	stackedColumn,
	stackedStyles,
	traceSegments
} from '#src/shared/chart.ts'
import type {StackedOptions} from '#src/shared/chart.ts'
import type {HistoryOptions, SparklineOptions} from '#src/shared/components.ts'
import type {Absent} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

const POSITION = 'absolute'

const PlotNode = Mount.make(
	'KeepChartPlot',
	{
		args: {
			capture: Schema.declare((value): value is (node: NativeHost.NativeNode) => void => Predicate.isFunction(value))
		}
	},
	(node: NativeHost.NativeNode, _initial, changes) =>
		pipe(
			changes,
			Stream.runForEach(args => Effect.sync(() => args.capture(node))),
			Effect.as(Component.noop)
		)
)

export function plotPointer<M>(
	plot: Native.ViewElement<M, never, Native.ViewEvents, 'view'>,
	leftInset = 0,
	rightInset = 0
) {
	const node = MutableRef.make<NativeHost.NativeNode | Absent>(undefined)
	return {
		element: plot.onMount(
			PlotNode({
				capture: target => {
					MutableRef.set(node, target)
				}
			})
		),
		point(gesture: Gesture) {
			const target = MutableRef.get(node)
			if (gesture.numberActiveTouches !== 1 || target?.shadow === undefined) return undefined
			const rect = target.host.ui.getBoundingClientRect(target.shadow, true)
			if (Predicate.isNullish(rect)) return undefined
			const [x = 0, y = 0, width = 0, height = 0] = rect
			const length = width - leftInset - rightInset
			if (length <= 0) return undefined
			const left = x + leftInset
			const right = left + length
			function outsideX(position: number) {
				return position < left || position > right
			}
			return {
				fraction: (gesture.moveX - x - leftInset) / length,
				inside: !(outsideX(gesture.moveX) || gesture.moveY < y || gesture.moveY > y + height),
				startedInsideX: !outsideX(gesture.x0)
			}
		}
	}
}

const Scrub = Native.component({
	message: PointMessage,
	model: Schema.UndefinedOr(Schema.Finite),
	name: 'DesignChartScrub'
}).make({
	init: Function.constUndefined,
	parts: (p, at) => ({
		at,
		track: p.part('view', (plot, points: ReturnType<typeof historyPoints>) => {
			if (Array.isArrayEmpty(points)) return plot
			const pointer = plotPointer(plot)
			function picked(gesture: Gesture) {
				const position = pointer.point(gesture)
				if (position === undefined || !position.inside) return undefined
				return pipe(
					pointNear(points, position.fraction * PERCENT),
					Option.map(point => point.at),
					Option.getOrUndefined
				)
			}
			return Pan(
				{view: pointer.element},
				{
					element: pointer.element,
					onCancel: () => PointMessage.Point({}),
					onEnd: () => PointMessage.Point({}),
					onMove: gesture => {
						const next = picked(gesture)
						if (next === at) return undefined
						return PointMessage.Point({at: next})
					},
					onStart: gesture => {
						const next = picked(gesture)
						if (next === undefined) return undefined
						return PointMessage.Point({at: next})
					},
					props: {axis: 'x', threshold: 6}
				}
			)
		})
	}),
	update: {Point: ($, point) => $.set(point.at)}
})

function PointReadout<M>(h: Native.H<M>, point: ReturnType<typeof pointReadout>, hue: string, scheme: Scheme) {
	const palette = palettes[scheme]
	const label = {color: palette.surface, fontSize: 12, fontVariant: ['tabular-nums'] as const}
	return h.view
		.prop('pointerEvents', 'none')
		.style({inset: 0, position: POSITION})
		.children(
			h.view.style({
				backgroundColor: palette.secondary,
				bottom: 0,
				left: `${point.left}%`,
				position: POSITION,
				top: 0,
				width: 1
			}),
			Array.map(point.marks, mark =>
				h.view
					.key(mark.label)
					.style({
						backgroundColor: hue,
						borderColor: palette.surface,
						borderRadius: 5,
						borderWidth: 2,
						height: 10,
						left: `${point.left}%`,
						marginLeft: -5,
						marginTop: -5,
						position: POSITION,
						top: `${mark.top}%`,
						width: 10
					})
			),
			h.view
				.style({
					alignItems: Boolean.match(point.left < 25, {
						onFalse: () =>
							Boolean.match(point.left > 75, {
								onFalse: Function.constant('center' as const),
								onTrue: Function.constant('flex-end' as const)
							}),
						onTrue: Function.constant('flex-start' as const)
					}),
					left: 0,
					position: POSITION,
					right: 0,
					top: 4
				})
				.children(
					h.view
						.style({
							backgroundColor: palette.ink,
							borderRadius: 8,
							columnGap: 8,
							flexDirection: 'row',
							flexWrap: 'wrap',
							maxWidth: '100%',
							paddingHorizontal: 8,
							paddingVertical: 4,
							rowGap: 2
						})
						.children(
							h.text.style(label).children(point.time),
							Array.map(point.values, value => h.text.key(value).style(label).children(value))
						)
				)
		)
}

function Trace<M>(
	h: Native.H<M>,
	segments: readonly {left: number; right: number; y: number}[],
	color: string,
	thickness: number
) {
	return Array.map(segments, (point, i) => {
		const previous = segments[i - 1]
		const left = `${point.left}%` as const
		return h.view
			.key(String.String(i))
			.style({inset: 0, position: POSITION})
			.children(
				h.view.style({
					backgroundColor: color,
					height: thickness,
					left,
					marginTop: -thickness / 2,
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
						marginLeft: -thickness / 2,
						position: POSITION,
						top: `${Number.min(previous.y, point.y)}%`,
						width: thickness
					})
			)
	})
}

export function Sparkline<M>(h: Native.H<M>, options: SparklineOptions, scheme: Scheme) {
	const marks = options.marks
	const segments = traceSegments(options.readings, options.now, PERCENT, options.duration)
	if (Array.isArrayEmpty(segments) && marks === undefined) return h.view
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
		Trace(
			h,
			segments,
			Option.match(Option.fromUndefinedOr(options.hue), {
				onNone: () => palettes[scheme].secondary,
				onSome: name => palettes[scheme].accent[name]
			}),
			1
		),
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

export function History<M>(h: Native.H<M>, hue: string, options: HistoryOptions, scheme: Scheme) {
	const styles = nativeStyles(scheme)
	const palette = palettes[scheme]
	return Measured(h, {
		view: chart => {
			// A folded Duo is the only screen under 600 wide. The plot is 200 tall, 150 beside a list and 110 on the folded screen, and in landscape never over 22% of the window's height.
			const window = Dimensions.get('window')
			const plot = pipe(
				window.width > window.height,
				Boolean.match({onFalse: Function.constant(Infinity), onTrue: () => Math.floor(window.height * 0.22)}),
				Number.min(
					Boolean.match(Number.min(window.width, window.height) < 600, {
						onFalse: () =>
							Boolean.match(chart.width < 400, {onFalse: Function.constant(200), onTrue: Function.constant(150)}),
						onTrue: Function.constant(110)
					})
				)
			)
			const plotted = historyChart({
				duration: options.duration,
				max: options.max,
				now: options.now,
				plot,
				prefix: options.pointPrefix,
				readings: options.readings,
				restarts: options.restarts,
				unit: options.unit
			})
			const empty = plotted.end === undefined && Array.isArrayEmpty(plotted.restarts)
			return chart
				.measure(h.view, 'layout')
				.prop('accessible', empty)
				.prop(
					'accessibilityLabel',
					Boolean.match(empty, {onFalse: Function.constUndefined, onTrue: () => options.empty})
				)
				.style({
					backgroundColor: palette.surface,
					borderRadius: 24,
					marginVertical: 4,
					paddingBottom: 10,
					paddingHorizontal: 16,
					paddingTop: 14
				})
				.children(
					h.view
						.style({alignItems: 'baseline', flexDirection: 'row', gap: 12, justifyContent: 'space-between'})
						.children(
							h.text
								.style({...styles.title, flexShrink: 0, fontSize: 15})
								.prop('numberOfLines', 1)
								.children(options.title),
							h.text
								.style({...styles.line, flexShrink: 1})
								.prop('numberOfLines', 1)
								.children(options.summary)
						),
					Boolean.match(empty, {
						onFalse: () =>
							h.view.style({marginTop: 10, paddingRight: 52}).children(
								Scrub(h, {
									key: options.pointKey,
									view: cursor => {
										const points = historyPoints(options)
										const readout = Option.getOrUndefined(
											pipe(
												points,
												Array.findFirst(point => point.at === cursor.at),
												Option.map(point => pointReadout(point, plotted.max))
											)
										)
										return cursor.track(h.view.style({height: plot}), points).children(
											[
												h.view
													// The area under the trace: one gradient over the plot, with the card's colour laid over what lies above the line.
													.key('fill')
													.style({
														backgroundImage: Css.backgroundImage(`linear-gradient(${hue}52, ${hue}00)`),
														bottom: 0,
														left: 0,
														position: POSITION,
														right: 0,
														top: `${plotted.fillTop}%`
													}),
												...Array.map(plotted.segments, (point, index) =>
													h.view
														.key(`above-${index}`)
														.style({
															backgroundColor: palette.surface,
															height: `${point.y}%`,
															left: `${point.left}%`,
															position: POSITION,
															top: 0,
															width: `${point.right - point.left}%`
														})
												),
												...Array.map(gapSpans(plotted.segments), (span, index) =>
													h.view
														.key(`gap-${index}`)
														.style({
															backgroundColor: palette.surface,
															bottom: 0,
															left: `${span.left}%`,
															position: POSITION,
															top: 0,
															width: `${span.right - span.left}%`
														})
												)
											],
											Array.map(plotted.levels, level =>
												h.view
													.key(`line-${level.top}`)
													.style({
														backgroundColor: palette.rule,
														height: 1,
														left: 0,
														position: POSITION,
														right: 0,
														top: `${level.top}%`
													})
											),
											Trace(h, plotted.segments, hue, 2),
											Array.map(plotted.restarts, (at, index) =>
												h.view
													.key(`restart-${index}`)
													.style({
														backgroundColor: palette.error,
														bottom: 0,
														left: `${at}%`,
														position: POSITION,
														top: 0,
														width: 1
													})
											),
											plotted.peak !== undefined &&
												h.view.style({
													backgroundColor: palette.ink,
													borderRadius: 3.5,
													height: 7,
													left: `${plotted.peak.left}%`,
													marginLeft: -3.5,
													marginTop: -3.5,
													position: POSITION,
													top: `${plotted.peak.top}%`,
													width: 7
												}),
											plotted.end !== undefined &&
												h.view.style({
													backgroundColor: hue,
													borderColor: palette.surface,
													borderRadius: 5,
													borderWidth: 2,
													height: 10,
													left: `${plotted.end.left}%`,
													marginLeft: -5,
													marginTop: -5,
													position: POSITION,
													top: `${plotted.end.top}%`,
													width: 10
												}),
											plotted.end !== undefined &&
												h.text
													.style({
														color: hue,
														fontSize: 12,
														fontWeight: '600',
														left: `${plotted.end.left}%`,
														marginLeft: 10,
														marginTop: -8,
														position: POSITION,
														top: `${plotted.end.top}%`
													})
													.children(plotted.end.value),
											pipe(
												plotted.levels,
												Array.filter(level => !level.hidden),
												Array.map(level =>
													h.text
														.key(`level-${level.top}`)
														.style({
															...styles.scale,
															fontFamily: 'ui-monospace',
															left: '100%',
															marginLeft: 8,
															marginTop: -7,
															position: POSITION,
															top: `${level.top}%`
														})
														.children(level.label)
												)
											),
											readout !== undefined && PointReadout(h, readout, hue, scheme)
										)
									}
								}),
								h.view.style({flexDirection: 'row', justifyContent: 'space-between', marginTop: 8}).children(
									Array.map(options.ruler, label =>
										h.text
											.key(label)
											.style({...styles.scale, fontFamily: 'ui-monospace'})
											.children(label)
									)
								)
							),
						onTrue: () => h.text.style(styles.line).children(options.empty)
					})
				)
		}
	})
}

export function Stacked<M>(h: Native.H<M>, options: StackedOptions, scheme: Scheme) {
	const chart = stackedChart(options)
	const styles = nativeStyles(scheme)
	const timed = options.window !== undefined
	const bar = Boolean.match(timed, {onFalse: () => stackedStyles.bar, onTrue: () => stackedStyles.rangeBar})
	const ruler = Boolean.match(timed, {onFalse: () => stackedStyles.ruler, onTrue: () => stackedStyles.rangeRuler})
	const tick = Boolean.match(timed, {
		onFalse: () => nativeStyle(scheme, stackedStyles.axis),
		onTrue: () => styles.scale
	})
	const title = Boolean.match(timed, {onFalse: () => styles.tileValue, onTrue: () => styles.overline})
	const card = h.view.style(nativeStyle(scheme, stackedStyles.card))
	const heading = h.view
		.style(nativeStyle(scheme, stackedStyles.head))
		.children(
			h.text.style(title).prop('accessibilityRole', 'header').children(options.title),
			h.text.style(styles.scale).children(options.summary)
		)
	if (options.window !== undefined && Array.isArrayEmpty(chart.points)) {
		return card.children(heading, h.text.style(styles.scale).children(options.window.empty))
	}
	return card.children(
		heading,
		Scrub(h, {
			key: options.pointKey,
			view: cursor => {
				const selected = pipe(
					chart.points,
					Array.findFirst(point => point.at === cursor.at),
					Option.map(point => pointReadout(point, chart.max))
				)
				return cursor
					.track(
						h.view.style(nativeStyle(scheme, {...stackedStyles.plot, ...(timed && stackedStyles.rangePlot)})),
						chart.points
					)
					.children(
						Array.map(chart.columns, column => {
							const readout = pointReadout(column.point, chart.max)
							return h.view
								.key(String.String(column.point.at))
								.prop('accessible', true)
								.prop('accessibilityRole', 'image')
								.prop('accessibilityLabel', Array.join([readout.time, ...readout.values], ', '))
								.style(stackedColumn(column.point))
								.children(
									Array.map(column.stack, segment =>
										h.view
											.key(segment.key)
											.style({
												...bar,
												backgroundColor: nativeColor(scheme, segment.color),
												height: `${segment.height}%`,
												opacity: segment.opacity
											})
									)
								)
						}),
						Array.fromOption(Option.map(selected, point => PointReadout(h, point, palettes[scheme].ink, scheme)))
					)
			}
		}),
		h.view
			.style(ruler)
			.prop('accessibilityElementsHidden', true)
			.children(Array.map(chart.ruler, entry => h.text.key(entry.key).style(tick).children(entry.label))),
		h.view.style(stackedStyles.legend).children(
			Array.map(options.series, series =>
				h.view
					.key(series.id ?? series.label)
					.style(stackedStyles.item)
					.children(
						h.view.style({...styles.dot, backgroundColor: nativeColor(scheme, series.color), opacity: series.opacity}),
						h.text
							.style({
								...styles.scale,
								flexShrink: 1,
								...(series.focus === true && {color: palettes[scheme].ink, fontWeight: '600' as const})
							})
							.children(series.label)
					)
			)
		)
	)
}
