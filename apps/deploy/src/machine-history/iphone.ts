import {Native} from '@effect/ui-native'
import {Pan} from '@effect/ui-native/kit'
import type {Gesture} from '@effect/ui-native/kit'

import {Array, Boolean, Function, Number, Option, Schema, String, pipe} from 'effect'

import {UiSchema} from 'effect/ui'

import {plotPointer} from '@deslop/components/native/chart'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {nativeStyles} from '@deslop/components/native/theme'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {load} from '#machine/screen.ts'
import type {MachineHistoryOptions} from '#machine/screen.ts'
import {machineHistory, scrubTime} from '#machine/shared.ts'
import {historyChart, historyNotices, phoneSection, workloadCharts} from '#metrics/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#metrics/iphone.ts'
import {cpuPercentOf} from '#metrics/screen.ts'

const HEIGHT = 56
const EDGE = 4
const SCALE = 44
const ABSOLUTE = 'absolute'
const HEAD = {alignItems: 'center', flexDirection: 'row', gap: 6, justifyContent: 'space-between'} as const

const CursorMessage = UiSchema.TaggedEnum({Layout: {width: Schema.Finite}, Point: {at: Schema.Finite}})
type PlotLayout = typeof PlotLayout.Type
const PlotLayout = Schema.Struct({layout: Schema.Struct({width: Schema.Finite})})

export const TimelineCursor = Native.component({
	message: CursorMessage,
	model: Schema.Struct({at: Schema.optionalKey(Schema.Finite), width: Schema.Finite}),
	name: 'DeployTimelineCursor',
	restore: false
}).make({
	init: () => ({width: 0}),
	parts: (p, state) => ({
		...state,
		drag: p.part('view', (plot, pick: (fraction: number) => number, leftInset: number, rightInset: number) => {
			const pointer = plotPointer(plot, leftInset, rightInset)
			function move(gesture: Gesture) {
				const position = pointer.point(gesture)
				if (position === undefined || !position.startedInsideX) return undefined
				const next = pick(position.fraction)
				if (next === state.at) return undefined
				return CursorMessage.Point({at: next})
			}
			return Pan(
				{view: pointer.element},
				{element: pointer.element, onMove: move, onStart: move, props: {axis: 'x', threshold: 6}}
			)
		}),
		measure: p.part('view', el =>
			el.on('layout', event => {
				if (!Schema.is(PlotLayout)(event) || event.layout.width === state.width) return undefined
				return CursorMessage.Layout({width: event.layout.width})
			})
		)
	}),
	update: {Layout: ($, message) => $.evolve({width: message.width}), Point: ($, point) => $.evolve({at: point.at})}
})

