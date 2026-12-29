// Sweep the authored views and send cuts through the same input lane as a thumb.
import {Array, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {ChipBatch} from '#render/chip-clock.ts'
import type {LandPlace} from '#rules/land.ts'
import {forRange, f64, larger, mostOf} from '#rules/math.ts'
import {ActorInput, Word} from '#rules/wire.ts'
import {cadence} from '#stage/cadence.ts'

const SETTLE = 1000
const MEASURE = 2500
export type BenchMode = typeof BenchMode.Type
export const BenchMode = Schema.Literals(['quick', 'full'])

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

export type Course = {
	readonly ends: (results: readonly Result[]) => void
	readonly fence: () => number
	readonly mode: BenchMode
	readonly places: readonly LandPlace[]
	readonly visit: (index: number) => void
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
	private readonly stops: readonly LandPlace[]
	private readonly command = new ActorInput()
	private started = -1
	private elapsed = 0
	private cut = -1
	private readonly rows: readonly Row[]
	private last = -1
	private nth = 0
	private phase: typeof BenchPhase.Type = 'settle'
	private measureEpoch = -1

	constructor(course: Course) {
		this.course = course
		this.stops = course.mode === 'quick' ? Array.take(course.places, 2) : course.places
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

	get share() {
		const time = this.phase === 'measure' ? SETTLE + this.elapsed : this.elapsed
		return Number.min(1, (this.nth + time / (SETTLE + MEASURE)) / this.stops.length)
	}
	get sway() {
		return (
			(this.stops[this.nth]?.spot.yaw ?? 0) + (this.phase === 'measure' ? Math.sin(this.elapsed * 0.0009) * 0.7 : 0)
		)
	}
	input() {
		this.command.clear()
		const swing = Math.floor(this.elapsed / 750)
		if (this.phase === 'measure' && swing !== this.cut) {
			this.cut = swing
			this.command.word = Word.Cut
			this.command.way = this.sway
		}
		return this.command
	}
	// The route runs on elapsed time, not frames rendered or prediction replays.
	step(now: number) {
		if (this.phase === 'done') return
		if (this.started < 0) {
			this.started = now
			this.course.visit(this.nth)
		}
		this.elapsed = now - this.started
		if (this.phase === 'settle') {
			if (this.elapsed < SETTLE) return
			this.phase = 'measure'
			this.cut = -1
			this.elapsed = 0
			this.started = now
			this.last = now
			this.measureEpoch = this.course.fence()
			return
		}
		if (this.elapsed < MEASURE) return
		const row = this.rows[this.nth]
		if (Predicate.isNotUndefined(row)) row.tail = now - this.last
		this.nth += 1
		this.elapsed = 0
		this.started = -1
		if (this.nth === this.stops.length) {
			this.phase = 'done'
			this.finish()
		} else {
			this.phase = 'settle'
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
