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
	Schema,
	String,
	Tuple,
	pipe
} from 'effect'
import type {Cause, Tracer} from 'effect'

import {BUDGET, cadence} from './cadence.ts'

import type {Result} from '#dev/bench.ts'
import {GPU_PASSES, eachPass} from '#render/chip-clock.ts'
import type {ChipBatch, GpuPass} from '#render/chip-clock.ts'
import {f64, forRange, larger} from '#rules/math.ts'
import {watched} from '#stretch/signs.ts'

// Short enough to see a stretch of road or one fight, and long enough for its worst 1 % to be a dozen pictures.
const WINDOW = 10_000
// At 240 pictures a second no window is longer.
const PICTURES = 2560
// Pictures a window tells one by one.
const TOLD = 3
// Steps of a picture that are spans.
const TOLD_STEPS = 4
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
// What a window counts of the play itself.
const NO_DEEDS = {
	dashes: 0,
	'gate.retries': 0,
	'gate.waits': 0,
	grapples: 0,
	parries: 0,
	reclaims: 0,
	reconnects: 0,
	rollbacks: 0
}
const MEASURE = 'signal:'
// An opening still under way after so many seconds of being looked at is told too: one that never ends would otherwise say nothing until the page is left.
const WAITED = 15
// The same small sum once a second, about 0.3 ms: when it takes longer, the machine got slower and not the game.
const SUM = 200_000

export type Deed = typeof Deed.Type
const Deed = Schema.Literals(Record.keys(NO_DEEDS))

export const Step = {
	Camera: 0,
	Effects: 1,
	// Drawing is four steps: tiles of land, what stands on them, every write to the graphics chip, and the commands.
	Encode: 2,
	Events: 3,
	Figures: 4,
	Input: 5,
	Land: 6,
	Menu: 7,
	Props: 8,
	Replay: 9,
	Simulation: 10,
	Sound: 11,
	Terrain: 12,
	Upload: 13
} as const
const STEPS = Record.keys(Step)
const NOTHING = new Float64Array(STEPS.length)

export type Attributes = Readonly<Record<string, boolean | number | string>>
type Slow = {
	readonly at: number
	readonly during: string
	readonly gap: number
	readonly graphics: number
	readonly pictured: Attributes
	readonly steps: Float64Array
	readonly waiting: number
}
type CompileRecord = {readonly at: number; readonly count: number; readonly group: string; readonly ms: number}
// A picture handed to the graphics chip, and the first touch it answers: 0 is none.
export type Handed = {readonly at: number; readonly finger: number; readonly nth: number}

function stepAttributes(steps: Float64Array, pictures = 1) {
	return Record.fromEntries(
		Array.map(STEPS, (name, step) => [`step.${String.toLowerCase(name)}`, Number.round(f64(steps, step) / pictures, 2)])
	)
}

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

// How long one pass of the graphics chip took in the pictures that ran it, and which share of a 120 Hz picture its slow
// ones need.
export function passStats(values: Float64Array) {
	const sorted = values.toSorted()
	const n = sorted.length
	function at(share: number) {
		return Number.round(sorted[Number.min(Number.decrement(n), Math.floor(n * share))] ?? -1, 2)
	}
	return {
		budget: n > 0 ? Number.round(at(0.99) / BUDGET, 2) : -1,
		count: n,
		mean: meanOf(sorted, n),
		p50: at(0.5),
		p99: at(0.99)
	}
}
export type PassStats = ReturnType<typeof passStats>

