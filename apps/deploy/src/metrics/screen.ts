import type {DateTime} from 'effect'
import {Array, Duration, Function, Number, Option, Record, Struct, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {figureText, memoryFigure} from '@deslop/components/format'
import {Range} from '@deslop/components/range'

import {DeployReadFailure} from '#reads'

import {AppStarts, MachineHistory} from './contract.ts'
import type {AppStop, Sample} from './contract.ts'

import type {InventoryItem} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'

export type MetricsRead = typeof MetricsRead.Type
export const MetricsRead = AsyncResult.Schema({error: DeployReadFailure, success: MachineHistory})

export type StartsRead = typeof StartsRead.Type
export const StartsRead = AsyncResult.Schema({error: DeployReadFailure, success: AppStarts})

// This part of the screen's model and the messages that fill it: the span on screen, and every app's starts and ends.
export const metricsFields = {metrics: MetricsRead, starts: StartsRead}

export const metricsMessages = {Metrics: {range: Range, result: MetricsRead}, Starts: {result: StartsRead}}

function recordOf(starts: StartsRead, item: InventoryItem) {
	return pipe(
		AsyncResult.value(starts),
		Option.filter(found => Option.isNone(found.error)),
		Option.flatMap(found => Array.findFirst(found.apps, app => app.id === itemOwner(item)))
	)
}

// The starts of an app in the hour, from the one read of every app's; none while it is pending or failed, which the list then doesn't claim.
export function startsOf(starts: StartsRead, item: InventoryItem) {
	return Option.match(recordOf(starts, item), {onNone: Array.empty<DateTime.Utc>, onSome: Struct.get('at')})
}

// How an app's runs ended in the hour, the newest first, likewise.
export function endsOf(starts: StartsRead, item: InventoryItem) {
	return Option.match(recordOf(starts, item), {onNone: Array.empty<AppStop>, onSome: Struct.get('stops')})
}

// Bytes in decimal units, as Apple's platforms count them: MB under a gigabyte, GB from one.
export function bytesLabel(bytes: number) {
	return figureText(memoryFigure(bytes / 1e6))
}

// A reading over the range: CPU in percent of the machine, memory in bytes; none where the range read nothing.
export type Usage = {readonly cpu: Option.Option<number>; readonly memory: Option.Option<number>}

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
