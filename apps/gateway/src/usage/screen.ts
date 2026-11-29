import {Array, Boolean, DateTime, Duration, Function, Number, Option} from 'effect'
import type {Cause} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HOUR} from '@deslop/components/chart'
import type {HistoryOptions} from '@deslop/components/components'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {countOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {UsageRange} from './contract.ts'

const SPANS = {
	'1h': {label: 'last hour', ticks: ['−60m', '−30m', 'now']},
	'7d': {label: 'last 7 days', ticks: ['−7d', '−3.5d', 'now']},
	'10m': {label: 'last 10 minutes', ticks: ['−10m', '−5m', 'now']},
	'24h': {label: 'last 24 hours', ticks: ['−24h', '−12h', 'now']},
	'30d': {label: 'last 30 days', ticks: ['−30d', '−15d', 'now']}
} satisfies Record<TimeFrame, {label: string; ticks: readonly string[]}>

// The history chart plots one rolling hour, so a period's slots are spread across an hour that starts at zero; the ruler names the span they really cover.
const CHART_NOW = DateTime.makeUnsafe(Duration.toMillis(HOUR))

export const TRACE_WIDTH = 50
export const TRACE_HEIGHT = 16

export function tracePoints(values: readonly number[]) {
	const peak = Array.reduce(values, 0, Number.max)
	const width = Number.max(1, values.length - 1)
	return Array.map(values, (value, index) => ({
		x: 1 + (index * (TRACE_WIDTH - 2)) / width,
		y: Boolean.match(peak === 0, {
			onFalse: () => TRACE_HEIGHT - 1 - (TRACE_HEIGHT - 2) * (value / peak),
			onTrue: Function.constant(TRACE_HEIGHT - 1)
		})
	}))
}

function readNotice(problem: string, retry: boolean) {
	return {loading: undefined, problem, retry, rows: undefined}
}

// A list and the usage drawn beside it: the rows once both have arrived, else what stands in their place.
export function readGroup<A, B, Row>(
	source: AsyncResult.AsyncResult<readonly A[], unknown>,
	usage: AsyncResult.AsyncResult<B, unknown>,
	label: string,
	placeholderCount: number,
	rows: (items: readonly A[], usage: B) => readonly Row[]
) {
	const items = Option.getOrUndefined(AsyncResult.value(source))
	const report = Option.getOrUndefined(AsyncResult.value(usage))
	function failed(cause: Cause.Cause<unknown>) {
		if (needsSignInCause(cause)) return readNotice('Signing in…', false)
		if (isDeniedCause(cause)) return readNotice('Access denied', false)
		return readNotice(`Couldn’t load ${label}`, true)
	}
	const failure = Option.getOrUndefined(blockingFailure(source))
	if (failure !== undefined) return failed(failure)
	if (items !== undefined && Array.isReadonlyArrayEmpty(items)) {
		return {loading: undefined, problem: undefined, retry: false, rows: Array.empty<Row>()}
	}
	const usageFailure = Option.getOrUndefined(blockingFailure(usage))
	if (usageFailure !== undefined) return failed(usageFailure)
	if (items === undefined || report === undefined) {
		return {loading: items?.length ?? placeholderCount, problem: undefined, retry: false, rows: undefined}
	}
	return {loading: undefined, problem: undefined, retry: false, rows: rows(items, report)}
}

// Sum the source buckets into 60 chart slots like Deploy; ten minutes keeps its ten honest minute buckets.
export function seriesOf(range: UsageRange, value: (at: DateTime.Utc) => number) {
	const slots = Number.min(60, range.count)
	return Array.makeBy(slots, index =>
		Number.sumAll(
			Array.makeBy(Math.ceil(((index + 1) * range.count) / slots) - Math.ceil((index * range.count) / slots), offset =>
				value(
					DateTime.addDuration(
						range.from,
						Duration.times(range.size, Math.ceil((index * range.count) / slots) + offset)
					)
				)
			)
		)
	)
}

export function callsChart(frame: TimeFrame, values: readonly number[]): HistoryOptions {
	const slot = Duration.toMillis(HOUR) / values.length
	return {
		empty: 'No calls',
		now: CHART_NOW,
		readings: Array.map(values, (value, index) => ({
			from: DateTime.makeUnsafe(index * slot),
			time: DateTime.makeUnsafe((index + 1) * slot),
			value: Option.some(value)
		})),
		restarts: [],
		ruler: SPANS[frame].ticks,
		summary: `peak ${countOf(Array.reduce(values, 0, Number.max))}`,
		title: `Calls · ${SPANS[frame].label}`,
		unit: ''
	}
}