export function MachineChart<M>(h: Native.H<M>, options: MachineHistoryOptions, scheme: Scheme, system: ExpoUi) {
	const plot = machineHistory(options.history, options.range)
	const palette = palettes[scheme]
	const styles = nativeStyles(scheme)
	const long = options.range === '7d' || options.range === '30d'
	const clock = new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit'})
	const date = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short'})
	const tick = Boolean.match(long, {onFalse: () => clock, onTrue: () => date})
	return TimelineCursor(h, {
		key: options.range,
		view: cursor => {
			const at = pipe(
				cursor.at,
				Option.fromUndefinedOr,
				Option.filter(time => time >= plot.start && time <= plot.end),
				Option.map(time => scrubTime(plot, time)),
				Option.getOrElse(() => plot.latest)
			)
			const width = Number.max(0, cursor.width - SCALE - 2 * EDGE)
			function x(time: number) {
				return ((time - plot.start) / (plot.end - plot.start)) * width
			}
			const head = h.view.style(HEAD).children(
				h.text
					.style({...styles.heading, flexShrink: 1})
					.prop('numberOfLines', 1)
					.children(options.name),
				at !== undefined &&
					h.text
						.style({...styles.scale, flexShrink: 0})
						.children(
							Boolean.match(long, {
								onFalse: () => clock.format(at),
								onTrue: () => `${date.format(at)} · ${clock.format(at)}`
							})
						)
			)
			if (plot.latest === undefined) {
				return h.view.style({gap: 10}).children(head, h.text.style(styles.line).children('No readings in this range'))
			}
			return cursor.measure(h.view.style({gap: 10})).children(
				head,
				cursor
					.drag(
						h.view.style({gap: 16}),
						fraction => scrubTime(plot, plot.start + fraction * (plot.end - plot.start)),
						EDGE,
						SCALE + EDGE
					)
					.children(
						Array.map(plot.series, track => {
							const point = Option.getOrUndefined(Array.findFirst(track.points, reading => reading.at === at))
							function y(value: number) {
								return HEIGHT * (1 - (value - track.low) / (track.high - track.low))
							}
							const axis = {...styles.scale, fontVariant: ['tabular-nums'], textAlign: 'right'} as const
							const value = Option.match(Option.fromUndefinedOr(point), {
								onNone: Function.constant('—'),
								onSome: reading => cpuPercentOf(reading.value)
							})
							return h.view
								.key(track.label)
								.style({gap: 5})
								.children(
									h.view
										.style(HEAD)
										.children(
											h.view
												.style(styles.titleLine)
												.children(
													system
														.Host<M>()
														.style({height: 16, width: 16})
														.children(
															system
																.Image<M>()
																.prop('color', palette.secondary)
																.prop('size', 13)
																.prop('systemName', track.symbol)
														),
													h.text.style(styles.overline).children(track.label)
												),
											h.text.style({...styles.overline, fontVariant: ['tabular-nums']}).children(value)
										),
									h.view.style({flexDirection: 'row'}).children(
										h.view
											.style({
												borderBottomColor: palette.rule,
												borderBottomWidth: 1,
												borderTopColor: palette.rule,
												borderTopWidth: 1,
												flex: 1,
												height: HEIGHT,
												marginHorizontal: EDGE
											})
											.children(
												Array.map(track.points, (reading, index) => {
													const previous = track.points[index - 1]
													const left = x(reading.from)
													const end = x(reading.at)
													const top = y(reading.value)
													const from = Boolean.match(previous?.at === reading.from, {
														onFalse: () => top,
														onTrue: () => y(previous?.value ?? reading.value)
													})
													const length = Math.hypot(end - left, top - from)
													return h.view
														.key(String.String(reading.at))
														.style({
															backgroundColor: palette.accent.deploy,
															borderRadius: 1,
															height: 1.5,
															left: (left + end - length) / 2,
															position: ABSOLUTE,
															top: (top + from) / 2 - 0.75,
															transform: [{rotate: `${Math.atan2(top - from, end - left)}rad`}],
															width: Number.max(1, length)
														})
												}),
												at !== undefined &&
													h.view.style({
														borderColor: palette.secondary,
														borderLeftWidth: 1,
														borderStyle: 'dotted',
														height: HEIGHT,
														left: x(at),
														position: ABSOLUTE,
														top: 0
													}),
												point !== undefined &&
													h.view.style({
														backgroundColor: palette.accent.deploy,
														borderColor: palette.ink,
														borderRadius: 4,
														borderWidth: 1,
														height: 8,
														left: x(point.at) - 4,
														position: ABSOLUTE,
														top: y(point.value) - 4,
														width: 8
													})
											),
										h.view
											.style({justifyContent: 'space-between', marginVertical: -7, width: SCALE})
											.children(
												h.text.style(axis).children(`${track.high}%`),
												h.text.style(axis).children(`${track.low}%`)
											)
									)
								)
						})
					),
				h.view
					.style({...HEAD, paddingLeft: EDGE, paddingRight: SCALE + EDGE})
					.children(
						Array.map([plot.start, (plot.start + plot.end) / 2, plot.end], time =>
							h.text.key(String.String(time)).style(styles.scale).children(tick.format(time))
						)
					)
			)
		}
	})
}

// The worker's tiles: its CPU and memory over the range's trend, where the machine has no chart of its own.
export function workerTiles(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
	if (screen.machine === undefined) return undefined
	return ui.view(host, {style: {display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 12}}, [
		ui.numberTile(host, {
			label: 'CPU',
			trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: screen.machine.readings},
			unit: '%',
			value: Option.getOrUndefined(
				pipe(
					screen.machine.cpu,
					Option.liftPredicate(value => value !== '—'),
					Option.map(String.slice(0, -1))
				)
			)
		}),
		ui.numberTile(host, {
			label: 'Memory',
			line: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(screen.workerMemory), memory => `of ${memory.total} GiB`)
			),
			progress: screen.workerMemory?.progress,
			unit: 'GiB',
			value: screen.workerMemory?.used
		})
	])
}

// The machine's page: its history, the problems the sources report and its details.
export function overview(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
	const machine = screen.machine
	if (machine === undefined) return undefined
	const diskReadings = machine.diskReadings
	const disk = ui.row(host, {
		active: false,
		item: {id: 'Disk', line: machine.disk, title: 'Disk used'},
		trailing: ui.metric(host, {
			trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: diskReadings},
			value: pipe(
				diskReadings,
				Array.last,
				Option.flatMap(reading => reading.value),
				Option.match({onNone: Function.constant('—'), onSome: cpuPercentOf})
			),
			wide: true
		})
	})
	return [
		...Boolean.match(screen.machineSelected, {
			onFalse: () => [
				...Option.toArray(Option.fromUndefinedOr(workerTiles(host, screen, ui))),
				...Array.flatMap(workloadCharts(host, screen, ui), (chart, index) => {
					if (index !== 0) return [chart]
					return [chart, ui.rangeControl(host)]
				}),
				...Boolean.match(screen.historyLoading || machine.usage === undefined, {
					onFalse: () => [historyChart(host, screen, ui, diskReadings, [], 'Disk')],
					onTrue: Array.empty<PhoneLeaf>
				})
			],
			onTrue: () => {
				if (screen.historyLoading) return [ui.skeleton(host)]
				if (machine.history === undefined) return []
				return [ui.machineHistory(host, {history: machine.history, name: machine.name, range: screen.range})]
			}
		}),
		...historyNotices(host, screen, ui),
		...phoneSection(host, ui, 'details', 'Details', [
			disk,
			...Array.map(load('Load', screen.load), entry =>
				ui.row(host, {
					active: false,
					item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
				})
			)
		])
	]
}
