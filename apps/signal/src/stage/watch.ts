// What a play costs its phone, told to Scope while it lasts: how it opened, then every ten seconds the middle and the worst pictures, their steps, and each slow picture with what ran in it.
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

import type {Result} from '#dev/bench.ts'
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
// A first opening brings at least this much; a later one finds it in the browser.
const FIRST_BYTES = 200_000
const MEASURE = 'signal:'
// The same small sum once a second, about 0.3 ms: when it takes longer, the machine got slower and not the game.
const SUM = 200_000

export const Step = {
	Camera: 0,
	Draw: 1,
	Effects: 2,
	Figures: 3,
	Input: 4,
	Land: 5,
	Menu: 6,
	Replay: 7,
	Simulation: 8,
	Sound: 9
} as const
const STEPS = Record.keys(Step)
const NOTHING = new Float64Array(STEPS.length)

export type Attributes = Readonly<Record<string, boolean | number | string>>
type Slow = {readonly at: number; readonly during: string; readonly gap: number; readonly steps: Float64Array}

// Times one part of the opening, in the browser's own timeline too.
export function timed(name: string, start: number) {
	performance.measure(`${MEASURE}${name}`, {end: performance.now(), start})
}

export class Watch {
	// When the first picture was there, since the page was asked for.
	first = 0
	private scene: (window: {readonly ends: boolean}) => Attributes = Record.empty
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly tracer: Tracer.Tracer
	private readonly clock: Clock.Clock
	// Tells one play from another, and nobody from anybody.
	private readonly play: string
	private phase = {at: 0, name: 'page'}
	private phases: readonly {readonly at: number; readonly end: number; readonly name: string}[] = []
	private faults = 0
	private ready = 0
	private left = false

	private readonly gaps = new Float64Array(PICTURES)
	private readonly works = new Float64Array(PICTURES)
	private readonly sums = new Float64Array(STEPS.length)
	private steps = new Float64Array(STEPS.length)
	private previous = new Float64Array(STEPS.length)
	private events: readonly {readonly at: number; readonly name: string}[] = []
	private slow: readonly Slow[] = []
	private pictures = 0
	private opened = 0
	private begun = 0
	private marked = 0
	private last = 0
	private received = 0
	private summed = 0
	private summing = 0
	private weighed = 0
	private sum = 1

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
		addEventListener(
			'pagehide',
			() => {
				watch.leave()
			},
			{signal}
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
		this.ready = performance.now()
		this.tellOpening('ready', Exit.void)
		this.rest()
	}

	fails(cause: Cause.Cause<unknown>) {
		if (this.ready === 0) this.tellOpening('failed', Exit.failCause(cause))
		else this.fault(cause)
	}

