import type {DateTime} from 'effect'
import {Array, Duration, Function, Number, Option, Predicate, Record, Struct, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {axisPosition} from '@deslop/components/chart'
import {figureText, memoryFigure} from '@deslop/components/format'

import {DeployReadFailure} from '#reads'

import {AppHour, AppStarts, MachineHistory, ProcessDays} from './contract.ts'
import type {AppSample, Sample} from './contract.ts'

import {AppId} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'

export type MetricsRead = typeof MetricsRead.Type
export const MetricsRead = AsyncResult.Schema({error: DeployReadFailure, success: MachineHistory})

export type AppRead = typeof AppRead.Type
export const AppRead = AsyncResult.Schema({error: DeployReadFailure, success: AppHour})

export type ProcessDaysRead = typeof ProcessDaysRead.Type
export const ProcessDaysRead = AsyncResult.Schema({error: DeployReadFailure, success: ProcessDays})

export type StartsRead = typeof StartsRead.Type
export const StartsRead = AsyncResult.Schema({error: DeployReadFailure, success: AppStarts})

// This part of the screen's model and the messages that fill it: the hour, the ten days a detail sets it against, and every app's starts.
export const metricsFields = {
	appHistory: AppRead,
	context: MetricsRead,
	metrics: MetricsRead,
	processDays: ProcessDaysRead,
	starts: StartsRead
}

export const metricsMessages = {
	AppHistory: {id: AppId, result: AppRead},
	Context: {result: MetricsRead},
	Metrics: {result: MetricsRead},
	ProcessDays: {id: AppId, result: ProcessDaysRead},
	Starts: {result: StartsRead}
}

// The starts of an app in the hour, from the one read of every app's; none while it is pending or failed, which the list then doesn't claim.
export function startsOf(starts: StartsRead, item: InventoryItem) {
	return pipe(
		AsyncResult.value(starts),
		Option.filter(found => Option.isNone(found.error)),
		Option.flatMap(found => Array.findFirst(found.apps, app => app.id === itemOwner(item))),
		Option.match({onNone: Array.empty<DateTime.Utc>, onSome: Struct.get('at')})
	)
}

const sampleApps = new WeakMap<Sample, Option.Option<Record<AppId, AppSample>>>()

function appsOf(sample: Sample) {
	const fresh = sampleApps.get(sample)
	if (Predicate.isNotUndefined(fresh)) return fresh
	const apps = Option.map(
		sample.apps,
		Record.fromIterableBy(app => app.id)
	)
	sampleApps.set(sample, apps)
	return apps
}

// An app's CPU now: its live processes' sum when every one was read, else its cgroup's in the latest sample.
export function appCpu(item: InventoryItem, latest: Option.Option<Sample>) {
	const processes = Option.getOrElse(item.processes, Array.empty)
	const cpu = Array.flatMap(processes, process => Option.toArray(process.cpu))
	if (Array.isArrayNonEmpty(cpu) && cpu.length === processes.length) return Option.some(Number.sumAll(cpu))
	return pipe(
		latest,
		Option.flatMap(appsOf),
		Option.flatMap(Record.get(itemOwner(item))),
		Option.flatMap(Struct.get('cpu'))
	)
}

// Bytes in decimal units, as Apple's platforms count them: MB under a gigabyte, GB from one.
export function bytesLabel(bytes: number) {
	return figureText(memoryFigure(bytes / 1e6))
}

// Restarts in the last ten minutes of the chart.
export function restartReason(restarts: readonly DateTime.Utc[], now: DateTime.Utc) {
	const recent = Array.filter(restarts, at =>
		Number.between(axisPosition(at, now), {maximum: 100, minimum: 100 - 100 / 6})
	)
	if (Array.isArrayEmpty(recent)) return undefined
	if (recent.length === 1) return 'Restarted once in 10 min'
	return `Restarted ${recent.length} times in 10 min`
}
// A reading over the range: CPU in percent of the machine, memory in bytes; none where the range read nothing.
export type Usage = {readonly cpu: Option.Option<number>; readonly memory: Option.Option<number>}

// What a range that read nothing says: no CPU and no memory.
export const NO_USAGE: Usage = {cpu: Option.none(), memory: Option.none()}

type Reading = {readonly value: number; readonly weight: Duration.Duration}

// Each reading counts for as long as it was measured, so an hour the sampler was down weighs nothing.
function weighted(readings: readonly Reading[]) {
	const total = Number.sumAll(Array.map(readings, reading => Duration.toMillis(reading.weight)))
	if (total <= 0) return Option.none<number>()
	return Option.some(
		Number.sumAll(Array.map(readings, reading => reading.value * Duration.toMillis(reading.weight))) / total
	)
}

function measured(value: Option.Option<number>, weight: Duration.Duration) {
	return pipe(
		value,
		Option.filter(() => Duration.isPositive(weight)),
		Option.map(found => ({value: found, weight}) satisfies Reading),
		Option.toArray
	)
}

// The machine's and every app's mean CPU and memory over the samples of a range, which is what the list's columns say. As in a rollup, an app a measured sample doesn't hold used nothing then.
export function meansOf(samples: readonly Sample[]) {
	const measuredApps = Array.flatMap(samples, sample =>
		pipe(
			sample.apps,
			Option.filter(() => Duration.isPositive(sample.appsCoverage)),
			Option.map(apps => ({apps: Record.fromIterableBy(apps, Struct.get('id')), coverage: sample.appsCoverage})),
			Option.toArray
		)
	)
	return {
		apps: pipe(
			measuredApps,
			Array.flatMap(sample => Record.keys(sample.apps)),
			Array.dedupe,
			Array.map(id => {
				const readings = Array.map(measuredApps, sample => ({
					app: Record.get(sample.apps, id),
					coverage: sample.coverage
				}))
				return Tuple.make(id, {
					cpu: weighted(
						Array.flatMap(readings, reading =>
							Option.match(reading.app, {
								onNone: () => measured(Option.some(0), reading.coverage),
								onSome: app =>
									measured(
										app.cpu,
										Option.getOrElse(app.cpuCoverage, () => reading.coverage)
									)
							})
						)
					),
					memory: weighted(
						Array.flatMap(readings, reading =>
							measured(
								Option.some(Option.match(reading.app, {onNone: Function.constant(0), onSome: Struct.get('memory')})),
								reading.coverage
							)
						)
					)
				} satisfies Usage)
			}),
			Record.fromEntries
		),
		machine: {
			cpu: weighted(Array.flatMap(samples, sample => measured(sample.cpu, sample.cpuCoverage))),
			memory: weighted(
				Array.flatMap(samples, sample =>
					measured(
						Option.liftPredicate(sample.memoryUsed, () => sample.memoryTotal > 0),
						sample.memoryCoverage
					)
				)
			)
		} satisfies Usage
	}
}
