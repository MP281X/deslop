// The one place that writes what the watch knows as spans: they are told after they ended, so they name their own times.
import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	FiberSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Random,
	Record,
	String,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {STEPS} from './steps.ts'

import {larger} from '#rules/math.ts'

// Steps of a picture that are spans.
const TOLD_STEPS = 4

export type Attributes = Readonly<Record<string, boolean | number | string>>

export type SpanOptions = {
	readonly attributes?: Attributes
	readonly exit?: Exit.Exit<void, unknown>
	// Both by the page's own clock, in milliseconds.
	readonly from: number
	readonly ms: number
	readonly parent?: Tracer.Span
}

export class Spans {
	// Tells one play from another, and nobody from anybody.
	readonly play: string
	private readonly clock: Clock.Clock
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly tracer: Tracer.Tracer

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
		return new Spans({
			clock,
			play: number.toString(36),
			run: effect => {
				run(effect)
			},
			tracer
		})
	})

	tell(name: string, told: SpanOptions) {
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

	// Only its longest steps are spans, so that what a page left at once has to send stays small. The numbers tell all.
	tellSteps(parent: Tracer.Span, from: number, msOf: (step: number) => number) {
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

	say(span: Tracer.Span, message: string, attributes: Attributes = {}) {
		this.run(Effect.logInfo(message).pipe(Effect.annotateLogs(attributes), Effect.withParentSpan(span)))
	}
}
