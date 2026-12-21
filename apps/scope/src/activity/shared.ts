import {Array, Duration, Function, Number, Option, Order, Record, Schema, String, Struct, Tuple, pipe} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {HEADROOM, bars} from '@deslop/components/board'
import {countFormat, durationOf, noneOf, windowOf} from '@deslop/components/format'
import {appMarks} from '@deslop/components/marks'
import type {SymbolName} from '@deslop/components/model'
import {sections, STATE_SYMBOLS} from '@deslop/components/sections'
import type {Section as SectionOptions} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'

import {MINUTE, SLOTS} from './contract.ts'
import type {History, HistoryOperation} from './contract.ts'

import type {AppName, AppState} from '#telemetry/contract.ts'
import {APP_STATE_RANK, excessOverUsual} from '#telemetry/shared.ts'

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

export type HistoryBar = {readonly at: number; readonly base: number; readonly excess: number}

function samplesOf(first: number, operation: HistoryOperation) {
	const usual = Option.map(operation.usualMs, Duration.toMillis)
	return pipe(
		operation.slots,
		Array.filter(slot => slot.runs > 0 && slot.at >= first && slot.at < first + SLOTS),
		Array.map(slot => {
			const duration = Duration.toMillis(slot.durationMs)
			return {at: slot.at - first, duration, excess: excessOverUsual(duration, usual)}
		})
	)
}

// The ceiling every row shares: twice the midpoint, rounded up in the unit shown.
function topOf(rows: readonly {readonly samples: ReturnType<typeof samplesOf>}[]) {
	const half = Number.max(
		1,
		Array.reduce(rows, 0, (maximum, row) =>
			Array.reduce(row.samples, maximum, (high, sample) => Number.max(high, sample.duration))
		) / 2
	)
	const smallUnit = half >= 1000 ? 1000 : 1
	const unit = half >= MINUTE ? MINUTE : smallUnit
	const step = unit * 10 ** Math.floor(Math.log10(half / unit))
	return Math.ceil(half / step) * step * 2
}

// One pixel distinguishes a quick run from an empty slot. Only measured excess gets a cap.
function historyOf(name: string, state: AppState, samples: ReturnType<typeof samplesOf>, top: number) {
	const shown = Array.map(samples, sample => {
		const total = Number.max(1 / 42, sample.duration / top)
		const excess = sample.excess > 0 ? total * (sample.excess / sample.duration) : 0
		return {at: sample.at, base: total - excess, excess} satisfies HistoryBar
	})
	const spikes = state !== 'slow' && Array.some(shown, bar => bar.excess > 0)
	return {
		bars: shown,
		label: `${name}, ${STATE_INFO[state].label}${spikes ? ', above usual duration' : ''}`,
		name,
		state
	}
}

// A slot's height is its slowest route p95. Any failure in the slot colours the whole bar,
// including a fast failure while another route was slow.
export function heatOf(history: History) {
	const measured = pipe(
		history.apps,
		Array.flatMap(Struct.get('operations')),
		Array.flatMap(Struct.get('slots')),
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
			read: Array.isReadonlyArrayNonEmpty(rows)
		}
	})
	const peak = Array.reduce(samples, 0, (high, sample) => Number.max(high, sample.ms))
	return {
		bars: pipe(
			samples,
			Array.filter(Struct.get('read')),
			Array.map(sample => {
				const height = Number.max(0.1, sample.ms / Number.max(1, peak))
				return {at: sample.at, base: sample.failed ? 0 : height, excess: sample.failed ? height : 0}
			})
		),
		label:
			runs === 0
				? noneOf('runs')
				: `Peak p95 ${durationOf(Duration.millis(peak))} · ${countFormat.format(failed)}/${countFormat.format(runs)} failed`
	}
}

// The longest operation in a slot supplies both parts of the bar. Never transfer a shorter operation's excess onto it.
export function overviewAppHistories(history: History) {
	const rows = pipe(
		history.apps,
		Array.map(app => ({
			app,
			samples: pipe(
				app.operations,
				Array.flatMap(op => samplesOf(history.first, op)),
				Array.groupBy(sample => String.String(sample.at)),
				Record.values,
				Array.map(group =>
					Array.reduce(group, Array.headNonEmpty(group), (previous, sample) =>
						sample.duration > previous.duration ||
						(sample.duration === previous.duration && sample.excess > previous.excess)
							? sample
							: previous
					)
				),
				Array.sortWith(Struct.get('at'), Order.Number)
			)
		})),
		Array.sortWith(row => APP_STATE_RANK[row.app.state], Order.Number)
	)
	const top = topOf(rows)
	return {
		rows: Array.map(rows, row => ({
			...historyOf(appTitle(row.app.name), row.app.state, row.samples, top),
			app: row.app.name,
			id: `app:${row.app.name}` as const
		}))
	}
}

