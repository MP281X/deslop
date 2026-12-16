import {Array, DateTime, Duration, Number, Option, Order, Record, String, Struct, pipe} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {dayOf, durationOf, inZone, isSameDay} from '@deslop/components/format'
import {appMarks} from '@deslop/components/marks'
import type {SFSymbol, SymbolName} from '@deslop/components/model'
import type {Tone} from '@deslop/components/tokens'

import {MINUTE, SLOTS} from './contract.ts'
import type {Hour, HourOperation, Incident} from './contract.ts'

import {OperationKey} from '#telemetry/contract.ts'
import type {AppName, AppState, TraceId} from '#telemetry/contract.ts'
import {APP_STATE_RANK, excessOverUsual} from '#telemetry/shared.ts'

// Accessible labels, icons and tones for every health state across web and iPhone.
export const STATE_INFO = {
	failing: {label: 'Failing', nativeSymbol: 'xmark.circle', symbol: 'xmark.octagon', tone: 'error'},
	healthy: {label: 'Healthy', nativeSymbol: 'checkmark.circle', symbol: 'checkmark', tone: 'healthy'},
	partial: {
		label: 'Partial failure',
		nativeSymbol: 'exclamationmark.circle',
		symbol: 'exclamationmark.circle',
		tone: 'warning'
	},
	quiet: {label: 'Quiet', nativeSymbol: 'minus.circle', symbol: 'stop', tone: 'inactive'},
	recovered: {label: 'Recovered', nativeSymbol: 'arrow.2.circlepath', symbol: 'arrow.clockwise', tone: 'warning'},
	slow: {label: 'Slower than usual', nativeSymbol: 'clock', symbol: 'clock', tone: 'warning'}
} as const satisfies Record<
	AppState,
	{readonly label: string; readonly nativeSymbol: SFSymbol; readonly symbol: SymbolName; readonly tone: Tone}
>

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