	fault(cause: Cause.Cause<unknown>) {
		this.faults += 1
		if (this.faults > FAULTS) return
		this.tell('Play.fault', {
			attributes: {...this.scene({ends: false}), during: this.during(performance.now() - 1000), play: this.play},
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
		this.steps.set(NOTHING)
	}

	// What passed since the last mark was this step.
	mark(step: number) {
		const now = performance.now()
		this.steps[step] = f64(this.steps, step) + now - this.marked
		this.marked = now
	}

	end() {
		if (this.ready === 0) return
		if (this.last > 0 && this.pictures < PICTURES) {
			const gap = this.begun - this.last
			this.gaps[this.pictures] = gap
			this.works[this.pictures] = this.marked - this.begun
			this.pictures += 1
			forRange(0, STEPS.length, step => {
				this.sums[step] = f64(this.sums, step) + f64(this.steps, step)
			})
			if (gap >= 2 * LATE && (this.slow.length < TOLD || Array.some(this.slow, one => one.gap < gap))) this.keep(gap)
		}
		this.last = this.begun
		const steps = this.previous
		this.previous = this.steps
		this.steps = steps
		if (this.begun - this.summed >= 1000) this.adds()
		if (this.begun - this.opened >= WINDOW) this.close()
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
		this.summing += performance.now() - from
		this.weighed += 1
	}

	// The picture before it was made in the time this one came late.
	private keep(gap: number) {
		this.slow = pipe(
			this.slow,
			Array.append({at: this.last, during: this.during(this.last), gap, steps: Float64Array.from(this.previous)}),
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

	// No picture is due until the next one is made.
	pauses() {
		this.last = 0
	}

	// What the benchmark of Dev mode found, place by place.
	measured(results: readonly Result[]) {
		const scene = {...this.scene({ends: false}), mode: 'benchmark', play: this.play}
		for (const one of results) {
			const attributes = {
				...scene,
				metres: one.metres,
				'picture.middle': one.middle,
				'picture.worst1': one.worst,
				pictures: one.pictures,
				place: String.toLowerCase(one.name),
				rate: Number.round(1000 / one.middle, 0),
				'screen.rate': one.goal,
				'work.graphics': one.graphics,
				'work.middle': one.work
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
		this.opened = performance.now()
		this.pictures = 0
		this.received = 0
		this.summing = 0
		this.weighed = 0
		this.slow = []
		this.sums.set(NOTHING)
	}

	// A phone may never come back to a hidden page.
	private leave() {
		if (this.ready > 0) {
			this.close()
		} else if (!this.left) {
			this.left = true
			this.tellOpening('left', Exit.void)
		}
	}

	private close() {
		if (this.pictures > 0) this.tellWindow()
		this.rest()
	}

	private tellWindow() {
		const n = this.pictures
		const gaps = pipe(this.gaps, Array.take(n), Array.sort(Number.Order))
		const works = pipe(this.works, Array.take(n), Array.sort(Number.Order))
		const middle = Math.floor(n / 2)
		const worst = Math.floor(n * 0.99)
		const last = Number.decrement(n)
		const time = Number.sumAll(gaps)
		const attributes = {
			...this.scene({ends: true}),
			late: Array.countBy(gaps, gap => gap > LATE),
			minute: Math.floor((this.opened - this.ready) / 60_000),
			'picture.middle': Number.round(gaps[middle] ?? 0, 2),
			'picture.slowest': Number.round(gaps[last] ?? 0, 2),
			'picture.worst1': Number.round(gaps[worst] ?? 0, 2),
			pictures: n,
			play: this.play,
			rate: Number.round((1000 * n) / larger(1, time), 1),
			'receive.mean': Number.round(this.received / n, 2),
			...Record.fromEntries(
				Array.map(STEPS, (name, step) => [
					`step.${String.toLowerCase(name)}`,
					Number.round(f64(this.sums, step) / n, 2)
				])
			),
			'work.middle': Number.round(works[middle] ?? 0, 2),
			'work.slowest': Number.round(works[last] ?? 0, 2),
			'work.worst1': Number.round(works[worst] ?? 0, 2),
			yardstick: Number.round(this.summing / larger(1, this.weighed), 2)
		}
		const from = this.opened
		this.say(
			this.tell('Play.picture', {attributes, from, ms: gaps[middle] ?? 0}),
			`Play ${this.play}: ${attributes.rate} pictures a second`,
			attributes
		)
		this.tell('Play.pictureWorst', {from, ms: gaps[worst] ?? 0})
		this.tellSteps(this.tell('Play.work', {from, ms: works[middle] ?? 0}), from, step => f64(this.sums, step) / n)
		this.tell('Play.workWorst', {from, ms: works[worst] ?? 0})
		for (const slow of this.slow) {
			const span = this.tell('Play.slow', {from: slow.at, ms: slow.gap})
			this.tellSteps(span, slow.at, step => f64(slow.steps, step))
			this.say(span, `Play ${this.play}: a slow picture`, {
				after: Number.round(slow.gap, 2),
				during: slow.during,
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
		const attributes = {
			...this.scene({ends: false}),
			bytes,
			first: Number.round(this.first, 2),
			outcome,
			play: this.play,
			step: this.phase.name
		}
		const root = this.tell(bytes < FIRST_BYTES ? 'Play.openAgain' : 'Play.open', {attributes, exit, from: 0, ms: now})
		const phases = Array.append(this.phases, {...this.phase, end: now})
		for (const phase of phases) {
			this.tell(`Open.${phase.name}`, {from: phase.at, ms: phase.end - phase.at, parent: root})
		}
		for (const entry of performance.getEntriesByType('measure')) {
			if (String.startsWith(entry.name, MEASURE)) {
				this.tell(`Open.${String.replace(entry.name, MEASURE, '')}`, {
					from: entry.startTime,
					ms: entry.duration,
					parent: root
				})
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
		span.end(start + Duration.toNanosUnsafe(Duration.millis(told.ms)), told.exit ?? Exit.void)
		return span
	}

	private say(span: Tracer.Span, message: string, attributes: Attributes) {
		this.run(Effect.logInfo(message).pipe(Effect.annotateLogs(attributes), Effect.withParentSpan(span)))
	}
}
