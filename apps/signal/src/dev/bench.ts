// Benchmark of Dev mode: map-aware Quick (~18 s) and Full de-confounded sweeps with
// land-ready settle, stop-fenced GPU timestamps, equal-stop ALL summary and per-pass breakdown.
import {Array, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {ArenaPlace} from './arena.ts'
import type {Doing} from './mates.ts'

import type {ChipBatch} from '#render/chip-clock.ts'
import {forRange, f64, larger, mostOf} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'
import {cadence} from '#stage/cadence.ts'

// Max wait for land readiness before skipping a stop (12 s) and measure window (2.5 s).
const SETTLE_MAX = 12 * HZ
export const MEASURE_STEPS = Number.round(2.5 * HZ, 0)
const NOMINAL_STOP = HZ + MEASURE_STEPS

export type BenchMode = typeof BenchMode.Type
export const BenchMode = Schema.Literals(['quick', 'full'])

export type BenchMap = typeof BenchMap.Type
export const BenchMap = Schema.Literals(['lisbon', 'arena'])

export const GpuSource = Schema.Literals(['chip', 'none', 'wall'])
const BenchPhase = Schema.Literals(['done', 'measure', 'settle'])

export type PassBreakdown = {
	readonly main: number
	readonly post: number
	readonly probes: number
	readonly reflection: number
	readonly shadow: number
}

export type SoundSummary = {
	readonly nodes: number
	readonly peakNodes: number
	readonly peakVoices: number
	readonly voices: number
}

export type PictureCost = {
	// Wall-time GPU completion fallback in ms (< 0 when unavailable).
	readonly graphics: number
	readonly sound: {readonly nodes: number; readonly voices: number}
	readonly work: number
}

export type Result = ReturnType<typeof cadence> & {
	// Pictures a second that the screen can show.
	readonly goal: number
	readonly gpuSource: typeof GpuSource.Type
	// Milliseconds of the graphics chip for the middle picture (hardware timestamps when available, else -1).
	readonly graphics: number
	readonly metres: number
	// Milliseconds from one picture to the next.
	readonly middle: number
	readonly name: string
	readonly passes: PassBreakdown
	readonly pictures: number
	readonly sound: SoundSummary
	// Milliseconds of the processor for the middle picture.
	readonly work: number
	readonly worst: number
}

export type Stage = {
	readonly doing: Exclude<typeof Doing.Type, 'walk'>
	readonly fog: number
	readonly ink: boolean
	readonly metres: number
	readonly name: string
	readonly night: number
	readonly rain: number
}

export type Course = {
	readonly ends: (results: readonly Result[]) => void
	readonly fence: () => number
	readonly isReady: () => boolean
	readonly map: BenchMap | readonly ArenaPlace[]
	readonly mode: BenchMode
	readonly prepare: (metres: number) => void
	// Four of them, however many have fallen.
	readonly refill: () => void
	readonly stage: (stage: Stage) => void
}

type Row = {
	readonly chips: number[]
	readonly gaps: number[]
	readonly graphics: number[]
	readonly main: number[]
	readonly post: number[]
	readonly probes: number[]
	readonly reflection: number[]
	readonly shadow: number[]
	readonly soundNodes: number[]
	readonly soundVoices: number[]
	tail: number
	readonly works: number[]
}

type StopOptions = {
	readonly doing?: Exclude<typeof Doing.Type, 'walk'>
	readonly fog?: number
	readonly ink?: boolean
	readonly night?: number
	readonly rain?: number
}

function stop(name: string, metres: number, options: StopOptions = {}) {
	return {
		doing: options.doing ?? 'fight',
		fog: options.fog ?? 0,
		ink: options.ink ?? false,
		metres,
		name,
		night: options.night ?? 0,
		rain: options.rain ?? 0
	} satisfies Stage
}

export function stopsFor(map: Course['map'], mode: BenchMode): readonly Stage[] {
	if (!Predicate.isString(map)) {
		const route = Array.map(map, (place, index) => stop(place.name, index))
		return mode === 'quick' ? route : [...route, stop('INK', 0, {ink: true}), stop('HOOK', 1, {doing: 'hook'})]
	}
	if (map === 'arena') {
		if (mode === 'quick') {
			return [stop('COURT', 0), stop('STAIRS', 1), stop('ARCHWAY', 3), stop('WATER', 4), stop('NIGHT', 0, {night: 1})]
		}
		return [
			stop('COURT', 0),
			stop('STAIRS', 1),
			stop('TERRACE', 2),
			stop('ARCHWAY', 3),
			stop('WATER', 4),
			stop('NIGHT', 0, {night: 1}),
			stop('RAIN', 0, {rain: 1}),
			stop('INK', 0, {ink: true}),
			stop('HOOK', 0, {doing: 'hook'})
		]
	}
	if (mode === 'quick') {
		return [
			stop('START', -2),
			stop('QUAY', 102),
			stop('WALLS', 432),
			stop('NIGHT', 102, {night: 1}),
			stop('STORM', 102, {fog: 0.4, rain: 1})
		]
	}
	return [
		stop('START', -2),
		stop('QUAY', 102),
		stop('TERRACES', 222),
		stop('WALLS', 432),
		stop('PASS', 612),
		stop('SHIP', 822),
		stop('NIGHT', 102, {night: 1}),
		stop('RAIN', 102, {rain: 1}),
		stop('INK', 102, {ink: true}),
		stop('HOOK', 102, {doing: 'hook'})
	]
}

export function topPass(passes: PassBreakdown): Option.Option<{readonly ms: number; readonly name: string}> {
	const best = Array.reduce(
		[
			['MAIN', passes.main],
			['SHAD', passes.shadow],
			['POST', passes.post],
			['REFL', passes.reflection],
			['PROB', passes.probes]
		] as const,
		{ms: -1, name: ''},
		(acc, entry) => (entry[1] > acc.ms ? {ms: entry[1], name: entry[0]} : acc)
	)
	return best.ms >= 0 ? Option.some(best) : Option.none()
}

// The value below which this share of them lies.
function shareOf(values: readonly number[], share: number) {
	if (Array.isReadonlyArrayEmpty(values)) return -1
	const sorted = Array.sort(values, Number.Order)
	return Number.round(sorted[Number.min(Number.decrement(sorted.length), Math.floor(sorted.length * share))] ?? 0, 1)
}

function meanOf(values: readonly number[]) {
	const valid = Array.filter(values, value => value >= 0)
	if (Array.isReadonlyArrayEmpty(valid)) return -1
	return Number.round(Number.sumAll(valid) / valid.length, 1)
}

function gpuResultOf(row: Row) {
	if (Array.isReadonlyArrayNonEmpty(row.chips)) {
		return {gpuSource: 'chip' as const, graphics: shareOf(row.chips, 0.5)}
	}
	if (Array.isReadonlyArrayNonEmpty(row.graphics)) {
		return {gpuSource: 'wall' as const, graphics: shareOf(row.graphics, 0.5)}
	}
	return {gpuSource: 'none' as const, graphics: -1}
}

function soundSummaryOf(row: Row) {
	if (Array.isReadonlyArrayEmpty(row.soundNodes)) {
		return {nodes: 0, peakNodes: 0, peakVoices: 0, voices: 0} satisfies SoundSummary
	}
	return {
		nodes: Number.round(shareOf(row.soundNodes, 0.5), 0),
		peakNodes: Number.round(mostOf(row.soundNodes), 0),
		peakVoices: Number.round(mostOf(row.soundVoices), 0),
		voices: Number.round(shareOf(row.soundVoices, 0.5), 0)
	} satisfies SoundSummary
}

export class Bench {
	private readonly course: Course
	private readonly stops: readonly Stage[]
	private readonly rows: readonly Row[]
	private last = -1
	private nth = 0
	private phase: typeof BenchPhase.Type = 'settle'
	private stagedStop = -1
	private settleSteps = 0
	private readySteps = 0
	private measureSteps = 0
	private measureEpoch = -1
	private totalSteps = 0

	constructor(course: Course) {
		this.course = course
		this.stops = stopsFor(course.map, course.mode)
		this.rows = Array.makeBy(this.stops.length, () => ({
			chips: [],
			gaps: [],
			graphics: [],
			main: [],
			post: [],
			probes: [],
			reflection: [],
			shadow: [],
			soundNodes: [],
			soundVoices: [],
			tail: 0,
			works: []
		}))
	}

	// From 0 to 1 across all stops.
	get share() {
		if (Array.isReadonlyArrayEmpty(this.stops)) return 1
		const inStop =
			this.phase === 'measure'
				? (HZ + this.measureSteps) / NOMINAL_STOP
				: Number.min(HZ, this.readySteps) / NOMINAL_STOP
		return Number.min(1, (this.nth + inStop) / this.stops.length)
	}

	// Frame each Lagoon stop along its authored view; keep the same sweep around it.
	private get bearing() {
		if (Predicate.isString(this.course.map)) return 0
		return this.course.map[this.stops[this.nth]?.metres ?? 0]?.spot.yaw ?? 0
	}

	get sway() {
		return this.bearing + (this.phase === 'measure' ? Math.sin((this.measureSteps / HZ) * 0.9) * 0.7 : 0)
	}

	private advanceStop() {
		this.nth += 1
		this.last = -1
		if (this.nth >= this.stops.length) {
			this.phase = 'done'
			this.finish()
		} else {
			// Immediately close the measure window so frames/GPU batches never leak into the next stop.
			this.phase = 'settle'
		}
	}

	private stepSettle(now: number) {
		this.settleSteps += 1
		if (this.course.isReady()) {
			this.readySteps += 1
			if (this.readySteps === HZ / 2) {
				const next = this.stops[Number.increment(this.nth)]
				if (Predicate.isNotUndefined(next)) this.course.prepare(next.metres)
			}
			if (this.readySteps >= HZ) {
				this.phase = 'measure'
				this.measureSteps = 0
				this.last = now
				this.measureEpoch = this.course.fence()
			}
			return
		}
		// Never measure unloaded land: skip this stop if readiness times out.
		if (this.settleSteps >= SETTLE_MAX) this.advanceStop()
	}

	// Before each step of the world.
	step(now: number) {
		if (this.phase === 'done') return
		const current = this.stops[this.nth]
		if (Predicate.isUndefined(current)) {
			this.phase = 'done'
			this.finish()
			return
		}
		if (this.stagedStop !== this.nth) {
			this.stagedStop = this.nth
			this.phase = 'settle'
			this.settleSteps = 0
			this.readySteps = 0
			this.measureSteps = 0
			this.last = -1
			this.course.stage(current)
		}
		if (this.totalSteps % (HZ / 2) === 0) this.course.refill()
		this.totalSteps += 1
		if (this.phase === 'settle') {
			this.stepSettle(now)
			return
		}
		this.measureSteps += 1
		if (this.measureSteps >= MEASURE_STEPS) {
			const row = this.rows[this.nth]
			if (Predicate.isNotUndefined(row)) row.tail = now - this.last
			this.advanceStop()
		}
	}

	// Each decoded hardware timestamp batch: only accepted when its fence epoch matches the active measure window.
	chip(batch: ChipBatch) {
		if (this.phase !== 'measure' || batch.epoch !== this.measureEpoch) return
		const row = this.rows[this.nth]
		if (Predicate.isUndefined(row)) return
		forRange(0, batch.count, i => {
			const begin = f64(batch.frame, i * 2)
			const end = f64(batch.frame, Number.increment(i * 2))
			if (begin <= 0 || end <= begin) return
			row.chips[row.chips.length] = larger(0, end - begin)
			row.shadow[row.shadow.length] = f64(batch.passes.shadow, i)
			row.probes[row.probes.length] = f64(batch.passes.probes, i)
			row.reflection[row.reflection.length] = f64(batch.passes.reflection, i)
			row.main[row.main.length] = f64(batch.passes.main, i)
			row.post[row.post.length] = f64(batch.passes.post, i)
		})
	}

	// Capture the stop on submission. A late queue callback cannot enter another
	// window, and completions in the same clock tick yield only one picture.
	submit(cost: PictureCost) {
		const row = this.rows[this.nth]
		if (this.phase !== 'measure' || Predicate.isUndefined(row)) return undefined
		if (cost.graphics >= 0) row.graphics[row.graphics.length] = cost.graphics
		row.soundNodes[row.soundNodes.length] = cost.sound.nodes
		row.soundVoices[row.soundVoices.length] = cost.sound.voices
		row.works[row.works.length] = cost.work
		return (at: number) => {
			if (this.phase !== 'measure' || row !== this.rows[this.nth] || at - this.last < 1) return
			row.gaps[row.gaps.length] = at - this.last
			this.last = at
		}
	}

	private finish() {
		// Its quickest pictures tell what the screen can do.
		const gaps = Array.flatMap(this.rows, Struct.get('gaps'))
		const fast = shareOf(gaps, 0.1)
		const goal = fast > 0 && fast < 11 ? 120 : 60
		const perStop = pipe(
			this.stops,
			Array.zip(this.rows),
			Array.map(
				pair =>
					({
						goal,
						...cadence(pair[1].gaps, [pair[1].tail]),
						...gpuResultOf(pair[1]),
						metres: pair[0].metres,
						middle: Number.max(0, shareOf(pair[1].gaps, 0.5)),
						name: pair[0].name,
						passes: {
							main: shareOf(pair[1].main, 0.5),
							post: shareOf(pair[1].post, 0.5),
							probes: shareOf(pair[1].probes, 0.5),
							reflection: shareOf(pair[1].reflection, 0.5),
							shadow: shareOf(pair[1].shadow, 0.5)
						},
						pictures: pair[1].gaps.length,
						sound: soundSummaryOf(pair[1]),
						work: Number.max(0, shareOf(pair[1].works, 0.5)),
						worst: Number.max(0, shareOf(pair[1].gaps, 0.99))
					}) satisfies Result
			)
		)

		// Equal-stop medians, but keep the worst stop’s p99 and count every gap for throughput and misses.
		const measured = Array.filter(perStop, row => row.pictures > 0 || row.slowest > 0)
		const chipStops = Array.filter(measured, row => row.gpuSource === 'chip')
		const wallStops = Array.filter(measured, row => row.gpuSource === 'wall')
		const wallSummary = Array.isReadonlyArrayNonEmpty(wallStops)
			? {gpuSource: 'wall' as const, graphics: meanOf(Array.map(wallStops, Struct.get('graphics')))}
			: {gpuSource: 'none' as const, graphics: -1}
		const summaryGpu = Array.isReadonlyArrayNonEmpty(chipStops)
			? {gpuSource: 'chip' as const, graphics: meanOf(Array.map(chipStops, Struct.get('graphics')))}
			: wallSummary
		const summarySound: SoundSummary = Array.isReadonlyArrayEmpty(measured)
			? {nodes: 0, peakNodes: 0, peakVoices: 0, voices: 0}
			: {
					nodes: pipe(
						Array.map(measured, row => row.sound.nodes),
						meanOf,
						Number.max(0),
						Number.round(0)
					),
					peakNodes: Number.round(mostOf(Array.map(measured, row => row.sound.peakNodes)), 0),
					peakVoices: Number.round(mostOf(Array.map(measured, row => row.sound.peakVoices)), 0),
					voices: pipe(
						Array.map(measured, row => row.sound.voices),
						meanOf,
						Number.max(0),
						Number.round(0)
					)
				}

		this.course.ends([
			...perStop,
			{
				goal,
				...cadence(gaps, Array.map(this.rows, Struct.get('tail'))),
				...summaryGpu,
				metres: 0,
				middle: Number.max(0, meanOf(Array.map(measured, Struct.get('middle')))),
				name: 'ALL',
				passes: {
					main: meanOf(Array.map(chipStops, row => row.passes.main)),
					post: meanOf(Array.map(chipStops, row => row.passes.post)),
					probes: meanOf(Array.map(chipStops, row => row.passes.probes)),
					reflection: meanOf(Array.map(chipStops, row => row.passes.reflection)),
					shadow: meanOf(Array.map(chipStops, row => row.passes.shadow))
				},
				pictures: Number.sumAll(Array.map(measured, Struct.get('pictures'))),
				sound: summarySound,
				work: Number.max(0, meanOf(Array.map(measured, Struct.get('work')))),
				worst: Number.max(0, mostOf(Array.map(measured, Struct.get('worst'))))
			} satisfies Result
		])
	}
}
