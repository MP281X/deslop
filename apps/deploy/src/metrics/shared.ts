import {Array, DateTime, Duration, Number, Option, Record, String, Struct, Tuple, pipe} from 'effect'

import {memoryOf} from '@deslop/components/format'

import type {AppSample, Sample} from './contract.ts'

import type {AppId} from '#inventory/contract.ts'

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

// Bytes in decimal units, as Apple's platforms count them: MB under a gigabyte, GB from one.
export function bytesLabel(bytes: number) {
	return memoryOf(bytes / 1e6)
}

// A reading over the range: CPU in percent of the machine, memory in bytes; none where the range read nothing.
export type Usage = {readonly cpu: Option.Option<number>; readonly memory: Option.Option<number>}

// Each reading counts for as long as it was measured, so an hour the sampler was down weighs nothing.
export function mean<Point extends Pick<Sample, 'measured'>>(
	points: readonly Point[],
	read: (point: Point) => Option.Option<number>
) {
	const sum = Array.reduce(points, {total: 0, weight: 0}, (known, point) =>
		Option.match(read(point), {
			onNone: () => known,
			onSome: value => {
				const weight = Duration.toMillis(point.measured)
				return {total: known.total + value * weight, weight: known.weight + weight}
			}
		})
	)
	return Option.liftPredicate(sum.total / sum.weight, () => sum.weight > 0)
}

// Every app's mean CPU and memory over the samples that measured apps. One a measured sample doesn't hold used nothing then; one just started has no CPU yet.
export function appMeans(samples: readonly Sample[]) {
	const measured = Array.flatMap(samples, sample =>
		pipe(
			sample.apps,
			Option.map(apps => ({apps: Record.fromIterableBy(apps, Struct.get('id')), measured: sample.measured})),
			Option.toArray
		)
	)
	return pipe(
		measured,
		Array.flatMap(point => Record.keys(point.apps)),
		Array.dedupe,
		Array.map(id => {
			function use(read: (app: AppSample) => Option.Option<number>) {
				return mean(measured, point =>
					pipe(point.apps, Record.get(id), Option.match({onNone: () => Option.some(0), onSome: read}))
				)
			}
			return Tuple.make(id, {cpu: use(Struct.get('cpu')), memory: use(app => Option.some(app.memory))} satisfies Usage)
		})
	)
}

// The machine's and every app's mean CPU and memory over the samples of a range, which is what the list's columns say.
export function meansOf(samples: readonly Sample[]) {
	return {
		apps: Record.fromEntries(appMeans(samples)),
		machine: {
			cpu: mean(samples, Struct.get('cpu')),
			memory: mean(samples, sample => Option.liftPredicate(sample.memoryUsed, () => sample.memoryTotal > 0))
		} satisfies Usage
	}
}
