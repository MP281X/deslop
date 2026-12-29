// What a play costs its phone, told to Scope while it lasts: how it opened, then every ten seconds the middle and the
// worst pictures, their CPU steps, per-pass GPU durations, substep/replay counts, memory, thermal drift and stall causes.
// A picture counts once its graphics work has ended, not when the browser asks for it: Safari asks 120 times a second
// however far behind the graphics chip is.
import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	FiberSet,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Random,
	Record,
	String,
	pipe
} from 'effect'
import type {Cause, Tracer} from 'effect'

import {cadence} from './cadence.ts'

import type {Result} from '#dev/bench.ts'
import type {ChipBatch} from '#render/chip-clock.ts'
import {f64, forRange, larger} from '#rules/math.ts'

// Short enough to see a stretch of road or one fight, and long enough for its worst 1 % to be a dozen pictures.
const WINDOW = 10_000
// At 240 pictures a second no window is longer.
const PICTURES = 2560
// Pictures a window tells one by one.
const TOLD = 3
// Longer than this misses a picture at 120 a second; twice as long is told on its own.
const LATE = 12.5
// Faults told per page: one that comes back with every picture says nothing new.
const FAULTS = 5
// Between two pictures it is no picture any more: the page was away.
const PAUSE = 2000
// The graphics chip works on one picture while the next one waits. Safari would line up ten, and the finger is that far behind.
const LINED = 2
// A chip that says nothing for this long gets every picture again until it answers.
const MUTE = 1000
// A first opening brings at least this much; a later one finds it in the browser.
const FIRST_BYTES = 200_000
const MEASURE = 'signal:'
// An opening still under way by now is told too: one that never ends would otherwise say nothing until the page is left.
const WAITED = Duration.seconds(15)
// The same small sum once a second, about 0.3 ms: when it takes longer, the machine got slower and not the game.
const SUM = 200_000

export const Step = {
	Camera: 0,
	Draw: 1,
	Effects: 2,
	Events: 3,
	Figures: 4,
	Input: 5,
	Land: 6,
	Menu: 7,
	Replay: 8,
	Simulation: 9,
	Sound: 10
} as const
const STEPS = Record.keys(Step)
const NOTHING = new Float64Array(STEPS.length)

export type Attributes = Readonly<Record<string, boolean | number | string>>
type Slow = {
	readonly at: number
	readonly during: string
	readonly gap: number
	readonly graphics: number
	readonly steps: Float64Array
	readonly waiting: number
}
type CompileRecord = {readonly at: number; readonly count: number; readonly group: string; readonly ms: number}
// A picture handed to the graphics chip, and the first touch it answers: 0 is none.
export type Handed = {readonly at: number; readonly finger: number; readonly nth: number}

function sortedOf(values: Float64Array, n: number) {
	const sorted = pipe(values, Array.take(n), Array.sort(Number.Order))
	function at(index: number) {
		return Number.round(sorted[index] ?? -1, 2)
	}
	return {last: at(Number.decrement(n)), middle: at(Math.floor(n / 2)), worst: at(Math.floor(n * 0.99))}
}

function meanOf(values: Float64Array, n: number) {
	return n > 0 ? Number.round(Number.sumAll(Array.take(values, n)) / n, 2) : -1
}

// Times one part of the opening, in the browser's own timeline too.
export function timed(name: string, start: number) {
	performance.measure(`${MEASURE}${name}`, {end: performance.now(), start})
}

export class Watch {
	// When the first picture was there, since the page was asked for.
	first = 0
	// Wall-time completion EMA (ms), fallback when timestamp-query is absent. Under 0 while nobody knows.
	graphics = -1
	// Most recent hardware GPU batch mean duration (ms). Under 0 when timestamp-query is absent or not yet received.
	chipCost = -1
	// Thermal yardstick drift relative to initial settled baseline (1.0 = no drift).
	yardstickDrift = 1
	// A picture ended since the last one was begun. Two that end between two refreshes are one for the eye.
	shown = false
	private fresh = false
	private scene: (window: {readonly ends: boolean}) => Attributes = Record.empty
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly tracer: Tracer.Tracer
	private readonly clock: Clock.Clock
	// Tells one play from another, and nobody from anybody.
	private readonly play: string
	private phase = {at: 0, name: 'page'}
	private phases: readonly {readonly at: number; readonly end: number; readonly name: string}[] = []
	private compiles: readonly CompileRecord[] = []
	private gateReason = 'none'
	private gateStartedAt = 0
	private gateMs: Record<string, number> = {}
	private lobbyRetries = 0
	private faults = 0
	private ready = 0
	// Graphics programs built, when the last one was, and the longest wait for one.
	private programs = {at: 0, built: 0, silence: 0}
	// The opening ended without a play.
	private over = false

