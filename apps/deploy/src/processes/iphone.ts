import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Number, Option, String} from 'effect'

import {View} from 'effect/ui'

import {SLOTS} from '@deslop/components/board'
import {slotAt, slotPlot} from '@deslop/components/chart'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {bands, meterValues, processClock, processPlot, processReadout} from './screen.ts'
import type {ProcessHistoryOptions, ProcessMeter} from './screen.ts'

const LINE = {alignItems: 'center', flexDirection: 'row', gap: 5, justifyContent: 'space-between'} as const
const LEAD = {alignItems: 'center', flexDirection: 'row', gap: 4, minWidth: 0} as const

function historyMark<M>(system: ExpoUi, symbol: string, scheme: Scheme, mark?: ProcessMeter['mark']) {
	const backed = mark?.pale === true && scheme === 'light'
	const size = Boolean.match(backed, {onFalse: Function.constant(12), onTrue: Function.constant(10)})
	return system
		.Host<M>()
		.prop('accessibilityElementsHidden', true)
		.style({
			flexShrink: 0,
			height: 14,
			width: 24,
			...(backed && {backgroundColor: palettes.dark.surface, borderRadius: 2, padding: 1})
		})
		.children(
			Option.match(Option.fromUndefinedOr(mark?.artwork), {
				onNone: () =>
					system.Image<M>().prop('color', palettes[scheme].secondary).prop('size', 10).prop('systemName', symbol),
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
	const marks = processClock()
	const axes = [plot.start, (plot.start + plot.end) / 2, plot.end]
	const palette = palettes[scheme]
	const styles = nativeStyles(scheme)
	const charts = Array.map(plot.columns, (column, index) =>
		slotPlot(
			Array.map(column.spans, span => ({
				at: span.at,
				from: span.from,
				parts: Array.map(span.values, (value, layer) => ({color: nativeColor(scheme, bands(layer)), value})),
				text: processReadout(plot, (span.at - plot.start) / (plot.end - plot.start)).values[index] ?? '—'
			})),
			plot.start,
			plot.end,
			column.max
		)
	)
	const restarts = Array.flatMap(plot.restarts, at => {
		if (!Number.between(at, {maximum: plot.end, minimum: plot.start})) return []
		return [slotAt(at, plot.start, plot.end)]
	})
	// The busiest slot is where memory and CPU together were fullest, the latest of them.
	const loads = Array.makeBy(SLOTS, slot => (charts[0]?.loads[slot] ?? 0) + (charts[1]?.loads[slot] ?? 0))
	const busiest = Array.reduce(loads, SLOTS - 1, (best, load, slot) =>
		Boolean.match(load > 0 && load >= (loads[best] ?? 0), {
			onFalse: Function.constant(best),
			onTrue: Function.constant(slot)
		})
	)
	return BoardState(h, {
		key: `${options.app}:${options.range}`,
		props: {first: 0},
		view: state => {
			const read = processReadout(plot, ((state.slot ?? busiest) + 0.5) / SLOTS)
			const time = marks.cursor(read.at)
			const maximum = {cpu: plot.columns[1]?.max ?? 1, memory: plot.columns[0]?.max ?? 1}
			return h.view.style({gap: 7}).children(
				h.view
					.style(LINE)
					.children(
						h.text.style(styles.scale).children(`${plot.title} · last hour`),
						h.text.style(styles.scale).prop('accessibilityLabel', `Selected sample time: ${time}`).children(time)
					),
				h.view.style({flexDirection: 'row', gap: 7}).children(
					Array.map(plot.columns, (column, index) =>
						h.view
							.key(column.label)
							.style({flex: 1, gap: 3, minWidth: 0})
							.children(
								h.view
									.style(LEAD)
									.children(
										historyMark<M>(system, column.symbol, scheme),
										h.text.style(styles.scale).prop('numberOfLines', 1).children(column.label)
									),
								h.text
									.style({...styles.overline, fontVariant: ['tabular-nums']})
									.prop('numberOfLines', 1)
									.children(read.values[index] ?? '—'),
								system
									.Host<M>()
									.style({height: 78})
									.children(
										MirrorChart<M>(
											{
												down: [],
												readouts: charts[index]?.readouts ?? [],
												restarts: Boolean.match(index === 1, {onFalse: Array.empty<number>, onTrue: () => restarts}),
												slots: SLOTS,
												ticks: [],
												up: charts[index]?.bars ?? [],
												whole: true
											},
											state.pick
										)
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
					Array.map(plot.legend, (label, index) =>
						h.view
							.key(label)
							.style(LINE)
							.children(
								h.view.style({...styles.dot, backgroundColor: nativeColor(scheme, bands(index)), height: 5, width: 5}),
								h.text.style(styles.scale).children(label)
							)
					)
				),
				Array.isArrayEmpty(plot.frames) && h.text.style(styles.line).children('No process readings'),
				Array.map(options.rows, row => {
					const usage = meterValues(read, row.track, maximum)
					const picked = row.track === options.focus
					return options
						.select(
							h.view
								.key(row.track)
								.prop('accessibilityRole', 'button')
								.prop('accessibilityState', {selected: picked})
								.style({...LINE, minHeight: 28, paddingStart: Number.min(32, row.depth * 8)}),
							'press',
							row.track
						)
						.children(
							h.view.style({...LEAD, flex: 1}).children(
								row.mark !== undefined && historyMark<M>(system, 'terminal', scheme, row.mark),
								h.text
									.style({
										...styles.body,
										flex: 1,
										fontWeight: Boolean.match(picked, {
											onFalse: Function.constant('normal' as const),
											onTrue: Function.constant('600' as const)
										}),
										minWidth: 0
									})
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
													backgroundColor: nativeColor(scheme, bands(0)),
													height: 4,
													width: `${meter.amount}%`
												})
											),
										h.text
											.style(styles.scale)
											.prop('accessibilityLabel', `${plot.columns[index]?.label}: ${meter.text}`)
											.children(meter.text)
									)
							)
						)
				})
			)
		}
	})
}
