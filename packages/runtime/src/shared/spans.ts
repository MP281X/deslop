import {Cause, Effect, Exit, Function, Option, Predicate, References} from 'effect'
import type {Context, Tracer} from 'effect'

// What work ended as: ok, the failure's own tag, interrupted, or defect for a crash.
export function outcomeOf(exit: Exit.Exit<unknown, unknown>) {
	if (Exit.isSuccess(exit)) return 'ok'
	if (Cause.hasInterruptsOnly(exit.cause)) return 'interrupted'
	return Option.match(Cause.findErrorOption(exit.cause), {
		onNone: Function.constant('defect'),
		onSome: error => (Predicate.hasProperty(error, '_tag') && Predicate.isString(error._tag) ? error._tag : 'failed')
	})
}

// Marks the current span with how its work ended, which Scope counts it by; apply it inside the span, never outside.
export function withOutcome<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
	return Effect.onExit(effect, exit => Effect.annotateCurrentSpan('outcome', outcomeOf(exit)))
}

// Runs background work as a trace of its own, linked to the span that started it; the trigger's inherited annotations, links and log fields stay on the trigger.
export function detached<A, E, R>(
	name: string,
	effect: Effect.Effect<A, E, R>,
	options: {
		// Said to the tracer about this span alone.
		readonly annotations?: Context.Context<never> | undefined
		readonly attributes?: Record<string, unknown> | undefined
		// An unsampled trace is never exported.
		readonly sampled?: boolean | undefined
		readonly trigger?: Tracer.AnySpan | undefined
	} = {}
): Effect.Effect<A, E, R> {
	return Effect.flatMap(
		Predicate.isUndefined(options.trigger)
			? Effect.option(Effect.currentParentSpan)
			: Effect.succeedSome(options.trigger),
		trigger =>
			effect.pipe(
				Effect.withSpan(name, {
					annotations: options.annotations,
					attributes: options.attributes,
					links: Option.toArray(Option.map(trigger, span => ({attributes: {'link.type': 'follows-from'}, span}))),
					root: true,
					sampled: options.sampled
				}),
				Effect.provideService(References.TracerSpanAnnotations, {}),
				Effect.provideService(References.TracerSpanLinks, []),
				Effect.provideService(References.CurrentLogAnnotations, {})
			)
	)
}