	private readonly gaps = new Float64Array(PICTURES)
	private readonly works = new Float64Array(PICTURES)
	private readonly delays = new Float64Array(PICTURES)
	private readonly fingers = new Float64Array(PICTURES)
	// By the chip's own clock: how long it had each picture, end-to-end cadence, and per-pass durations.
	private readonly chips = new Float64Array(PICTURES)
	private readonly steady = new Float64Array(PICTURES)
	private readonly passShadow = new Float64Array(PICTURES)
	private readonly passProbes = new Float64Array(PICTURES)
	private readonly passReflection = new Float64Array(PICTURES)
	private readonly passMain = new Float64Array(PICTURES)
	private readonly passPost = new Float64Array(PICTURES)
	private chipped = 0
	private left = 0
	private readonly sums = new Float64Array(STEPS.length)
	private steps = new Float64Array(STEPS.length)
	private previous = new Float64Array(STEPS.length)
	private events: readonly {readonly at: number; readonly name: string}[] = []
	private slow: readonly Slow[] = []
	private asked = 0
	private ended = 0
	private gone = 0
	private busy = 0
	private seen = 0
	private time = 0
	private touches = 0
	private finger = 0
	// The longest a touch was on its way to the page: the phone may keep one back at the edge of its screen.
	private slowest = 0
	private handed = 0
	private done = 0
	private crowded = 0
	private drawn = false
	private made = 0
	private quiet = 0
	private finished = 0
	private opened = 0
	private begun = 0
	private marked = 0
	private last = 0
	private received = 0
	private summed = 0
	private summing = 0
	private weighed = 0
	private sum = 1
	private yardstickBase = -1
	private yardstickPeak = 0
	private simSubstepSum = 0
	private simSubstepMax = 0
	private simReplaySum = 0
	private simReplayMax = 0
	private clothSubstepSum = 0
	private clothSubstepMax = 0

	private constructor(options: {
		readonly clock: Clock.Clock
		readonly play: string
		readonly run: (effect: Effect.Effect<void>) => void
		readonly tracer: Tracer.Tracer
	}) {
		this.clock = options.clock
		this.play = options.play
		this.run = options.run
		this.tracer = options.tracer
	}

	static readonly make = Effect.gen(function* () {
		const run = yield* FiberSet.makeRuntime()
		const number = yield* Random.nextIntBetween(36 ** 4, 36 ** 5)
		const clock = yield* Clock.Clock
		const tracer = yield* Effect.tracer
		const watch = new Watch({
			clock,
			play: number.toString(36),
			run: effect => {
				run(effect)
			},
			tracer
		})
		const signal = yield* Effect.abortSignal
		document.addEventListener(
			'visibilitychange',
			() => {
				if (document.hidden) watch.leave()
				else watch.rest()
			},
			{signal}
		)
		for (const name of ['pointerdown', 'pointermove', 'keydown']) {
			addEventListener(
				name,
				event => {
					if (watch.finger === 0) watch.finger = event.timeStamp
					watch.slowest = larger(watch.slowest, performance.now() - event.timeStamp)
				},
				{capture: true, passive: true, signal}
			)
		}
		addEventListener(
			'pagehide',
			() => {
				watch.leave()
			},
			{signal}
		)
		yield* Effect.sync(() => {
			watch.waits()
		}).pipe(Effect.delay(WAITED), Effect.forkScoped)
		return watch
	})

	// The part of the opening that starts now ends the one before it.
	opens(name: string) {
		if (this.ready > 0) return
		const at = performance.now()
		if (name === 'uncover' && this.first === 0) this.first = at
		this.phases = Array.append(this.phases, {at: this.phase.at, end: at, name: this.phase.name})
		this.phase = {at, name}
	}

	// Records the explicit wait reason while blocked on an opening gate (seat, land, wardrobe, full, uncover).
	gate(reason: string) {
		if (this.ready > 0) return
		const now = performance.now()
		if (this.gateReason !== 'none' && this.gateStartedAt > 0) {
			this.gateMs[this.gateReason] = (this.gateMs[this.gateReason] ?? 0) + (now - this.gateStartedAt)
		}
		this.gateReason = reason
		this.gateStartedAt = reason === 'none' ? 0 : now
	}

