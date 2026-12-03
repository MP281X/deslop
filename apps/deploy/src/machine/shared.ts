import {Array, Boolean, DateTime, Duration, Function, Number, Option, pipe} from 'effect'

import {timeFrameDuration} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {MachineHistory, Sample} from '#metrics/contract.ts'
import {sampleSpan} from '#metrics/shared.ts'

function percent(used: number, total: number) {
	if (total <= 0) return Option.none()
	return Option.some(Number.clamp((used / total) * 100, {maximum: 100, minimum: 0}))
}

const tracks = [
	{
		coverage: (sample: Sample) => sample.cpuCoverage,
		label: 'CPU',
		symbol: 'cpu',
		value: (sample: Sample) => sample.cpu
	},
	{
		coverage: (sample: Sample) => sample.memoryCoverage,
		label: 'RAM',
		symbol: 'memorychip',
		value: (sample: Sample) => percent(sample.memoryUsed, sample.memoryTotal)
	},
	{
		coverage: (sample: Sample) => sample.storageCoverage,
		label: 'Disk',
		symbol: 'internaldrive',
		value: (sample: Sample, total: number) => Option.flatMap(sample.storageUsed, used => percent(used, total))
	}
] as const

export function machineHistory(history: MachineHistory, range: TimeFrame) {
	const end = DateTime.toEpochMillis(history.time)
	const start = end - Duration.toMillis(timeFrameDuration(range))
	const total = Number.sumAll(Array.map(history.disks, disk => disk.total))
	const series = Array.map(tracks, track => {
		const points = Array.flatMap(history.samples, (sample, index) => {
			const at = DateTime.toEpochMillis(sample.time)
			const coverage = track.coverage(sample)
			if (at <= start || at > end || !Duration.isPositive(coverage)) return []
			return pipe(
				track.value(sample, total),
				Option.map(value => ({
					at,
					from: Number.max(start, DateTime.toEpochMillis(sampleSpan(history.samples, sample, index, coverage).from)),
					value
				})),
				Option.toArray
			)
		})
		const values = Array.map(points, point => point.value)
		const low = Boolean.match(Array.isArrayEmpty(values), {
			onFalse: () => Number.min(90, Math.floor(Array.reduce(values, 100, Number.min) / 10) * 10),
			onTrue: Function.constant(0)
		})
		return {
			high: Boolean.match(Array.isArrayEmpty(values), {
				onFalse: () => Number.min(100, Number.max(low + 10, Math.ceil(Array.reduce(values, 0, Number.max) / 10) * 10)),
				onTrue: Function.constant(100)
			}),
			label: track.label,
			low,
			points,
			symbol: track.symbol
		}
	})
	return {
		end,
		latest: pipe(
			series,
			Array.map(track => Option.map(Array.last(track.points), point => point.at)),
			Array.getSomes,
			Array.reduce(start, Number.max),
			Option.liftPredicate(time => time > start),
			Option.getOrUndefined
		),
		series,
		start
	}
}

export type HistoryPlot = ReturnType<typeof machineHistory>

// Snap only within measured time. Every track then reads the same recorded instant, or has no value there.
export function scrubTime(plot: HistoryPlot, time: number) {
	const at = pipe(time, Number.clamp({maximum: plot.end, minimum: plot.start}), Number.round(0))
	return pipe(
		plot.series,
		Array.findFirst(track =>
			pipe(
				track.points,
				Array.findFirst(point => point.from < at && at <= point.at),
				Option.map(point => point.at)
			)
		),
		Option.getOrElse(() => at)
	)
}
