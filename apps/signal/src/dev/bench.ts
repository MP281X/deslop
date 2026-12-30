// Sweep the authored views and send cuts through the same input lane as a thumb.
import {Array, Number, Option, Predicate, Record, Schema, Struct, Tuple, pipe} from 'effect'

import {GPU_PASSES, eachPass} from '#render/chip-clock.ts'
import type {ChipBatch, GpuPass} from '#render/chip-clock.ts'
import type {LandPlace} from '#rules/land.ts'
import {forRange, f64, larger, mostOf} from '#rules/math.ts'
import {ActorInput, Word} from '#rules/wire.ts'
import {BUDGET, cadence} from '#stage/cadence.ts'
import {passStats} from '#stage/watch.ts'
import type {PassStats} from '#stage/watch.ts'

const SETTLE = 1000
const MEASURE = 2500
export const PASS_WORDS: Readonly<Record<GpuPass, string>> = {
	bloom: 'BLOOM',
	cull: 'CULL',
	impression: 'PRINT',
	late: 'LATE',
	light: 'LIGHT',
	movingShadow: 'MOVE',
	pyramid: 'HI-Z',
	reflection: 'REFL',
	scene: 'SCENE',
	skin: 'SKIN',
	staticShadow: 'SHADE'
}

export const GpuSource = Schema.Literals(['chip', 'none', 'wall'])
const BenchPhase = Schema.Literals(['done', 'measure', 'settle'])

export type PassBreakdown = Readonly<Record<GpuPass, PassStats>>

export type SoundSummary = {
	readonly nodes: number
	readonly peakNodes: number
	readonly peakVoices: number
	readonly voices: number
}

export type PictureCost = {
	// What this picture asked of the graphics chip, and the steps of the processor.
	readonly figures: Readonly<Record<string, number>>
	// Wall-time GPU completion fallback in ms (< 0 when unavailable).
	readonly graphics: number
	// Megabytes the graphics chip holds, by what they are for.
	readonly memory: Readonly<Record<string, number>>
	readonly sound: {readonly nodes: number; readonly voices: number}
	readonly work: number
}

export type Result = ReturnType<typeof cadence> & {
	// The middle and the worst picture of each figure, and the memory held at the end.
	readonly figures: Readonly<Record<string, number>>
	// Pictures a second that the screen can show.
	readonly goal: number
	// Pictures the graphics chip needed more than 8.33 ms for.
	readonly gpuOver: number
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
	readonly places: readonly LandPlace[]
	readonly visit: (index: number) => void
}
type Row = {
	readonly chips: number[]
	readonly figures: Record<string, number[]>
	readonly gaps: number[]
	readonly graphics: number[]
	memory: Readonly<Record<string, number>>
	readonly passes: Readonly<Record<GpuPass, number[]>>
	readonly soundNodes: number[]
	readonly soundVoices: number[]
	tail: number
	readonly works: number[]
}

// The pass that cost a stop the most in all, by its middle picture. A shadow redrawn once does not lead.
export function topPass(passes: PassBreakdown): Option.Option<{readonly ms: number; readonly name: string}> {
	return pipe(
		GPU_PASSES,
		Array.filter(name => passes[name].count > 0),
		Array.reduce(Option.none<GpuPass>(), (most, name) =>
			Option.exists(most, one => passes[one].mean * passes[one].count >= passes[name].mean * passes[name].count)
				? most
				: Option.some(name)
		),
		Option.map(name => ({ms: passes[name].p50, name: PASS_WORDS[name]}))
	)
}

// The value below which this share of them lies.
function shareOf(values: readonly number[], share: number, precision = 1) {
	if (Array.isReadonlyArrayEmpty(values)) return -1
	const sorted = Array.sort(values, Number.Order)
	return Number.round(
		sorted[Number.min(Number.decrement(sorted.length), Math.floor(sorted.length * share))] ?? 0,
		precision
	)
}

function passesOf(rows: readonly Row[]) {
	return eachPass(name => passStats(Float64Array.from(Array.flatMap(rows, row => row.passes[name]))))
}

function figuresOf(rows: readonly Row[]) {
	return pipe(
		Array.flatMap(rows, row => Record.keys(row.figures)),
		Array.dedupe,
		Array.flatMap(name => {
			const values = Array.flatMap(rows, row => row.figures[name] ?? [])
			return [Tuple.make(`${name}.p50`, shareOf(values, 0.5, 2)), Tuple.make(`${name}.p99`, shareOf(values, 0.99, 2))]
		}),
		Record.fromEntries
	)
}

function overOf(rows: readonly Row[]) {
	if (Array.every(rows, row => Array.isReadonlyArrayEmpty(row.chips))) return -1
	return Number.sumAll(Array.map(rows, row => Array.countBy(row.chips, ms => ms > BUDGET)))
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
		this.stops = course.places
		this.rows = Array.makeBy(this.stops.length, () => ({
			chips: [],
			figures: {},
			gaps: [],
			graphics: [],
			memory: {},
			passes: eachPass(() => Array.empty<number>()),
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
			for (const name of GPU_PASSES) {
				const ms = f64(batch.passes[name], i)
				const kept = row.passes[name]
				if (ms >= 0) kept[kept.length] = ms
			}
		})
	}

	// Capture the stop on submission. A late queue callback cannot enter another
	// window, and completions in the same clock tick yield only one picture.
	submit(cost: PictureCost) {
		const row = this.rows[this.nth]
		if (this.phase !== 'measure' || Predicate.isUndefined(row)) return undefined
		for (const entry of Record.toEntries(cost.figures)) {
			const kept = row.figures[entry[0]] ?? []
			kept[kept.length] = entry[1]
			row.figures[entry[0]] = kept
		}
		row.memory = cost.memory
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
						figures: {...figuresOf([pair[1]]), ...pair[1].memory},
						gpuOver: overOf([pair[1]]),
						middle: Number.max(0, shareOf(pair[1].gaps, 0.5)),
						name: pair[0].name,
						passes: passesOf([pair[1]]),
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
				figures: {...figuresOf(this.rows), ...Option.getOrUndefined(Array.last(this.rows))?.memory},
				gpuOver: overOf(this.rows),
				middle: Number.max(0, meanOf(Array.map(measured, Struct.get('middle')))),
				name: 'ALL',
				passes: passesOf(this.rows),
				pictures: Number.sumAll(Array.map(measured, Struct.get('pictures'))),
				sound: summarySound,
				work: Number.max(0, meanOf(Array.map(measured, Struct.get('work')))),
				worst: Number.max(0, mostOf(Array.map(measured, Struct.get('worst'))))
			} satisfies Result
		])
	}
}
