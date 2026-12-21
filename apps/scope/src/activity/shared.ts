import {Array, Duration, Function, Number, Option, Record, Schema, String, Struct, Tuple, pipe} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {HEADROOM, bars} from '@deslop/components/board'
import {countFormat, durationOf, noneOf, windowOf} from '@deslop/components/format'
import {appMarks} from '@deslop/components/marks'
import type {SymbolName} from '@deslop/components/model'
import {sections, STATE_SYMBOLS} from '@deslop/components/sections'
import type {Section as SectionOptions} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'

import {SLOTS} from './contract.ts'
import type {History} from './contract.ts'

import type {AppName, AppState} from '#telemetry/contract.ts'
import {excessOverUsual} from '#telemetry/shared.ts'

// Accessible labels, icons and tones for every health state across web and iPhone.
export const STATE_INFO = {
	failing: {label: 'Failing', symbol: 'xmark.octagon', tone: 'error'},
	healthy: {label: 'Healthy', symbol: STATE_SYMBOLS.ok, tone: 'healthy'},
	partial: {label: 'Partial failure', symbol: 'exclamationmark.circle', tone: 'warning'},
	quiet: {label: 'Quiet', symbol: 'stop', tone: 'inactive'},
	recovered: {label: 'Recovered', symbol: 'arrow.clockwise', tone: 'warning'},
	slow: {label: 'Slower than usual', symbol: 'clock', tone: 'warning'}
} as const satisfies Record<AppState, {readonly label: string; readonly symbol: SymbolName; readonly tone: Tone}>

export function sourceMark(app: string) {
	return Option.getOrUndefined(
		Record.get<string, string>(appMarks, String.replace(app, /-(?:server|web|iphone)$/u, ''))
	)
}

// An app's name as its own title writes it, such as OPM.
export function appTitle(app: string) {
	return Option.getOrUndefined(Record.get<string, string>(APP_TITLES, app)) ?? String.capitalize(app)
}

// A slot's height is its slowest route p95. Any failure in the slot colours the whole bar,
// including a fast failure while another route was slow.
export function heatOf(history: History, app: Option.Option<AppName> = Option.none()) {
	const measured = pipe(
		history.apps,
		Array.filter(item => Option.isNone(app) || Option.contains(app, item.name)),
		Array.flatMap(Struct.get('operations')),
		Array.flatMap(operation =>
			Array.map(operation.slots, slot => ({
				at: slot.at,
				durationMs: slot.durationMs,
				failures: slot.failures,
				runs: slot.runs,
				slow: excessOverUsual(Duration.toMillis(slot.durationMs), Option.map(operation.usualMs, Duration.toMillis)) > 0
			}))
		),
		Array.filter(slot => slot.runs > 0 && slot.at >= history.first && slot.at < history.first + SLOTS)
	)
	const slots = Array.groupBy(measured, slot => String.String(slot.at))
	const failed = Number.sumAll(Array.map(measured, Struct.get('failures')))
	const runs = Number.sumAll(Array.map(measured, Struct.get('runs')))
	const samples = Array.makeBy(SLOTS, at => {
		const rows = slots[String.String(history.first + at)] ?? []
		return {
			at,
			failed: Array.some(rows, row => row.failures > 0),
			ms: Array.reduce(rows, 0, (high, row) => Number.max(high, Duration.toMillis(row.durationMs))),
			read: Array.isReadonlyArrayNonEmpty(rows),
			slow: Array.some(rows, Struct.get('slow'))
		}
	})
	const peak = Array.reduce(samples, 0, (high, sample) => Number.max(high, sample.ms))
	return {
		bars: pipe(
			samples,
			Array.filter(Struct.get('read')),
			Array.map(sample => {
				const normal = sample.slow ? ('warning' as const) : ('muted' as const)
				const height = Number.max(0.1, sample.ms / Number.max(1, peak))
				return {at: sample.at, height, ms: sample.ms, tone: sample.failed ? ('error' as const) : normal}
			})
		),
		label:
			runs === 0
				? noneOf('runs')
				: `Peak ${durationOf(Duration.millis(peak))} · ${countFormat.format(failed)}/${countFormat.format(runs)} failed`
	}
}

export function heatPoints(
	heat: ReturnType<typeof heatOf>,
	palette: {readonly error: string; readonly muted: string; readonly warning: string}
) {
	return Array.map(heat.bars, bar => ({color: palette[bar.tone], value: bar.ms, x: bar.at, y: bar.height}))
}

export type Section = typeof Section.Type
export const Section = Schema.Literal('overview')
export const SECTIONS = sections([
	{id: 'overview', key: 'o', label: 'Scope', symbol: 'waveform.path.ecg'}
] as const satisfies readonly SectionOptions<Section>[])

// A route's p95 in each slot of the range against its usual, every bar against the slowest or the usual, whichever is higher: the part up to its usual in the progress ink, the part over it in the warning ink. None while the history holds no run of it.
export function routeChart(
	history: Option.Option<History>,
	route: {readonly app: AppName; readonly name: string; readonly runtime: string},
	palette: {readonly error: string; readonly progress: string; readonly warning: string}
) {
	return Option.flatMap(history, found =>
		pipe(
			Array.findFirst(found.apps, app => app.name === route.app),
			Option.flatMap(app =>
				Array.findFirst(
					app.operations,
					operation => operation.name === route.name && operation.runtime === route.runtime
				)
			),
			Option.map(operation => ({
				byAt: pipe(
					operation.slots,
					Array.filter(slot => slot.runs > 0),
					Record.fromIterableWith(slot => Tuple.make(String.String(slot.at), Duration.toMillis(slot.durationMs)))
				),
				operation
			})),
			Option.filter(ran => !Record.isEmptyRecord(ran.byAt)),
			Option.map(ran => {
				const failed = pipe(
					ran.operation.slots,
					Array.filter(slot => slot.failures > 0),
					Array.map(Struct.get('at'))
				)
				const usual = Option.map(ran.operation.usualMs, Duration.toMillis)
				const points = Array.makeBy(SLOTS, index => Record.get(ran.byAt, String.String(found.first + index)))
				const scale =
					Array.reduce(
						Array.getSomes(points),
						Number.max(1, Option.getOrElse(usual, Function.constant(0))),
						Number.max
					) * HEADROOM
				return {
					axis: {first: found.first, moments: points, slot: found.slot},
					bars: Array.flatMap(points, (point, index) =>
						Option.match(point, {
							onNone: Array.empty,
							onSome: ms => {
								if (Array.contains(failed, found.first + index)) {
									return bars(index, [{color: palette.error, value: ms}], scale)
								}
								const within = Option.match(usual, {onNone: () => ms, onSome: high => Number.min(ms, high)})
								return bars(
									index,
									[
										{color: palette.progress, value: within},
										{color: palette.warning, value: ms - within}
									],
									scale
								)
							}
						})
					),
					caption: Array.join(
						[
							`p95 per ${windowOf(Duration.millis(found.slot))}`,
							...Option.toArray(Option.map(ran.operation.usualMs, ms => `usually ${durationOf(ms)}`))
						],
						' · '
					)
				}
			})
		)
	)
}