	// Records a shader group's compilation count, actual start timestamp, and duration.
	compiled(group: string, count: number, start: number, ms: number) {
		const record = {at: start, count, group, ms: Number.round(ms, 2)} satisfies CompileRecord
		this.compiles = Array.append(this.compiles, record)
		if (this.ready > 0) {
			this.tell('Play.compile', {attributes: {count, play: this.play, target: group}, from: start, ms})
			this.happened(`compiled ${group}`)
		}
	}

	// Records lobby retry attempts and disconnect reasons for startup and play diagnostics.
	lobbyRetry(reason: string, retries: number) {
		this.lobbyRetries = retries
		this.happened(`lobby retry: ${reason}`)
		if (this.ready === 0) this.gate(`lobby:${reason}`)
	}

	// Records per-frame simulation substeps, server reconciliation replays, and visual cloth substeps.
	substeps(counts: {readonly cloth: number; readonly replays: number; readonly sim: number}) {
		if (this.ready === 0) return
		this.simSubstepSum += counts.sim
		this.simSubstepMax = larger(this.simSubstepMax, counts.sim)
		this.simReplaySum += counts.replays
		this.simReplayMax = larger(this.simReplayMax, counts.replays)
		this.clothSubstepSum += counts.cloth
		this.clothSubstepMax = larger(this.clothSubstepMax, counts.cloth)
	}

	// One more graphics program is there. Whether they come one by one or all at the end says how long silence may last.
	builds() {
		if (this.ready > 0) return
		this.programs = {at: performance.now(), built: Number.increment(this.programs.built), silence: this.silence()}
	}

	private silence() {
		if (this.phase.name !== 'graphics') return this.programs.silence
		return larger(this.programs.silence, performance.now() - larger(this.programs.at, this.phase.at))
	}

	// What the play looks like now. A window that ends takes its counts with it.
	watches(scene: (window: {readonly ends: boolean}) => Attributes) {
		this.scene = scene
	}

	unpacked(id: string, ms: number) {
		this.happened(`${id} unpacked`)
		const end = performance.now()
		performance.measure(`${MEASURE}unpack.${id}`, {end, start: larger(0, end - ms)})
	}

	plays() {
		if (this.ready > 0) return
		this.gate('none')
		this.ready = performance.now()
		this.tellOpening('ready', Exit.void)
		this.rest()
	}

	private waits() {
		if (this.ready === 0 && !this.over) this.tellOpening('waiting', Exit.void)
	}

	fails(cause: Cause.Cause<unknown>) {
		if (this.ready > 0) {
			this.fault(cause)
		} else if (!this.over) {
			this.over = true
			this.tellOpening('failed', Exit.failCause(cause))
		}
	}

	fault(cause: Cause.Cause<unknown>) {
		this.faults += 1
		if (this.faults > FAULTS) return
		this.tell('Play.fault', {
			attributes: {
				...this.scene({ends: false}),
				during: this.during(performance.now() - 1000),
				play: this.play,
				'wait.reason': this.gateReason
			},
			exit: Exit.failCause(cause),
			from: performance.now(),
			ms: 0
		})
	}

	// Rare work beside the pictures, which a slow one may have waited for.
	happened(name: string) {
		this.events = pipe(
			this.events,
			Array.filter(event => event.name !== name),
			Array.append({at: performance.now(), name}),
			Array.takeRight(24)
		)
	}

	// Work between two pictures: the server's word taken in.
	receives(ms: number) {
		this.received += ms
	}

	begin(now: number) {
		this.begun = now
		this.marked = now
		this.shown = this.fresh
		this.fresh = false
		this.drawn = false
		this.steps.set(NOTHING)
	}

	// What passed since the last mark was this step.
	mark(step: number) {
		const now = performance.now()
		this.steps[step] = f64(this.steps, step) + now - this.marked
		this.marked = now
	}