export function durationPoints(
	item: {readonly bars: readonly HistoryBar[]},
	palette: {readonly progress: string; readonly warning: string}
) {
	return Array.flatMap(item.bars, bar => [
		...(bar.base > 0 ? [{color: palette.progress, x: bar.at, y: bar.base}] : []),
		...(bar.excess > 0 ? [{color: palette.warning, x: bar.at, y: bar.excess}] : [])
	])
}

export type Section = typeof Section.Type
// Scope's sections: the Overview, every app's logs, and every app's metrics.
export const Section = Schema.Literals(['overview', 'logs', 'metrics'])

// Scope's sections, declared once: the web's sidebar, the iPhone's section menu, the G jumps and the empty states read them. The Overview is the home.
export const SECTIONS = sections([
	{id: 'overview', key: 'o', label: 'Overview', symbol: 'waveform.path.ecg'},
	{id: 'logs', key: 'l', label: 'Logs', symbol: 'doc.text'},
	{id: 'metrics', key: 'm', label: 'Metrics', symbol: 'square.stack.3d.up'}
] as const satisfies readonly SectionOptions<Section>[])

// The three figures an app or operation leads with, in the words both surfaces use.
export const FIGURE_WORDS = {failed: 'failed', p95: 'p95', runs: 'runs'} as const

type Minute = {readonly at: number; readonly failures: number; readonly ms: number; readonly runs: number}

// A range's slots as figures: the runs, the p95 and the failures, each with its series on the range's 60 slots. The p95 is the 95th percentile of runs from each slot's own p95, weighted by its runs: as close to the range's as slot summaries allow.
function figuresOf(first: number, minutes: readonly Minute[]) {
	const shown = Array.filter(minutes, minute => minute.at >= first && minute.at < first + SLOTS)
	const runs = Number.sumAll(Array.map(shown, Struct.get('runs')))
	function series(value: (found: readonly Minute[]) => number) {
		return Array.makeBy(SLOTS, slot =>
			pipe(
				Array.filter(shown, minute => minute.at === first + slot),
				Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
				Option.map(value)
			)
		)
	}
	return {
		failed: Number.sumAll(Array.map(shown, Struct.get('failures'))),
		minutes: {
			failed: series(found => Number.sumAll(Array.map(found, Struct.get('failures')))),
			// A minute's slowest operation stands for it, as the home's history draws it.
			p95: series(found => Array.reduce(found, 0, (most, minute) => Number.max(most, minute.ms)))
		},
		p95: pipe(
			shown,
			Array.filter(minute => minute.runs > 0),
			Array.sortWith(Struct.get('ms'), Order.Number),
			Array.reduce({found: Option.none<number>(), runs: 0}, (state, minute) =>
				Option.isSome(state.found)
					? state
					: {
							found: Option.liftPredicate(minute.ms, () => state.runs + minute.runs >= runs * 0.95),
							runs: state.runs + minute.runs
						}
			),
			Struct.get('found'),
			Option.map(Duration.millis)
		),
		runs
	}
}

export type Figures = ReturnType<typeof figuresOf>

// An app's range as figures, from its operations' slots; a quiet app has none.
export function appFigures(history: History, app: AppName) {
	return pipe(
		history.apps,
		Array.findFirst(candidate => candidate.name === app),
		Option.map(found =>
			figuresOf(
				history.first,
				Array.flatMap(found.operations, operation =>
					Array.map(operation.slots, slot => ({
						at: slot.at,
						failures: slot.failures,
						ms: Duration.toMillis(slot.durationMs),
						runs: slot.runs
					}))
				)
			)
		)
	)
}

// An app's or operation's figures in one line, latency first so a narrow row keeps it, such as `p95 40 ms · 3 failed · 1,204 runs`, failures only when there are some.
export function figuresLine(figures: Figures) {
	return Array.join(
		[
			...Option.toArray(Option.map(figures.p95, p95 => `${FIGURE_WORDS.p95} ${durationOf(p95)}`)),
			...(figures.failed > 0 ? [`${countFormat.format(figures.failed)} ${FIGURE_WORDS.failed}`] : []),
			`${countFormat.format(figures.runs)} ${FIGURE_WORDS.runs}`
		],
		' · '
	)
}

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
							`${FIGURE_WORDS.p95} per ${windowOf(Duration.millis(found.slot))}`,
							...Option.toArray(Option.map(ran.operation.usualMs, ms => `usually ${durationOf(ms)}`))
						],
						' · '
					)
				}
			})
		)
	)
}
