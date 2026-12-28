// Startup timing telemetry matching lab/light/src/load.js (`tell`) plus `runs` (the moment steering works).
import {Array, Function, Number, Option, Predicate, Result, String, Tuple, pipe} from 'effect'

const RESOURCE_RE = /\.(?:bin|css|js|wasm|webp)(?:\?|$)/u

export type ResourceTimingRow = readonly [
	name: string,
	start: number,
	connectStart: number,
	connectEnd: number,
	requestStart: number,
	responseStart: number,
	responseEnd: number,
	transferSize: number
]

export type StartRecordSnapshot = {
	readonly bytes: readonly (readonly [number, number])[]
	readonly files: readonly ResourceTimingRow[]
	readonly first: number
	readonly gpu: number
	readonly kept: boolean
	readonly load: number
	readonly marks: readonly (readonly [string, number])[]
	readonly parts: Readonly<Record<string, readonly [number, number]>>
	readonly ready: number
	readonly run: number
	readonly runs: number
}

function basename(url: string) {
	const name = pipe(
		Array.head(String.split(url, '?')),
		Option.flatMap(part => Array.last(String.split(part, '/'))),
		Option.getOrElse(Function.constant(''))
	)
	return String.isNonEmpty(name) ? String.slice(name, 0, 24) : 'page'
}

function toTimingRow(entry: PerformanceResourceTiming) {
	return Tuple.make(
		basename(entry.name),
		Number.round(entry.startTime, 0),
		Number.round(entry.connectStart, 0),
		Number.round(entry.connectEnd, 0),
		Number.round(entry.requestStart, 0),
		Number.round(entry.responseStart, 0),
		Number.round(entry.responseEnd, 0),
		Number.round(entry.transferSize, 0)
	) satisfies ResourceTimingRow
}

export function markStartPhase(label: string) {
	performance.mark(`signal:${label}`)
}

export class StartTracker {
	private readonly byteSteps: (readonly [number, number])[] = Array.empty()
	private firstMs = 0
	private gpuMs = 0
	private loadMs = 0
	private readonly partTimes: Record<string, readonly [number, number]> = {}
	private readyMs = 0
	private runsMs = 0

	noteGpu() {
		if (this.gpuMs === 0) this.gpuMs = Number.round(performance.now(), 0)
	}

	notePart(name: string, workMs: number) {
		this.partTimes[name] = Tuple.make(Number.round(performance.now(), 0), Number.round(workMs, 0))
	}

	noteBytes(bytes: number) {
		const t = Number.round(performance.now(), 0)
		const last = Option.getOrUndefined(Array.last(this.byteSteps))
		if (this.byteSteps.length < 128 && (Predicate.isUndefined(last) || t - last[0] > 90)) {
			this.byteSteps[this.byteSteps.length] = Tuple.make(t, bytes)
		}
	}

	noteLoad() {
		if (this.loadMs === 0) this.loadMs = Number.round(performance.now(), 0)
	}

	noteFirst() {
		if (this.firstMs === 0) this.firstMs = Number.round(performance.now(), 0)
	}

	noteRuns() {
		if (this.runsMs === 0) this.runsMs = Number.round(performance.now(), 0)
	}

	noteReady() {
		if (this.readyMs === 0) this.readyMs = Number.round(performance.now(), 0)
	}

	snapshot() {
		const nav = Array.findFirst(
			performance.getEntriesByType('navigation'),
			(entry): entry is PerformanceNavigationTiming => entry instanceof PerformanceNavigationTiming
		)
		const resources = pipe(
			performance.getEntriesByType('resource'),
			Array.filterMap(entry =>
				entry instanceof PerformanceResourceTiming && Option.isSome(String.match(entry.name, RESOURCE_RE))
					? Result.succeed(toTimingRow(entry))
					: Result.failVoid
			),
			Array.take(16)
		)
		const files: readonly ResourceTimingRow[] = [
			...Option.match(nav, {onNone: () => [], onSome: entry => [toTimingRow(entry)]}),
			...resources
		]
		const marks = Array.filterMap(performance.getEntriesByType('mark'), entry =>
			String.startsWith(entry.name, 'signal:')
				? Result.succeed(Tuple.make(String.slice(entry.name, 7, 39), Number.round(entry.startTime, 0)))
				: Result.failVoid
		)
		return {
			bytes: [...this.byteSteps],
			files,
			first: this.firstMs,
			gpu: this.gpuMs,
			kept:
				Predicate.hasProperty(navigator, 'serviceWorker') && Predicate.isNotNull(navigator.serviceWorker.controller),
			load: this.loadMs,
			marks: Array.take(marks, 32),
			parts: {...this.partTimes},
			ready: this.readyMs,
			run: Number.round(performance.timeOrigin, 0),
			runs: this.runsMs
		} satisfies StartRecordSnapshot
	}
}