	// The refresh is over, with a picture made or none.
	end() {
		if (this.ready === 0) return
		if (this.last > 0 && this.asked < PICTURES) {
			if (this.drawn) {
				this.works[this.made] = this.marked - this.begun
				this.made += 1
			}
			this.asked += 1
			this.time += this.begun - this.last
			if (this.shown) this.seen += 1
			forRange(0, STEPS.length, step => {
				this.sums[step] = f64(this.sums, step) + f64(this.steps, step)
			})
		}
		this.last = this.begun
		if (this.drawn) {
			const steps = this.previous
			this.previous = this.steps
			this.steps = steps
		}
		if (this.begun - this.summed >= 1000) this.adds()
		if (this.begun - this.opened >= WINDOW) this.close()
	}

	private get waiting() {
		return this.handed - this.done
	}

	// The graphics chip has enough to do: a picture made now would only wait and be old when it is seen.
	get full() {
		return this.waiting >= LINED && performance.now() - this.quiet < MUTE
	}

	// The graphics chip has this picture's work from now on.
	hands() {
		const finger = this.finger
		this.finger = 0
		this.drawn = true
		this.handed += 1
		this.crowded = larger(this.crowded, this.waiting)
		const at = performance.now()
		if (this.waiting === 1) this.quiet = at
		return {at, finger, nth: this.handed} satisfies Handed
	}

	// The graphics chip is done with it.
	finishes(picture: Handed) {
		if (picture.nth <= this.done) return
		const now = performance.now()
		if (this.ready > 0 && this.finished > 0 && this.ended < PICTURES) {
			// Pictures that end together share one time: only their mean is true.
			const cost = now - larger(picture.at, this.finished)
			this.busy += cost
			this.graphics = this.graphics < 0 ? cost : this.graphics + (cost - this.graphics) * 0.05
			this.delays[this.ended] = now - picture.at
			this.ended += 1
			const gap = now - this.finished
			// The eye sees one of two that end together.
			if (gap >= 1) {
				this.gaps[this.gone] = gap
				this.gone += 1
			}
			if (picture.finger > 0) {
				this.fingers[this.touches] = now - picture.finger
				this.touches += 1
			}
			if (gap >= 2 * LATE && (this.slow.length < TOLD || Array.some(this.slow, one => one.gap < gap))) {
				this.keep({gap, graphics: cost, waiting: this.waiting})
			}
		}
		// They end in the order they were handed over, so one whose end was never told holds nobody up.
		this.done = picture.nth
		this.quiet = now
		this.finished = now
		this.fresh = true
	}

	private adds() {
		this.summed = this.begun
		const from = performance.now()
		const at = {i: 0, sum: this.sum}
		while (at.i < SUM) {
			at.sum = at.sum * 0.999 + at.i
			at.i += 1
		}
		this.sum = at.sum
		const sample = performance.now() - from
		this.summing += sample
		this.weighed += 1
		if (this.yardstickBase < 0 && sample > 0.05) this.yardstickBase = sample
		if (sample > this.yardstickPeak) this.yardstickPeak = sample
		if (this.yardstickBase > 0) {
			const mean = this.summing / this.weighed
			this.yardstickDrift = Number.round(mean / this.yardstickBase, 2)
		}
	}

	// By the chip's own clock, per-frame and per-pass hardware timestamps. A pause is not a picture.
	chip(batch: ChipBatch) {
		const totals = {count: 0, gpu: 0}
		forRange(0, batch.count, nth => {
			const start = f64(batch.frame, nth * 2)
			const end = f64(batch.frame, Number.increment(nth * 2))
			const gap = end - this.left
			if (gap > 0 && gap < PAUSE && this.chipped < PICTURES) {
				const frameDur = end - larger(start, this.left)
				this.chips[this.chipped] = frameDur
				this.steady[this.chipped] = gap
				this.passShadow[this.chipped] = f64(batch.passes.shadow, nth)
				this.passProbes[this.chipped] = f64(batch.passes.probes, nth)
				this.passReflection[this.chipped] = f64(batch.passes.reflection, nth)
				this.passMain[this.chipped] = f64(batch.passes.main, nth)
				this.passPost[this.chipped] = f64(batch.passes.post, nth)
				this.chipped += 1
				totals.count += 1
				totals.gpu += frameDur
			}
			if (end > 0) this.left = end
		})
		if (totals.count > 0) this.chipCost = Number.round(totals.gpu / totals.count, 2)
	}

	private keep(late: {readonly gap: number; readonly graphics: number; readonly waiting: number}) {
		this.slow = pipe(
			this.slow,
			Array.append({
				...late,
				at: this.finished,
				during: this.during(this.finished),
				steps: Float64Array.from(this.previous)
			}),
			Array.sortWith(one => -one.gap, Number.Order),
			Array.take(TOLD)
		)
	}

