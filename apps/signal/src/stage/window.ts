// Ten seconds of play: every picture that ended in them, what each cost, and the few that stand for the worst.
// A picture counts once its graphics work has ended, not when the browser asks for it: Safari asks 120 times a second
// however far behind the graphics chip is.
import {Array, MutableRef, Number, Record, Schema, String, Tuple, pipe} from 'effect'

import {BUDGET, Samples, cadence, passStats} from './cadence.ts'
import type {PassStats} from './cadence.ts'
import type {ChipLoad, Handed, Yardstick} from './load.ts'
import type {Attributes, Spans} from './spans.ts'
import {NO_STEPS, STEPS, stepAttributes} from './steps.ts'
import type {Picture} from './steps.ts'

import {GPU_PASSES, eachPass} from '#render/chip-clock.ts'
import type {ChipBatch, GpuPass} from '#render/chip-clock.ts'
import {f64, forRange, larger} from '#rules/math.ts'

// What a window counts of the play itself.
const DEEDS = {
	dashes: 0,
	'gate.retries': 0,
	'gate.waits': 0,
	grapples: 0,
	parries: 0,
	reclaims: 0,
	reconnects: 0,
	rollbacks: 0
}
const TOTALS = {
	asked: 0,
	busy: 0,
	clothMost: 0,
	cloths: 0,
	// The most pictures that waited at once.
	crowded: 0,
	received: 0,
	replayMost: 0,
	replays: 0,
	seen: 0,
	simMost: 0,
	sims: 0,
	// The longest a touch was on its way to the page: the phone may keep one back at the edge of its screen.
	slowestTouch: 0,
	time: 0,
	waitsTold: 0
}

// Short enough to see a stretch of road or one fight, and long enough for its worst 1 % to be a dozen pictures.
const LASTS = 10_000
// Between two pictures it is no picture any more: the page was away.
const PAUSE = 2000
// Pictures and waits a window tells one by one.
export const TOLD = 3
// Longer than this misses a picture at 120 a second; twice as long is told on its own.
export const LATE = 12.5
export type Deed = typeof Deed.Type
const Deed = Schema.Literals(Record.keys(DEEDS))

export type Slow = {
	readonly at: number
	readonly during: string
	readonly gap: number
	readonly graphics: number
	readonly pictured: Attributes
	readonly steps: Float64Array
	readonly waiting: number
}

export function passAttributes(passes: Readonly<Record<GpuPass, PassStats>>): Attributes {
	return Record.fromEntries(
		Array.flatMap(GPU_PASSES, name =>
			Array.map(Record.toEntries(passes[name]), entry => Tuple.make(`gpu.${name}.${entry[0]}`, entry[1]))
		)
	)
}

function tellSlow(spans: Spans, slow: Slow) {
	const longest = Array.reduce(STEPS, 0, (most, _, step) =>
		f64(slow.steps, step) > f64(slow.steps, most) ? step : most
	)
	const work = Number.sumAll(slow.steps)
	const span = spans.tell('Play.slow', {
		attributes: {
			...slow.pictured,
			// Whether the processor or the graphics chip held it up. The longest step alone would blame an innocent one.
			bound: 2 * work > slow.gap ? 'work' : 'graphics',
			play: spans.play,
			step: String.toLowerCase(STEPS[longest] ?? ''),
			'step.ms': Number.round(f64(slow.steps, longest), 2),
			work: Number.round(work, 2)
		},
		from: slow.at,
		ms: slow.gap
	})
	spans.tellSteps(span, slow.at, step => f64(slow.steps, step))
	spans.say(span, `Play ${spans.play}: a slow picture`, {
		after: Number.round(slow.gap, 2),
		during: slow.during,
		graphics: Number.round(slow.graphics, 2),
		waiting: slow.waiting,
		...stepAttributes(slow.steps)
	})
}

export class Window {
	deeds = {...DEEDS}
	totals = {...TOTALS}
	private opened = 0
	// The refresh before this one, 0 after a pause.
	private last = 0
	// When the chip ended its last picture, by its own clock.
	private left = 0
	private slow: readonly Slow[] = []
	private readonly gaps = new Samples()
	private readonly works = new Samples()
	private readonly delays = new Samples()
	private readonly fingers = new Samples()
	// By the chip's own clock: how long it had each picture, end-to-end cadence, and per-pass durations.
	private readonly chips = new Samples()
	private readonly steady = new Samples()
	private readonly passes = eachPass(() => new Samples())
	private readonly sums = new Float64Array(STEPS.length)
	private readonly peaks = new Float64Array(STEPS.length)
	private readonly load: ChipLoad
	private readonly yardstick: Yardstick

