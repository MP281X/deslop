import {Array, DateTime, Duration, Number, Option, Order, Record, Schema, String, Struct, pipe} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {countFormat, durationOf, inZone} from '@deslop/components/format'
import {appMarks} from '@deslop/components/marks'
import type {SymbolName} from '@deslop/components/model'
import {sections} from '@deslop/components/sections'
import type {Section as SectionOptions} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'

import {MINUTE, SLOTS} from './contract.ts'
import type {Hour, HourOperation} from './contract.ts'

import type {AppName, AppState} from '#telemetry/contract.ts'
import {APP_STATE_RANK, excessOverUsual} from '#telemetry/shared.ts'

// Accessible labels, icons and tones for every health state across web and iPhone.
export const STATE_INFO = {
	failing: {label: 'Failing', symbol: 'xmark.octagon', tone: 'error'},
	healthy: {label: 'Healthy', symbol: 'checkmark', tone: 'healthy'},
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

function samplesOf(first: number, operation: HourOperation) {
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

function scaleOf(rows: readonly {readonly samples: ReturnType<typeof samplesOf>}[]) {
	const peak = Array.reduce(rows, 0, (maximum, row) =>
		Array.reduce(row.samples, maximum, (high, sample) => Number.max(high, sample.duration))
	)
	// Round the midpoint up in the unit shown. Every row uses twice that duration as its ceiling.
	const half = Number.max(1, peak / 2)
	const smallUnit = half >= 1000 ? 1000 : 1
	const unit = half >= MINUTE ? MINUTE : smallUnit
	const step = unit * 10 ** Math.floor(Math.log10(half / unit))
	const middle = Math.ceil(half / step) * step
	return {midpoint: peak > 0 ? durationOf(Duration.millis(middle)) : '', top: middle * 2}
}

// One pixel distinguishes a quick run from an empty minute. Only measured excess gets a cap.
function history(name: string, state: AppState, samples: ReturnType<typeof samplesOf>, top: number) {
	const bars = Array.map(samples, sample => {
		const total = Number.max(1 / 42, sample.duration / top)
		const excess = sample.excess > 0 ? total * (sample.excess / sample.duration) : 0
		return {at: sample.at, base: total - excess, excess} satisfies HistoryBar
	})
	const spikes = state !== 'slow' && Array.some(bars, bar => bar.excess > 0)
	return {bars, label: `${name}, ${STATE_INFO[state].label}${spikes ? ', above usual duration' : ''}`, name, state}
}

// The longest operation in a minute supplies both parts of the bar. Never transfer a shorter operation's excess onto it.
export function overviewAppHistories(hour: Hour) {
	const rows = pipe(
		hour.apps,
		Array.map(app => ({
			app,
			samples: pipe(
				app.operations,
				Array.flatMap(op => samplesOf(hour.first, op)),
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
	const scale = scaleOf(rows)
	return {
		axis: Array.map([0, SLOTS / 2, SLOTS], offset =>
			inZone(DateTime.makeUnsafe((hour.first + offset) * MINUTE), 'minute')
		),
		midpoint: scale.midpoint,
		rows: Array.map(rows, row => ({
			...history(appTitle(row.app.name), row.app.state, row.samples, scale.top),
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
export const FIGURE_WORDS = {calls: 'calls', failed: 'failed', p95: 'p95'} as const

type Minute = {readonly at: number; readonly failures: number; readonly ms: number; readonly runs: number}

// An hour of minutes as figures: the calls, the p95 and the failures, each with its minute series on the hour's 60 slots. The p95 is the 95th percentile of runs from each minute's own p95, weighted by its runs: as close to the hour's as minute summaries allow.
function figuresOf(first: number, minutes: readonly Minute[]) {
	const shown = Array.filter(minutes, minute => minute.at >= first && minute.at < first + SLOTS)
	const calls = Number.sumAll(Array.map(shown, Struct.get('runs')))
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
		calls,
		failed: Number.sumAll(Array.map(shown, Struct.get('failures'))),
		minutes: {
			calls: series(found => Number.sumAll(Array.map(found, Struct.get('runs')))),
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
							found: Option.liftPredicate(minute.ms, () => state.runs + minute.runs >= calls * 0.95),
							runs: state.runs + minute.runs
						}
			),
			Struct.get('found'),
			Option.map(Duration.millis)
		)
	}
}

export type Figures = ReturnType<typeof figuresOf>

// An app's hour as figures, from its operations' minutes; a quiet app has none.
export function appFigures(hour: Hour, app: AppName) {
	return pipe(
		hour.apps,
		Array.findFirst(candidate => candidate.name === app),
		Option.map(found =>
			figuresOf(
				hour.first,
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

// An app's or operation's figures in one line, latency first so a narrow row keeps it, such as `p95 40 ms · 3 failed · 1,204 calls`, failures only when there are some.
export function figuresLine(figures: Figures) {
	return Array.join(
		[
			...Option.toArray(Option.map(figures.p95, p95 => `${FIGURE_WORDS.p95} ${durationOf(p95)}`)),
			...(figures.failed > 0 ? [`${countFormat.format(figures.failed)} ${FIGURE_WORDS.failed}`] : []),
			`${countFormat.format(figures.calls)} ${FIGURE_WORDS.calls}`
		],
		' · '
	)
}