	private during(from: number) {
		return pipe(
			this.events,
			Array.filter(event => event.at >= from),
			Array.map(event => event.name),
			Array.join(', ')
		)
	}

	// No picture is due until the next one is made, and those still under way count no more.
	pauses() {
		this.last = 0
		this.finger = 0
		this.finished = 0
		this.done = this.handed
	}

	// What the benchmark of Dev mode found, place by place.
	measured(results: readonly Result[]) {
		const scene = {...this.scene({ends: false}), mode: 'benchmark', play: this.play}
		for (const one of results) {
			const attributes = {
				...scene,
				'gpu.main': one.passes.main,
				'gpu.post': one.passes.post,
				'gpu.probes': one.passes.probes,
				'gpu.reflection': one.passes.reflection,
				'gpu.shadow': one.passes.shadow,
				'gpu.source': one.gpuSource,
				metres: one.metres,
				'picture.middle': one.middle,
				'picture.missed120': one.missed120,
				'picture.overBudget120': one.overBudget120,
				'picture.slowest': one.slowest,
				'picture.worst1': one.worst,
				pictures: one.pictures,
				place: String.toLowerCase(one.name),
				rate: one.rate,
				'screen.rate': one.goal,
				'sound.nodes': one.sound.nodes,
				'sound.peakNodes': one.sound.peakNodes,
				'sound.peakVoices': one.sound.peakVoices,
				'sound.voices': one.sound.voices,
				'work.graphics': one.graphics,
				'work.middle': one.work,
				'yardstick.drift': this.yardstickDrift
			}
			this.say(
				this.tell('Play.benchmark', {attributes, from: performance.now(), ms: one.middle}),
				`Benchmark ${this.play}: ${attributes.place}, ${attributes.rate} pictures a second`,
				attributes
			)
		}
	}

	private rest() {
		this.pauses()
		this.clear()
	}

	private clear() {
		this.opened = performance.now()
		this.asked = 0
		this.busy = 0
		this.ended = 0
		this.gone = 0
		this.chipped = 0
		this.made = 0
		this.seen = 0
		this.time = 0
		this.touches = 0
		this.slowest = 0
		this.crowded = this.waiting
		this.received = 0
		this.summing = 0
		this.weighed = 0
		this.simSubstepSum = 0
		this.simSubstepMax = 0
		this.simReplaySum = 0
		this.simReplayMax = 0
		this.clothSubstepSum = 0
		this.clothSubstepMax = 0
		this.slow = []
		this.sums.set(NOTHING)
	}

	// A phone may never come back to a hidden page.
	private leave() {
		if (this.ready > 0) {
			this.close()
			this.pauses()
		} else if (!this.over) {
			this.over = true
			this.tellOpening('left', Exit.void)
		}
	}

	private close() {
		if (this.asked > 0) this.tellWindow()
		this.clear()
	}