	constructor(load: ChipLoad, yardstick: Yardstick) {
		this.load = load
		this.yardstick = yardstick
	}

	clear() {
		this.opened = performance.now()
		this.deeds = {...DEEDS}
		this.totals = {...TOTALS, crowded: this.load.waiting}
		this.slow = []
		this.sums.set(NO_STEPS)
		this.peaks.set(NO_STEPS)
		this.yardstick.clear()
		for (const row of [this.gaps, this.works, this.delays, this.fingers, this.chips, this.steady]) row.clear()
		for (const name of GPU_PASSES) this.passes[name].clear()
	}

	// No picture is due until the next one is made.
	pauses() {
		this.last = 0
	}

	get isEmpty() {
		return this.totals.asked === 0
	}

	// The refresh is over, with a picture made or none. Whether the window is, too.
	ends(picture: Picture) {
		if (this.last > 0) this.counts(picture)
		this.last = picture.begun
		return picture.begun - this.opened >= LASTS
	}

	private counts(picture: Picture) {
		if (picture.drawn) this.works.add(picture.work)
		this.totals.asked += 1
		this.totals.time += picture.begun - this.last
		if (this.load.shown) this.totals.seen += 1
		forRange(0, STEPS.length, step => {
			const ms = f64(picture.steps, step)
			this.sums[step] = f64(this.sums, step) + ms
			this.peaks[step] = larger(f64(this.peaks, step), ms)
		})
	}

	touches(ms: number) {
		this.totals.slowestTouch = larger(this.totals.slowestTouch, ms)
	}

	// Substeps of the fight, what was played again for the server, and the cloth's.
	steps(counts: {readonly cloth: number; readonly replays: number; readonly sim: number}) {
		this.totals.sims += counts.sim
		this.totals.simMost = larger(this.totals.simMost, counts.sim)
		this.totals.replays += counts.replays
		this.totals.replayMost = larger(this.totals.replayMost, counts.replays)
		this.totals.cloths += counts.cloth
		this.totals.clothMost = larger(this.totals.clothMost, counts.cloth)
	}

	// The graphics chip is done with a picture, as its load says.
	finishes(picture: Handed) {
		this.totals.busy += this.load.cost
		this.delays.add(this.load.finished - picture.at)
		// The eye sees one of two that end together.
		if (this.load.gap >= 1) this.gaps.add(this.load.gap)
		if (picture.finger > 0) this.fingers.add(this.load.finished - picture.finger)
	}

	// Whether the picture that just ended is one to tell on its own.
	get isSlow() {
		return (
			this.load.gap >= 2 * LATE && (this.slow.length < TOLD || Array.some(this.slow, one => one.gap < this.load.gap))
		)
	}

	keeps(late: Slow) {
		this.slow = pipe(
			this.slow,
			Array.append(late),
			Array.sortWith(one => -one.gap, Number.Order),
			Array.take(TOLD)
		)
	}

	// By the chip's own clock, per-frame and per-pass hardware timestamps. A pause is not a picture.
	// Milliseconds of a picture in the middle, under 0 without any.
	chip(batch: ChipBatch) {
		const total = {count: 0, ms: 0}
		forRange(0, batch.count, nth => {
			const start = f64(batch.frame, nth * 2)
			const end = f64(batch.frame, Number.increment(nth * 2))
			const gap = end - this.left
			if (gap > 0 && gap < PAUSE) {
				const ms = end - larger(start, this.left)
				this.chips.add(ms)
				this.steady.add(gap)
				for (const name of GPU_PASSES) this.told(name, f64(batch.passes[name], nth))
				total.count += 1
				total.ms += ms
			}
			if (end > 0) this.left = end
		})
		return total.count > 0 ? Number.round(total.ms / total.count, 2) : -1
	}

	private told(name: GpuPass, ms: number) {
		if (ms >= 0) this.passes[name].add(ms)
	}

