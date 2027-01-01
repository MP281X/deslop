// Sweep the authored views and send cuts through the same input lane as a thumb.
import {Array, Number, Option, Predicate, Record, Schema, Struct, Tuple, pipe} from 'effect'

import {GPU_PASSES, eachPass} from '#render/chip-clock.ts'
import type {ChipBatch, GpuPass} from '#render/chip-clock.ts'
import type {LandPlace} from '#rules/land.ts'
import {forRange, f64, larger, mostOf} from '#rules/math.ts'
import {ActorInput, Word} from '#rules/wire.ts'
import {BUDGET, cadence, spread} from '#stage/cadence.ts'
import type {Spread} from '#stage/cadence.ts'

const SETTLE = 1000
const MEASURE = 2500
export const PASS_WORDS: Readonly<Record<GpuPass, string>> = {
	bloom: 'BLOOM',
	cull: 'CULL',
	gather: 'GATHR',
	glimpse: 'GLIMP',
	impression: 'PRINT',
	late: 'LATE',
	light: 'LIGHT',
	movingShadow: 'MOVE',
	pyramid: 'HI-Z',
	reflection: 'REFL',
	scene: 'SCENE',
	skin: 'SKIN',
	soil: 'SOIL',
	staticShadow: 'SHADE'
}

const BenchPhase = Schema.Literals(['done', 'measure', 'settle'])

export type PassBreakdown = Readonly<Record<GpuPass, Spread>>

export type PictureCost = {
	// What this picture asked of the graphics chip and of the sound, and the steps of the processor.
	readonly figures: Readonly<Record<string, number>>
	// Wall-time GPU completion fallback in ms (< 0 when unavailable).
	readonly graphics: number
	// Megabytes the graphics chip holds, by what they are for.
	readonly memory: Readonly<Record<string, number>>
	readonly work: number
}

export type Result = ReturnType<typeof resultOf>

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
	memory: Readonly<Record<string, number>>
	readonly name: string
	readonly passes: Readonly<Record<GpuPass, number[]>>
	tail: number
	readonly walls: number[]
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

// Every stop counts the same, however many pictures it had. Under 0 without any.
function middleOf(rows: readonly Row[], of: (row: Row) => readonly number[]) {
	const middles = Array.map(rows, row => spread(of(row)).p50)
	return spread(Array.filter(middles, ms => ms >= 0)).mean
}

// What one stop showed, or all of them together.
function resultOf(name: string, rows: readonly Row[]) {
	const gaps = Array.flatMap(rows, Struct.get('gaps'))
	const chips = Array.flatMap(rows, Struct.get('chips'))
	// The middle and the worst picture of each figure, and the memory held at the end.
	const figures: Readonly<Record<string, number>> = {
		...Record.fromEntries(
			Array.flatMap(Array.dedupe(Array.flatMap(rows, row => Record.keys(row.figures))), kind => {
				const told = spread(Array.flatMap(rows, row => row.figures[kind] ?? []))
				return [Tuple.make(`${kind}.p50`, told.p50), Tuple.make(`${kind}.p99`, told.p99)]
			})
		),
		...Option.getOrUndefined(Array.last(rows))?.memory
	}
	const chip = middleOf(rows, Struct.get('chips'))
	return {
		...cadence(gaps, Array.map(rows, Struct.get('tail'))),
		figures,
		// Pictures the graphics chip needed more than 8.33 ms for.
		gpuOver: chip < 0 ? -1 : Array.countBy(chips, ms => ms > BUDGET),
		gpuSource: chip < 0 ? ('wall' as const) : ('chip' as const),
		// Milliseconds of the graphics chip for the middle picture, by its own clock where it has one.
		graphics: chip < 0 ? middleOf(rows, Struct.get('walls')) : chip,
		// Milliseconds from one picture to the next.
		middle: middleOf(rows, Struct.get('gaps')),
		name,
		passes: eachPass(pass => spread(Array.flatMap(rows, row => row.passes[pass]))),
		pictures: gaps.length,
		// Milliseconds of the processor for the middle picture.
		work: middleOf(rows, Struct.get('works')),
		// Of the stop where they are worst.
		worst: mostOf(Array.map(rows, row => spread(row.gaps).p99))
	}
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
		this.rows = Array.map(this.stops, stop => ({
			chips: [],
			figures: {},
			gaps: [],
			memory: {},
			name: stop.name,
			passes: eachPass(() => Array.empty<number>()),
			tail: 0,
			walls: [],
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
			this.course.ends([...Array.map(this.rows, stop => resultOf(stop.name, [stop])), resultOf('ALL', this.rows)])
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
		if (cost.graphics >= 0) row.walls[row.walls.length] = cost.graphics
		row.works[row.works.length] = cost.work
		return (at: number) => {
			if (this.phase !== 'measure' || row !== this.rows[this.nth] || at - this.last < 1) return
			row.gaps[row.gaps.length] = at - this.last
			this.last = at
		}
	}
}