	private tellWindow() {
		const n = this.asked
		const gaps = sortedOf(this.gaps, this.gone)
		const completed = cadence(this.gaps.subarray(0, this.gone))
		const works = sortedOf(this.works, this.made)
		const delays = sortedOf(this.delays, this.ended)
		const fingers = sortedOf(this.fingers, this.touches)
		const chips = sortedOf(this.chips, this.chipped)
		const steady = sortedOf(this.steady, this.chipped)
		const gpuShadow = meanOf(this.passShadow, this.chipped)
		const gpuProbes = meanOf(this.passProbes, this.chipped)
		const gpuReflection = meanOf(this.passReflection, this.chipped)
		const gpuMain = meanOf(this.passMain, this.chipped)
		const gpuPost = meanOf(this.passPost, this.chipped)
		const yardstick = Number.round(this.summing / larger(1, this.weighed), 2)
		if (this.yardstickBase < 0 && yardstick > 0.05) this.yardstickBase = yardstick
		const drift = this.yardstickBase > 0 ? Number.round(yardstick / this.yardstickBase, 2) : 1
		this.yardstickDrift = drift
		const second = larger(1, this.time) / 1000
		const attributes = {
			...this.scene({ends: true}),
			asked: Number.round(this.asked / second, 1),
			'chip.late': pipe(
				this.steady,
				Array.take(this.chipped),
				Array.countBy(gap => gap > LATE)
			),
			'chip.mean': meanOf(this.chips, this.chipped),
			'chip.middle': chips.middle,
			'chip.steady': steady.middle,
			'chip.steadyMean': meanOf(this.steady, this.chipped),
			'chip.steadyWorst1': steady.worst,
			'chip.worst1': chips.worst,
			'cloth.substeps.max': this.clothSubstepMax,
			'cloth.substeps.mean': Number.round(this.clothSubstepSum / n, 2),
			'finger.arrives': Number.round(this.slowest, 2),
			'finger.middle': fingers.middle,
			'finger.worst1': fingers.worst,
			'gpu.main': gpuMain,
			'gpu.post': gpuPost,
			'gpu.probes': gpuProbes,
			'gpu.reflection': gpuReflection,
			'gpu.shadow': gpuShadow,
			graphics: this.ended > 0 ? Number.round(this.busy / this.ended, 2) : -1,
			'handed.middle': delays.middle,
			'handed.worst1': delays.worst,
			held: this.asked - this.made,
			late: pipe(
				this.gaps,
				Array.take(this.gone),
				Array.countBy(gap => gap > LATE)
			),
			'lobby.retries': this.lobbyRetries,
			minute: Math.floor((this.opened - this.ready) / 60_000),
			'picture.middle': gaps.middle,
			'picture.missed120': completed.missed120,
			'picture.overBudget120': completed.overBudget120,
			'picture.slowest': gaps.last,
			'picture.worst1': gaps.worst,
			pictures: this.seen,
			play: this.play,
			rate: Number.round(this.seen / second, 1),
			'receive.mean': Number.round(this.received / n, 2),
			'sim.replays.max': this.simReplayMax,
			'sim.replays.mean': Number.round(this.simReplaySum / n, 2),
			'sim.substeps.max': this.simSubstepMax,
			'sim.substeps.mean': Number.round(this.simSubstepSum / n, 2),
			...Record.fromEntries(
				Array.map(STEPS, (name, step) => [
					`step.${String.toLowerCase(name)}`,
					Number.round(f64(this.sums, step) / n, 2)
				])
			),
			waiting: this.crowded,
			'work.middle': works.middle,
			'work.slowest': works.last,
			'work.worst1': works.worst,
			yardstick,
			'yardstick.base': this.yardstickBase > 0 ? Number.round(this.yardstickBase, 2) : -1,
			'yardstick.drift': drift,
			'yardstick.peak': Number.round(this.yardstickPeak, 2)
		}
		const from = this.opened
		this.say(
			this.tell('Play.picture', {attributes, from, ms: gaps.middle}),
			`Play ${this.play}: ${attributes.rate} pictures a second`,
			attributes
		)
		this.tell('Play.pictureWorst', {from, ms: gaps.worst})
		this.tellSteps(this.tell('Play.work', {from, ms: works.middle}), from, step => f64(this.sums, step) / n)
		this.tell('Play.workWorst', {from, ms: works.worst})
		if (this.chipped > 0) {
			const gpuParent = this.tell('Play.gpu', {
				attributes: {count: this.chipped, play: this.play},
				from,
				ms: meanOf(this.chips, this.chipped)
			})
			const cursor = MutableRef.make(from)
			for (const entry of [
				{ms: gpuShadow, name: 'shadow'},
				{ms: gpuProbes, name: 'probes'},
				{ms: gpuReflection, name: 'reflection'},
				{ms: gpuMain, name: 'main'},
				{ms: gpuPost, name: 'post'}
			] as const) {
				const dur = larger(0, entry.ms)
				this.tell(`Play.gpu.${entry.name}`, {
					attributes: {count: this.chipped, target: entry.name},
					from: cursor.current,
					ms: dur,
					parent: gpuParent
				})
				cursor.current += dur
			}
		}
		for (const slow of this.slow) {
			const span = this.tell('Play.slow', {from: slow.at, ms: slow.gap})
			this.tellSteps(span, slow.at, step => f64(slow.steps, step))
			this.say(span, `Play ${this.play}: a slow picture`, {
				after: Number.round(slow.gap, 2),
				during: slow.during,
				graphics: Number.round(slow.graphics, 2),
				waiting: slow.waiting,
				...Record.fromEntries(
					Array.map(STEPS, (name, step) => [`step.${String.toLowerCase(name)}`, Number.round(f64(slow.steps, step), 2)])
				)
			})
		}
	}

