import {Component, UiSchema} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import {Css} from '@effect/ui-native/kit'

import {Array, Boolean, Function, Number, Predicate, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {status} from './design.ts'

import {PERCENT, gapSpans, historyChart, ruler, traceSegments} from '#src/shared/chart.ts'
import type {Reading} from '#src/shared/chart.ts'
import type {HistoryOptions} from '#src/shared/components.ts'
import {card, muted, styles} from '#src/shared/styles.ts'

const POSITION = 'absolute'

const ChartMessage = UiSchema.TaggedEnum({Measured: {width: Schema.Finite}})

// Knows the card's width, so the chart can fit the pane it sits in.
const ChartModel = Component.define({message: ChartMessage, model: Schema.Finite, name: 'DesignChart'}).make({
	init: Function.constant(0),
	parts: (p, width) => ({
		measure: p.part((el, event: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'layout') || !Predicate.hasProperty(value.layout, 'width')) return undefined
				if (!Predicate.isNumber(value.layout.width)) return undefined
				return ChartMessage.Measured({width: value.layout.width})
			})
		),
		width
	}),
	update: {Measured: ($, message) => $.set(message.width)}
})

// A folded Duo is the only screen under 600 wide. The card is 200 tall, 150 beside a list and 110 on the folded screen.
function cardHeight(width: number) {
	const window = Dimensions.get('window')
	if (Number.min(window.width, window.height) < 600) return 110
	if (width < 400) return 150
	return 200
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

export function Sparkline<M>(h: Native.H<M>, readings: readonly Reading[], now: DateTime.Utc) {
	return h.view
		.style({flexShrink: 1000, height: 18, overflow: 'hidden', width: 36})
		.children(Trace(h, traceSegments(readings, now, PERCENT), muted, 1))
}

// The area under the trace: one gradient over the plot, with the card's colour laid over what lies above the line.
function Fill<M>(h: Native.H<M>, hue: string, chart: ReturnType<typeof historyChart>) {
	return [
		h.view
			.key('fill')
			.style({
				backgroundImage: Css.backgroundImage(`linear-gradient(${hue}52, ${hue}00)`),
				bottom: 0,
				left: 0,
				position: POSITION,
				right: 0,
				top: `${chart.fillTop}%`
			}),
		...Array.map(chart.segments, (point, index) =>
			h.view
				.key(`above-${index}`)
				.style({
					backgroundColor: card,
					height: `${point.y}%`,
					left: `${point.left}%`,
					position: POSITION,
					top: 0,
					width: `${point.right - point.left}%`
				})
		),
		...Array.map(gapSpans(chart.segments), (span, index) =>
			h.view
				.key(`gap-${index}`)
				.style({
					backgroundColor: card,
					bottom: 0,
					left: `${span.left}%`,
					position: POSITION,
					top: 0,
					width: `${span.right - span.left}%`
				})
		)
	]
}

export function History<M>(h: Native.H<M>, hue: string, options: HistoryOptions) {
	return ChartModel(h, {
		view: chart => {
			// The card's title line, time ticks and padding take 64.
			const plot = cardHeight(chart.width) - 64
			const plotted = historyChart({
				now: options.now,
				plot,
				readings: options.readings,
				restarts: options.restarts,
				unit: options.unit
			})
			const empty = plotted.end === undefined && Array.isArrayEmpty(plotted.restarts)
			return chart
				.measure(h.view, 'layout')
				.style({
					backgroundColor: card,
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
								h.view.style({height: plot}).children(
									Fill(h, hue, plotted),
									Array.map(plotted.levels, level =>
										h.view
											.key(`line-${level.top}`)
											.style({
												backgroundColor: 'rgba(255,255,255,.07)',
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
												backgroundColor: status.error,
												bottom: 0,
												left: `${at}%`,
												position: POSITION,
												top: 0,
												width: 1
											})
									),
									plotted.peak !== undefined &&
										h.view.style({
											backgroundColor: '#fff',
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
											borderColor: card,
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
									)
								),
								h.view.style({flexDirection: 'row', justifyContent: 'space-between', marginTop: 8}).children(
									Array.map(ruler, label =>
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
