// The one place that writes what the watch knows as spans: they are told after they ended, so they name their own times.
import {Clock, Context, Duration, Effect, Exit, FiberSet, Option, Predicate, Random, Record} from 'effect'
import type {Tracer} from 'effect'

import {larger} from '#rules/math.ts'

export type Attributes = Readonly<Record<string, boolean | number | string>>

// The numbers of one thing, under its name.
export function under(name: string, told: Readonly<Record<string, number>>) {
	return Record.mapKeys(told, key => `${name}.${key}`)
}

export type SpanOptions = {
	readonly attributes?: Attributes
	readonly exit?: Exit.Exit<void, unknown>
	// Both by the page's own clock, in milliseconds.
	readonly from: number
	readonly ms: number
	readonly parent?: Tracer.Span
}

export type Spans = Effect.Success<typeof makeSpans>
export const makeSpans = Effect.gen(function* () {
	const run = yield* FiberSet.makeRuntime()
	const clock = yield* Clock.Clock
	const tracer = yield* Effect.tracer
	// Tells one play from another, and nobody from anybody.
	const play = (yield* Random.nextIntBetween(36 ** 4, 36 ** 5)).toString(36)
	return {
		play,
		say(span: Tracer.Span, message: string) {
			run(Effect.withParentSpan(Effect.logInfo(message), span))
		},
		tell(name: string, told: SpanOptions) {
			const start =
				clock.currentTimeNanosUnsafe() -
				Duration.toNanosUnsafe(Duration.millis(larger(0, performance.now() - told.from)))
			const span = tracer.span({
				annotations: Context.empty(),
				kind: 'client',
				links: [],
				name,
				parent: Option.fromUndefinedOr(told.parent),
				root: Predicate.isUndefined(told.parent),
				sampled: true,
				startTime: start
			})
			for (const entry of Record.toEntries({...told.attributes, play})) span.attribute(entry[0], entry[1])
			span.end(start + Duration.toNanosUnsafe(Duration.millis(larger(0, told.ms))), told.exit ?? Exit.void)
			return span
		}
	}
})