	// `played` is when the play began; `more` is what the play knows of itself.
	tell(spans: Spans, played: number, more: Attributes) {
		const works = this.works.spread()
		const gaps = this.gaps.spread()
		const passes = eachPass(name => passStats(this.passes[name].values))
		const second = larger(1, this.totals.time) / 1000
		const rate = Number.round(this.totals.seen / second, 1)
		// Told once, on the span and not on its log: a page that is left may send 64 KB in all, and two windows have to fit.
		const attributes = {
			...more,
			...passAttributes(passes),
			...this.chipAttributes,
			...this.pictureAttributes,
			...this.workAttributes,
			...this.deeds,
			...this.yardstick.attributes,
			asked: Number.round(this.totals.asked / second, 1),
			minute: Math.floor((this.opened - played) / 60_000),
			pictures: this.totals.seen,
			play: spans.play,
			rate
		}
		spans.say(
			spans.tell('Play.picture', {attributes, from: this.opened, ms: gaps.middle}),
			`Play ${spans.play}: ${rate} pictures a second`
		)
		spans.tell('Play.pictureWorst', {from: this.opened, ms: gaps.worst})
		spans.tellSteps(
			spans.tell('Play.work', {from: this.opened, ms: works.middle}),
			this.opened,
			step => f64(this.sums, step) / this.totals.asked
		)
		spans.tell('Play.workWorst', {from: this.opened, ms: works.worst})
		if (this.chips.size > 0) this.tellPasses(spans, passes)
		for (const slow of this.slow) tellSlow(spans, slow)
	}

	private get chipAttributes() {
		const chips = this.chips.spread()
		const steady = this.steady.spread()
		return {
			'chip.late': this.steady.over(LATE),
			'chip.mean': this.chips.mean,
			'chip.middle': chips.middle,
			'chip.steady': steady.middle,
			'chip.steadyMean': this.steady.mean,
			'chip.steadyWorst1': steady.worst,
			'chip.worst1': chips.worst,
			'gpu.overBudget120': this.chips.size > 0 ? this.chips.over(BUDGET) : -1
		}
	}

	private get pictureAttributes() {
		const delays = this.delays.spread()
		const fingers = this.fingers.spread()
		const gaps = this.gaps.spread()
		const completed = cadence(this.gaps.values)
		return {
			'finger.arrives': Number.round(this.totals.slowestTouch, 2),
			'finger.middle': fingers.middle,
			'finger.worst1': fingers.worst,
			graphics: this.delays.size > 0 ? Number.round(this.totals.busy / this.delays.size, 2) : -1,
			'handed.middle': delays.middle,
			'handed.worst1': delays.worst,
			held: this.totals.asked - this.works.size,
			late: this.gaps.over(LATE),
			'picture.middle': gaps.middle,
			'picture.missed120': completed.missed120,
			'picture.overBudget120': completed.overBudget120,
			'picture.slowest': gaps.last,
			'picture.worst1': gaps.worst,
			waiting: this.totals.crowded
		}
	}

	private get workAttributes() {
		const works = this.works.spread()
		return {
			'cloth.substeps.max': this.totals.clothMost,
			'cloth.substeps.mean': Number.round(this.totals.cloths / this.totals.asked, 2),
			'receive.mean': Number.round(this.totals.received / this.totals.asked, 2),
			'sim.replays.max': this.totals.replayMost,
			'sim.replays.mean': Number.round(this.totals.replays / this.totals.asked, 2),
			'sim.substeps.max': this.totals.simMost,
			'sim.substeps.mean': Number.round(this.totals.sims / this.totals.asked, 2),
			...stepAttributes(this.sums, this.totals.asked),
			...Record.mapKeys(stepAttributes(this.peaks), name => `${name}.max`),
			'work.middle': works.middle,
			'work.slowest': works.last,
			'work.worst1': works.worst
		}
	}

	private tellPasses(spans: Spans, passes: Readonly<Record<GpuPass, PassStats>>) {
		const parent = spans.tell('Play.gpu', {
			attributes: {count: this.chips.size, play: spans.play},
			from: this.opened,
			ms: this.chips.mean
		})
		const at = MutableRef.make(this.opened)
		for (const name of GPU_PASSES) {
			const ms = larger(0, passes[name].mean)
			spans.tell(`Play.gpu.${name}`, {
				attributes: {count: passes[name].count, target: name},
				from: at.current,
				ms,
				parent
			})
			at.current += ms
		}
	}
}
