import type {Native} from '@effect/ui-native'
import {Css} from '@effect/ui-native/kit'

import {Array, Boolean, Function, Number, Option, String, pipe} from 'effect'

import {View} from 'effect/ui'

import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {bands, meterValues, processClock, processPlot, processReadout, stackGeometry} from './screen.ts'
import type {ProcessHistoryOptions, ProcessMeter} from './screen.ts'

import {TimelineCursor} from '#machine-history/view.ts'

const LINE = {alignItems: 'center', flexDirection: 'row', gap: 5, justifyContent: 'space-between'} as const
const LEAD = {alignItems: 'center', flexDirection: 'row', gap: 4, minWidth: 0} as const
const POSITION = 'absolute'
const clamp = Number.clamp({maximum: 1, minimum: 0})

function historyMark<M>(system: ExpoUi, symbol: string, scheme: Scheme, mark?: ProcessMeter['mark']) {
	const backed = mark?.pale === true && scheme === 'light'
	const size = Boolean.match(backed, {onFalse: Function.constant(12), onTrue: Function.constant(10)})
	return system
		.Host<M>()
		.prop('accessibilityElementsHidden', true)
		.style({
			flexShrink: 0,
			height: 12,
			width: 12,
			...(backed && {backgroundColor: palettes.dark.surface, borderRadius: 2, padding: 1})
		})
		.children(
			Option.match(Option.fromUndefinedOr(mark?.artwork), {
				onNone: () =>
					system.Image<M>().prop('color', palettes[scheme].secondary).prop('size', 11).prop('systemName', symbol),
				onSome: art =>
					system.sourceImage<M>(art, [
						{$type: 'aspectRatio', contentMode: 'fit'},
						{$type: 'frame', height: size, width: size}
					])
			})
		)
}

export function ProcessDuo<M>(h: Native.H<M>, system: ExpoUi, draw: (open: boolean) => View.Content<M>) {
	return DuoDisplay(h, {
		key: 'deploy-history-display',
		view: pose =>
			View.build(h.view.style({flex: 1}), [Hinge<M>(system, pose), draw(pose.display === 'inner' && !pose.halfOpen)])
	})
}

