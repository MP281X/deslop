import {Array, Boolean, DateTime, Duration, Equal, Function, Number, Option, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HOUR} from '@deslop/components/chart'
import type {HistoryOptions} from '@deslop/components/components'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {countOf} from '@deslop/runtime/shared/format'
import {timeFrameLabel} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {UsageRange} from './contract.ts'

export const CHART_NOW = DateTime.makeUnsafe(Duration.toMillis(HOUR))

function unavailable(problem: string, retry: boolean) {
	return {loading: false, problem, retry, value: undefined}
}

// Each read holds only its own previous value through an outage. A refusal clears even that value.
export function readPane<A>(read: AsyncResult.AsyncResult<A, unknown>, label: string) {
	const failure = blockingFailure(read)
	if (Option.exists(failure, needsSignInCause)) return unavailable('Signing in…', false)
	if (Option.exists(failure, isDeniedCause)) return unavailable(`Access denied · ${label}`, false)
	if (Option.isSome(failure)) return unavailable(`Couldn’t load ${label}`, true)
	const value = Option.getOrUndefined(AsyncResult.value(read))
	if (AsyncResult.isFailure(read)) return {loading: false, problem: `Couldn’t refresh ${label}`, retry: true, value}
	return {loading: value === undefined, problem: undefined, retry: false, value}
}

// Use the shared skeleton only while neither directory can show a row or a notice.
export function listWaits(
	first: ReturnType<typeof readPane<readonly unknown[]>>,
	second: ReturnType<typeof readPane<readonly unknown[]>>
) {
	return (
		(first.loading || second.loading) &&
		!Array.some(
			[first, second],
			group => group.problem !== undefined || Array.isReadonlyArrayNonEmpty(group.value ?? [])
		)
	)
}

function startOf(range: UsageRange, index: number) {
	return DateTime.addDuration(range.from, Duration.times(range.size, index))
}

// One value per source bucket, never unequal sums masquerading as equal slots.
export function seriesOf<A>(range: UsageRange, value: (at: DateTime.Utc) => A) {
	return Array.makeBy(range.count, index => value(startOf(range, index)))
}

// The shared chart's axis is one hour long; scale the elapsed bucket edges into it.
export function bucketReadings(range: UsageRange, values: readonly Option.Option<number>[]) {
	const start = DateTime.toEpochMillis(range.from)
	const end = DateTime.toEpochMillis(range.sampledAt)
	const scale = Duration.toMillis(HOUR) / Number.max(1, end - start)
	function position(time: DateTime.Utc) {
		return DateTime.makeUnsafe((Number.min(end, DateTime.toEpochMillis(time)) - start) * scale)
	}
	return Array.map(values, (value, index) => ({
		from: position(startOf(range, index)),
		time: position(startOf(range, index + 1)),
		value
	}))
}

// Compare a row's buckets to its own peak. Adjacent equal buckets make one stroke.
export function callTrend(range: UsageRange, values: readonly number[]) {
	const peak = Array.reduce(values, 1, Number.max)
	const readings = bucketReadings(
		range,
		Array.map(values, value => Option.some(4 + (92 * value) / peak))
	)
	if (!Array.isArrayNonEmpty(readings)) return []
	return pipe(
		readings,
		Array.groupWith((left, right) => Equal.equals(left.value, right.value)),
		Array.map(group => ({...Array.headNonEmpty(group), time: Array.lastNonEmpty(group).time}))
	)
}

function rulerLabel(frame: TimeFrame, at: DateTime.Utc) {
	if (frame === '7d' || frame === '30d') return DateTime.formatUtc(at, {day: 'numeric', month: 'short'})
	return DateTime.formatUtc(at, {hour: '2-digit', hourCycle: 'h23', minute: '2-digit'})
}

export function callsChart(frame: TimeFrame, range: UsageRange, values: readonly number[]): HistoryOptions {
	const peak = Array.reduce(values, 0, Number.max)
	return {
		empty: 'No calls',
		now: CHART_NOW,
		readings: Boolean.match(peak === 0, {
			onFalse: () => bucketReadings(range, Array.map(values, Option.some)),
			onTrue: Array.empty
		}),
		restarts: [],
		ruler: [`${rulerLabel(frame, range.from)} UTC`, 'Current bucket (partial)'],
		summary: Boolean.match(peak === 0, {
			onFalse: () => `Peak ${countOf(peak)} · ${Duration.format(range.size)} buckets`,
			onTrue: Function.constant('')
		}),
		title: `Calls · ${timeFrameLabel(frame)}`,
		unit: ''
	}
}