export function passAttributes(passes: Readonly<Record<GpuPass, PassStats>>): Attributes {
	return Record.fromEntries(
		Array.flatMap(GPU_PASSES, name =>
			Array.map(Record.toEntries(passes[name]), entry => Tuple.make(`gpu.${name}.${entry[0]}`, entry[1]))
		)
	)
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
	private counted: (window: {readonly ends: boolean}) => Attributes = Record.empty
	private pictured: () => Attributes = Record.empty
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
	private outage = Option.none<{readonly at: number; readonly reason: string; readonly retries: number}>()
	private waitsTold = 0
	private deeds = {...NO_DEEDS}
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
	private readonly passes = eachPass(() => ({count: 0, values: new Float64Array(PICTURES)}))
	private chipped = 0
	private left = 0
	private readonly sums = new Float64Array(STEPS.length)
	private readonly peaks = new Float64Array(STEPS.length)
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
		yield* watched.pipe(
			Effect.repeat({times: WAITED}),
			Effect.andThen(Effect.sync(() => watch.waits())),
			Effect.forkScoped
		)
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

	// What the play waits for before its next picture, until another reason or 'none'. The opening sums them up; later
	// each wait is a span of its own.
	gate(reason: string) {
		if (reason === this.gateReason) return
		const now = performance.now()
		if (this.gateReason !== 'none') {
			if (this.ready === 0) this.gateMs = this.gated(now)
			else this.tellWait('Play.wait', {target: this.gateReason}, this.gateStartedAt)
		}
		if (reason !== 'none') this.counts('gate.waits')
		this.gateReason = reason
		this.gateStartedAt = now
	}

	private gated(now: number) {
		if (this.gateReason === 'none') return this.gateMs
		return {...this.gateMs, [this.gateReason]: (this.gateMs[this.gateReason] ?? 0) + (now - this.gateStartedAt)}
	}

	// A wait that kept a picture back. A line that comes and goes tells only the first few of a window.
	private tellWait(name: string, attributes: Attributes, from: number) {
		const ms = performance.now() - from
		if (ms < 2 * LATE || this.waitsTold >= TOLD) return
		this.waitsTold += 1
		this.tell(name, {attributes: {...attributes, play: this.play}, from, ms})
	}

	// Once more of what a player did or the line went through, never who or where.
	counts(name: Deed, times = 1) {
		this.deeds[name] += times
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

	// The line to the lobby is gone and tried anew. However long that takes, it is one wait.
	lobbyRetry(reason: string) {
		this.lobbyRetries += 1
		const outage = Option.getOrElse(this.outage, () => ({at: performance.now(), reason, retries: 0}))
		this.outage = Option.some({...outage, retries: Number.increment(outage.retries)})
		this.happened(`lobby retry: ${reason}`)
		if (this.ready === 0) this.gate(`lobby:${reason}`)
	}

	// The lobby has a seat for him again, with the fight he had kept or a new one.
	seated(seat: {readonly kept: boolean}) {
		Option.map(this.outage, outage => {
			this.outage = Option.none()
			if (this.ready === 0) return
			this.counts('reconnects')
			this.tellWait(
				'Play.reconnect',
				{count: outage.retries, kept: seat.kept, reason: outage.reason, target: 'lobby'},
				outage.at
			)
		})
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

	// What the play looks like now, what its pictures asked of the graphics chip in this window, and what the last one
	// did. A window that ends takes its counts with it.
	watches(told: {
		readonly counted: (window: {readonly ends: boolean}) => Attributes
		readonly pictured: () => Attributes
		readonly scene: (window: {readonly ends: boolean}) => Attributes
	}) {
		this.counted = told.counted
		this.pictured = told.pictured
		this.scene = told.scene
	}

	unpacked(id: string, ms: number) {
		this.happened(`${id} unpacked`)
		const end = performance.now()
		performance.measure(`${MEASURE}unpack.${id}`, {end, start: larger(0, end - ms)})
	}

	plays() {
		this.gate('none')
		if (this.ready > 0) return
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

	// Work inside a step that is a step of its own.
	spent(step: number, ms: number) {
		this.steps[step] = f64(this.steps, step) + ms
		this.marked += ms
	}

	// The steps of the picture being made, so far.
	get drawing() {
		return stepAttributes(this.steps)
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
				this.peaks[step] = larger(f64(this.peaks, step), f64(this.steps, step))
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
				for (const name of GPU_PASSES) {
					const ms = f64(batch.passes[name], nth)
					if (ms >= 0) {
						const pass = this.passes[name]
						pass.values[pass.count] = ms
						pass.count += 1
					}
				}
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
				pictured: this.pictured(),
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
				...one.figures,
				...passAttributes(one.passes),
				'gpu.overBudget120': one.gpuOver,
				'gpu.source': one.gpuSource,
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
				`Benchmark ${this.play}: ${attributes.place}, ${attributes.rate} pictures a second`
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
		this.peaks.set(NOTHING)
		this.deeds = {...NO_DEEDS}
		this.waitsTold = 0
		for (const name of GPU_PASSES) this.passes[name].count = 0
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
		const passes = eachPass(name => passStats(this.passes[name].values.subarray(0, this.passes[name].count)))
		const yardstick = Number.round(this.summing / larger(1, this.weighed), 2)
		if (this.yardstickBase < 0 && yardstick > 0.05) this.yardstickBase = yardstick
		const drift = this.yardstickBase > 0 ? Number.round(yardstick / this.yardstickBase, 2) : 1
		this.yardstickDrift = drift
		const second = larger(1, this.time) / 1000
		// Told once, on the span and not on its log: a page that is left may send 64 KB in all, and two windows have to fit.
		const attributes = {
			...this.scene({ends: true}),
			...this.counted({ends: true}),
			...passAttributes(passes),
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
			...this.deeds,
			'gpu.overBudget120':
				this.chipped > 0
					? pipe(
							this.chips,
							Array.take(this.chipped),
							Array.countBy(ms => ms > BUDGET)
						)
					: -1,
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
			...stepAttributes(this.sums, n),
			...Record.mapKeys(stepAttributes(this.peaks), name => `${name}.max`),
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
			`Play ${this.play}: ${attributes.rate} pictures a second`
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
			for (const name of GPU_PASSES) {
				const dur = larger(0, passes[name].mean)
				this.tell(`Play.gpu.${name}`, {
					attributes: {count: passes[name].count, target: name},
					from: cursor.current,
					ms: dur,
					parent: gpuParent
				})
				cursor.current += dur
			}
		}
		for (const slow of this.slow) {
			const longest = Array.reduce(STEPS, 0, (most, _, step) =>
				f64(slow.steps, step) > f64(slow.steps, most) ? step : most
			)
			const work = Number.sumAll(slow.steps)
			const span = this.tell('Play.slow', {
				attributes: {
					...slow.pictured,
					// Whether the processor or the graphics chip held it up. The longest step alone would blame an innocent one.
					bound: 2 * work > slow.gap ? 'work' : 'graphics',
					play: this.play,
					step: String.toLowerCase(STEPS[longest] ?? ''),
					'step.ms': Number.round(f64(slow.steps, longest), 2),
					work: Number.round(work, 2)
				},
				from: slow.at,
				ms: slow.gap
			})
			this.tellSteps(span, slow.at, step => f64(slow.steps, step))
			this.say(span, `Play ${this.play}: a slow picture`, {
				after: Number.round(slow.gap, 2),
				during: slow.during,
				graphics: Number.round(slow.graphics, 2),
				waiting: slow.waiting,
				...stepAttributes(slow.steps)
			})
		}
	}

	// Only its longest steps are spans, so that what a page left at once has to send stays small. The numbers tell all.
	private tellSteps(parent: Tracer.Span, from: number, msOf: (step: number) => number) {
		const at = MutableRef.make(from)
		pipe(
			STEPS,
			Array.map((name, step) => {
				const ms = msOf(step)
				at.current += ms
				return {from: at.current - ms, ms, name: `Play.${String.uncapitalize(name)}`}
			}),
			Array.sortWith(one => -one.ms, Number.Order),
			Array.take(TOLD_STEPS),
			Array.forEach(one => {
				this.tell(one.name, {from: one.from, ms: one.ms, parent})
			})
		)
	}

	private tellOpening(outcome: string, exit: Exit.Exit<void, unknown>) {
		const now = performance.now()
		const files = Array.filter(
			performance.getEntriesByType('resource'),
			entry => entry instanceof PerformanceResourceTiming
		)
		const bytes = Number.sumAll(Array.map(files, file => file.transferSize))
		const gateDurations = Record.fromIterableWith(Record.toEntries(this.gated(now)), entry => [
			`gate.${entry[0]}`,
			Number.round(entry[1], 1)
		])
		const compileAttrs = Record.fromIterableWith(this.compiles, rec => [`compile.${rec.group}`, rec.ms])
		const attributes = {
			// What the opening asked for is told here, and not once more by the first window.
			...this.scene({ends: outcome === 'ready'}),
			...this.counted({ends: outcome === 'ready'}),
			...gateDurations,
			...compileAttrs,
			bytes,
			during: this.during(0),
			first: Number.round(this.first, 2),
			'gate.retries': this.deeds['gate.retries'],
			'gate.waits': this.deeds['gate.waits'],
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
				this.tell(`Open.${measureName}`, {from: entry.startTime, ms: entry.duration, parent: root})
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

	private say(span: Tracer.Span, message: string, attributes: Attributes = {}) {
		this.run(Effect.logInfo(message).pipe(Effect.annotateLogs(attributes), Effect.withParentSpan(span)))
	}
}
