import {Array, DateTime, Duration, Function, Number, Option, Record, String, Struct, Tuple, pipe} from 'effect'

import {figureText, memoryFigure} from '@deslop/components/format'

import type {Sample} from './contract.ts'

import {EXECUTABLE_TRACK_PREFIX, INSTANCE_TRACK_PREFIX, ProcessTrack} from '#inventory/contract.ts'
import type {AppId, Process} from '#inventory/contract.ts'

export function chartWindow(range: Duration.Duration, now: DateTime.Utc) {
	return {end: now, start: DateTime.subtractDuration(now, range)}
}

// A band's label: the page's name for the app when it has a row, else the unit or container the id names.
export function bandName(id: AppId, labels: Record<AppId, string>) {
	return pipe(
		labels,
		Record.get(id),
		Option.getOrElse(() =>
			pipe(
				id,
				String.replace(/^container:/u, 'container '),
				String.replaceAll(/^service:[a-z]+:(?:deslop-)?|\.service$/gu, '')
			)
		)
	)
}

// Keep sub-tenth readings instead of rounding true activity to zero.
export function roundedPercent(value: number) {
	const rounded = Number.round(value, 1)
	if (rounded === 0) return value
	return rounded
}

// An instance keeps its key through exec and reparenting. A snapshot without identity
// can only describe the whole executable, like the older stored readings.
export function processTrackUsage(rows: readonly Process[]) {
	const instances = Record.fromIterableBy(rows, row => String.String(row.pid))
	return pipe(
		rows,
		Array.groupBy(row =>
			Option.match(row.instance, {
				onNone: () => `${EXECUTABLE_TRACK_PREFIX}${row.name}`,
				onSome: key => `${INSTANCE_TRACK_PREFIX}${key}`
			})
		),
		Record.toEntries,
		Array.map(group => {
			const first = group[1][0]
			const measured = Array.flatMap(group[1], row => Option.toArray(row.cpu))
			return ProcessTrack.make({
				cpu: Option.liftPredicate(Number.sumAll(measured), () => measured.length === group[1].length),
				key: group[0],
				memory: Number.sumAll(Array.map(group[1], Struct.get('memory'))),
				name: first.name,
				parentKey: pipe(
					first.instance,
					Option.filter(() => first.pid !== first.parent),
					Option.flatMap(() => Record.get(instances, String.String(first.parent))),
					Option.flatMap(Struct.get('instance')),
					Option.map(key => `${INSTANCE_TRACK_PREFIX}${key}`)
				)
			})
		})
	)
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

function known(value: Option.Option<number>, weight: Duration.Duration) {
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
								onNone: () => known(Option.some(0), reading.coverage),
								onSome: app =>
									known(
										app.cpu,
										Option.getOrElse(app.cpuCoverage, () => reading.coverage)
									)
							})
						)
					),
					memory: weighted(
						Array.flatMap(readings, reading =>
							known(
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
			cpu: weighted(Array.flatMap(samples, sample => known(sample.cpu, sample.cpuCoverage))),
			memory: weighted(
				Array.flatMap(samples, sample =>
					known(
						Option.liftPredicate(sample.memoryUsed, () => sample.memoryTotal > 0),
						sample.memoryCoverage
					)
				)
			)
		} satisfies Usage
	}
}