	private tellSteps(parent: Tracer.Span, from: number, msOf: (step: number) => number) {
		const at = MutableRef.make(from)
		Array.forEach(STEPS, (name, step) => {
			const ms = msOf(step)
			this.tell(`Play.${String.uncapitalize(name)}`, {from: at.current, ms, parent})
			at.current += ms
		})
	}

	private tellOpening(outcome: string, exit: Exit.Exit<void, unknown>) {
		const now = performance.now()
		const files = Array.filter(
			performance.getEntriesByType('resource'),
			entry => entry instanceof PerformanceResourceTiming
		)
		const bytes = Number.sumAll(Array.map(files, file => file.transferSize))
		const gateDurations = Record.fromIterableWith(Record.toEntries(this.gateMs), entry => [
			`gate.${entry[0]}`,
			Number.round(entry[1], 1)
		])
		const compileAttrs = Record.fromIterableWith(this.compiles, rec => [`compile.${rec.group}`, rec.ms])
		const attributes = {
			...this.scene({ends: false}),
			...gateDurations,
			...compileAttrs,
			bytes,
			during: this.during(0),
			first: Number.round(this.first, 2),
			'lobby.retries': this.lobbyRetries,
			outcome,
			play: this.play,
			programs: this.programs.built,
			silence: Number.round(this.silence(), 2),
			step: this.phase.name,
			'wait.reason': this.gateReason
		}
		const name = bytes < FIRST_BYTES ? 'Play.openAgain' : 'Play.open'
		const root = this.tell(outcome === 'waiting' ? 'Play.openWaits' : name, {attributes, exit, from: 0, ms: now})
		const phases = Array.append(this.phases, {...this.phase, end: now})
		for (const phase of phases) {
			this.tell(`Open.${phase.name}`, {from: phase.at, ms: phase.end - phase.at, parent: root})
		}
		for (const rec of this.compiles) {
			this.tell(`Open.compile.${rec.group}`, {
				attributes: {count: rec.count, target: rec.group},
				from: rec.at,
				ms: rec.ms,
				parent: root
			})
		}
		for (const entry of performance.getEntriesByType('measure')) {
			if (String.startsWith(entry.name, MEASURE)) {
				const measureName = String.replace(entry.name, MEASURE, '')
				if (!String.startsWith(measureName, 'compile.')) {
					this.tell(`Open.${measureName}`, {from: entry.startTime, ms: entry.duration, parent: root})
				}
			}
		}
		for (const file of files) {
			this.tell('Open.download', {
				attributes: {
					bytes: file.transferSize,
					// Without its query, which may name who asks.
					file: Option.getOrElse(Array.last(String.split(new URL(file.name).pathname, '/')), Function.constant(''))
				},
				from: file.startTime,
				// A worker's own file ends on the worker's clock.
				ms: larger(0, file.duration),
				parent: root
			})
		}
		this.say(root, `Play ${this.play}: ${outcome} after ${Number.round(now / 1000, 1)} s of opening`, {
			...attributes,
			...Record.fromIterableWith(phases, phase => [`open.${phase.name}`, Number.round(phase.end - phase.at, 2)])
		})
	}

	private tell(
		name: string,
		told: {
			readonly attributes?: Attributes
			readonly exit?: Exit.Exit<void, unknown>
			readonly from: number
			readonly ms: number
			readonly parent?: Tracer.Span
		}
	) {
		const start =
			this.clock.currentTimeNanosUnsafe() -
			Duration.toNanosUnsafe(Duration.millis(larger(0, performance.now() - told.from)))
		const span = this.tracer.span({
			annotations: Context.empty(),
			kind: 'client',
			links: [],
			name,
			parent: Option.fromUndefinedOr(told.parent),
			root: Predicate.isUndefined(told.parent),
			sampled: true,
			startTime: start
		})
		for (const entry of Record.toEntries(told.attributes ?? {})) span.attribute(entry[0], entry[1])
		span.end(start + Duration.toNanosUnsafe(Duration.millis(larger(0, told.ms))), told.exit ?? Exit.void)
		return span
	}

	private say(span: Tracer.Span, message: string, attributes: Attributes) {
		this.run(Effect.logInfo(message).pipe(Effect.annotateLogs(attributes), Effect.withParentSpan(span)))
	}
}
