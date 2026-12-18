import {Array, DateTime, Duration, Number, Option, Order, Record, String, Struct, pipe} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {countFormat, dayOf, durationOf, inZone, isSameDay} from '@deslop/components/format'
import {appMarks} from '@deslop/components/marks'
import type {SymbolName} from '@deslop/components/model'
import {sections} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'

import {MINUTE, SLOTS} from './contract.ts'
import type {Hour, HourOperation, Incident} from './contract.ts'

import {OperationKey} from '#telemetry/contract.ts'
import type {AppName, AppState, TraceId} from '#telemetry/contract.ts'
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

function minuteOf(at: DateTime.DateTime) {
	return Math.floor(DateTime.toEpochMillis(at) / MINUTE)
}

function hourAxis(first: number) {
	return Array.map([0, SLOTS / 2, SLOTS], offset => inZone(DateTime.makeUnsafe((first + offset) * MINUTE), 'minute'))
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

export function appOperationHistories(hour: Hour, app: AppName) {
	const operations = pipe(
		hour.apps,
		Array.findFirst(candidate => candidate.name === app),
		Option.match({onNone: Array.empty<HourOperation>, onSome: Struct.get('operations')})
	)
	const rows = Array.map(operations, op => ({op, samples: samplesOf(hour.first, op)}))
	const scale = scaleOf(rows)
	const names = Array.groupBy(operations, Struct.get('name'))
	return {
		axis: hourAxis(hour.first),
		midpoint: scale.midpoint,
		rows: Array.map(rows, row => {
			const key = OperationKey.make({app, name: row.op.name, runtime: row.op.runtime})
			return {
				...history(
					(names[row.op.name]?.length ?? 0) > 1 ? `${row.op.name} · ${row.op.runtime}` : row.op.name,
					row.op.state,
					row.samples,
					scale.top
				),
				app,
				id: OperationKey.id(key),
				key
			}
		})
	}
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
		axis: hourAxis(hour.first),
		midpoint: scale.midpoint,
		rows: Array.map(rows, row => ({
			...history(appTitle(row.app.name), row.app.state, row.samples, scale.top),
			app: row.app.name,
			id: `app:${row.app.name}` as const
		}))
	}
}

export type HistoryRow =
	| ReturnType<typeof overviewAppHistories>['rows'][number]
	| ReturnType<typeof appOperationHistories>['rows'][number]

export function durationPoints(item: HistoryRow, palette: {readonly progress: string; readonly warning: string}) {
	return Array.flatMap(item.bars, bar => [
		...(bar.base > 0 ? [{color: palette.progress, x: bar.at, y: bar.base}] : []),
		...(bar.excess > 0 ? [{color: palette.warning, x: bar.at, y: bar.excess}] : [])
	])
}

// The first minute of the hour an incident is replayed in: the hour around it, or its first three quarters when it lasted longer, never past now.
export function replayFirst(
	incident: {readonly end: DateTime.DateTime; readonly start: DateTime.DateTime},
	now: DateTime.DateTime
) {
	const start = minuteOf(incident.start)
	const end = minuteOf(incident.end)
	return Number.min(
		end - start >= SLOTS ? start - SLOTS / 4 : Math.floor((start + end) / 2) - SLOTS / 2,
		minuteOf(now) - Number.decrement(SLOTS)
	)
}

// The hour a replay shows, as a clock reads it, its day first when it is not today: `Dec 5 · 14:02–15:02`.
export function replayTitle(first: number, now: DateTime.DateTime) {
	const from = DateTime.makeUnsafe(first * MINUTE)
	const until = DateTime.makeUnsafe((first + SLOTS) * MINUTE)
	const hours = `${inZone(from, 'minute')}–${inZone(until, 'minute')}`
	return isSameDay(from, now) ? hours : `${dayOf(from, now)} · ${hours}`
}

// The incident a trace names, among the ten days held.
export function incidentOf(incidents: readonly Incident[], trace: Option.Option<TraceId>) {
	return Option.flatMap(trace, id => Array.findFirst(incidents, incident => incident.trace === id))
}

// Every app of the hour together, as the home's title names it.
export const ALL_APPS = 'All apps'

// Scope's one section, declared once: the web's sidebar, the iPhone's section menu and the G jump read it. Its apps follow it in the sidebar.
export const SECTIONS = sections([{id: 'overview', key: 'o', label: ALL_APPS, symbol: 'waveform.path.ecg'}] as const)

// The home's group of every app, under what needs a look.
export const APPS = 'Apps'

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

function operationMinutes(operation: HourOperation) {
	return Array.map(operation.slots, slot => ({
		at: slot.at,
		failures: slot.failures,
		ms: Duration.toMillis(slot.durationMs),
		runs: slot.runs
	}))
}

export type Figures = ReturnType<typeof figuresOf>

// One operation's hour as figures.
export function operationFigures(hour: Hour, operation: HourOperation) {
	return figuresOf(hour.first, operationMinutes(operation))
}

// An app's hour as figures, from its operations' minutes; a quiet app has none.
export function appFigures(hour: Hour, app: AppName) {
	return pipe(
		hour.apps,
		Array.findFirst(candidate => candidate.name === app),
		Option.map(found => figuresOf(hour.first, Array.flatMap(found.operations, operationMinutes)))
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
