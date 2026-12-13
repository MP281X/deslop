import type {DateTime} from 'effect'
import {Array, Number, Option, Predicate, Record, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {axisPosition} from '@deslop/components/chart'
import {countFormat, fractionFormat, percentOf} from '@deslop/components/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployReadFailure, rangeOf} from '#reads'
import type {DeployRoute} from '#reads'

import {AppHour, MachineHistory} from './contract.ts'
import type {AppSample, Sample} from './contract.ts'
import {roundedPercent} from './shared.ts'

import {AppId} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'

export type MetricsRead = typeof MetricsRead.Type
export const MetricsRead = AsyncResult.Schema({error: DeployReadFailure, success: MachineHistory})

export type AppRead = typeof AppRead.Type
export const AppRead = AsyncResult.Schema({error: DeployReadFailure, success: AppHour})

export type Held = typeof metricsFields.held.Type

// This part of the screen's model and the messages that fill it.
export const metricsFields = {
	appHistory: AppRead,
	// The history of the range left, which the iPhone's board keeps drawing until the new range's arrives.
	held: Schema.OptionFromUndefinedOr(Schema.Struct({history: MachineHistory, range: TimeFrame})),
	metrics: MetricsRead
}

export const metricsMessages = {
	AppHistory: {id: AppId, result: AppRead},
	Metrics: {range: TimeFrame, result: MetricsRead}
}

export function heldOnRoute(model: {held: Held; metrics: MetricsRead; route: DeployRoute}, route: DeployRoute) {
	if (rangeOf(model.route) === rangeOf(route)) return model.held
	return Option.match(AsyncResult.value(model.metrics), {
		onNone: () => model.held,
		onSome: history => Option.some({history, range: rangeOf(model.route)})
	})
}

export function metricsOnRoute(model: {metrics: MetricsRead; route: DeployRoute}, route: DeployRoute) {
	if (rangeOf(model.route) === rangeOf(route)) return model.metrics
	return AsyncResult.initial()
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
	if (bytes < 1e9) return `${countFormat.format(bytes / 1e6)} MB`
	return `${fractionFormat.format(bytes / 1e9)} GB`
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

export function cpuPercentOf(value: number) {
	const rounded = roundedPercent(value)
	if (rounded !== 0 && Math.abs(rounded) < 0.1) return `${rounded.toPrecision(2)}%`
	return percentOf(rounded)
}