export function NativeProcessHistory<M>(
	h: Native.H<M>,
	options: ProcessHistoryOptions,
	scheme: Scheme,
	system: ExpoUi
) {
	const plot = processPlot(options)
	const marks = processClock(options.range)
	const axes = [plot.start, (plot.start + plot.end) / 2, plot.end]
	const palette = palettes[scheme]
	const styles = nativeStyles(scheme)
	const columns = Array.map(plot.columns, (column, index) => ({
		...column,
		spans: Array.map(stackGeometry(column, plot), span => ({
			gradient: Css.backgroundImage(
				`linear-gradient(to top, ${pipe(
					span.values,
					Array.map((value, layer) => {
						const top = pipe(span.values, Array.take(layer + 1), Number.sumAll)
						const color = nativeColor(scheme, bands(index, layer))
						return `${color} ${top - value}%, ${color} ${top}%`
					}),
					Array.join(', ')
				)}, transparent ${Number.sumAll(span.values)}%)`
			),
			left: span.left,
			right: span.right
		}))
	}))
	return TimelineCursor(h, {
		key: `${options.app}:${options.range}`,
		view: cursor => {
			const read = processReadout(plot, cursor.at)
			const time = marks.cursor(read.at)
			const maximum = {cpu: columns[1]?.max ?? 1, memory: columns[0]?.max ?? 1}
			return h.view.style({gap: 7}).children(
				h.view
					.style(LINE)
					.children(
						h.text.style(styles.scale).children('Process readings · last hour'),
						h.text.style(styles.scale).prop('accessibilityLabel', `Selected sample time: ${time}`).children(time)
					),
				h.view.style({flexDirection: 'row', gap: 7}).children(
					Array.map(columns, (column, index) =>
						h.view
							.key(column.label)
							.style({flex: 1, gap: 3, minWidth: 0})
							.children(
								h.view.style(LINE).children(
									h.view
										.style(LEAD)
										.children(
											historyMark<M>(system, column.symbol, scheme),
											h.text.style(styles.scale).prop('numberOfLines', 1).children(column.label)
										),
									h.text
										.style({...styles.overline, flexShrink: 0, fontVariant: ['tabular-nums'], textAlign: 'right'})
										.prop('numberOfLines', 1)
										.children(read.values[index] ?? '—')
								),
								cursor
									.drag(h.view.style({borderBottomColor: palette.rule, borderBottomWidth: 1, height: 62}), clamp, 0, 0)
									.children(
										Array.map(column.spans, span =>
											h.view
												.key(String.String(span.left))
												.style({
													backgroundImage: span.gradient,
													height: '100%',
													left: `${span.left}%`,
													position: POSITION,
													width: `${span.right - span.left}%`
												})
										),
										h.view.style({
											backgroundColor: palette.secondary,
											bottom: 0,
											left: `${read.fraction * 100}%`,
											position: POSITION,
											top: 0,
											width: 1
										}),
										index === 1 &&
											Array.flatMap(plot.restarts, at => {
												if (at < plot.start || at > plot.end) return []
												return [
													h.view
														.key(String.String(at))
														.prop('accessible', true)
														.prop('accessibilityLabel', `Service started · ${marks.cursor(at)}`)
														.style({
															backgroundColor: palette.error,
															bottom: 0,
															left: `${((at - plot.start) * 100) / (plot.end - plot.start)}%`,
															position: POSITION,
															top: 0,
															width: 1
														})
												]
											})
									),
								h.view.style(LINE).children(
									Array.map(axes, at =>
										h.text
											.key(String.String(at))
											.style({...styles.scale, fontSize: 9})
											.children(marks.axis(at))
									)
								)
							)
					)
				),
				h.view.style({...LINE, flexWrap: 'wrap'}).children(
					h.view.style({...LINE, flexWrap: 'wrap'}).children(
						Array.map(plot.legend, (label, index) =>
							h.view
								.key(label)
								.style(LINE)
								.children(
									h.view.style({
										...styles.dot,
										backgroundColor: nativeColor(scheme, bands(0, index)),
										height: 5,
										width: 5
									}),
									h.text.style(styles.scale).children(label)
								)
						)
					),
					h.text.style(styles.scale).children(`Disk · ${options.name} (machine-wide)`)
				),
				options.history !== undefined &&
					Array.isArrayEmpty(plot.frames) &&
					h.text.style(styles.line).children('No process readings in this range'),
				Array.map(options.rows, row => {
					const usage = meterValues(read, row.track, maximum)
					return h.view
						.key(row.track)
						.style({
							...LINE,
							borderBottomColor: palette.rule,
							borderBottomWidth: 1,
							minHeight: 28,
							paddingStart: Number.min(32, row.depth * 8)
						})
						.children(
							h.view.style({...LEAD, flex: 1}).children(
								row.mark !== undefined && historyMark<M>(system, 'terminal', scheme, row.mark),
								h.text
									.style({...styles.body, flex: 1, minWidth: 0})
									.prop('numberOfLines', 1)
									.children(row.label)
							),
							Array.map([usage.memory, usage.cpu], (meter, index) =>
								h.view
									.key(String.String(index))
									.style({...LINE, width: 72})
									.children(
										h.view
											.style({backgroundColor: palette.rule, flex: 1, height: 4})
											.children(
												h.view.style({
													backgroundColor: nativeColor(scheme, bands(index, 0)),
													height: 4,
													width: `${meter.amount}%`
												})
											),
										h.text
											.style(styles.scale)
											.prop('accessibilityLabel', `${columns[index]?.label}: ${meter.text}`)
											.children(meter.text)
									)
							)
						)
				})
			)
		}
	})
}
