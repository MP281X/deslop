import {Cause, Effect, Exit, Function, Option, Predicate, References} from 'effect'
import type {Tracer} from 'effect'

// Marks the current span with how its work ended, `ok` or the failure's tag; apply it inside the span, never outside.
export function withOutcome<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
	return Effect.onExit(effect, exit =>
		Effect.annotateCurrentSpan(
			'outcome',
			Exit.match(exit, {
				onFailure: cause =>
					Option.match(Cause.findErrorOption(cause), {
						onNone: Function.constant('failed'),
						onSome: error =>
							Predicate.isObject(error) && Predicate.hasProperty(error, '_tag') && Predicate.isString(error._tag)
								? error._tag
								: 'failed'
					}),
				onSuccess: Function.constant('ok')
			})
		)
	)
}

// Runs background work as a trace of its own, linked to the span that started it; the trigger's inherited annotations, links and log fields stay on the trigger.
export function detached<A, E, R>(
	name: string,
	effect: Effect.Effect<A, E, R>,
	options: {
		readonly attributes?: Record<string, unknown> | undefined
		readonly trigger?: Tracer.AnySpan | undefined
	} = {}
): Effect.Effect<A, E, R> {
	return Effect.flatMap(
		options.trigger === undefined ? Effect.option(Effect.currentParentSpan) : Effect.succeedSome(options.trigger),
		trigger =>
			effect.pipe(
				Effect.withSpan(name, {
					attributes: options.attributes,
					links: Option.toArray(Option.map(trigger, span => ({attributes: {'link.type': 'follows-from'}, span}))),
					root: true
				}),
				Effect.provideService(References.TracerSpanAnnotations, {}),
				Effect.provideService(References.TracerSpanLinks, []),
				Effect.provideService(References.CurrentLogAnnotations, {})
			)
	)
}
