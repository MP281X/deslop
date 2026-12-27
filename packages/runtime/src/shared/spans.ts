import {
	Array,
	Cause,
	Clock,
	Effect,
	Exit,
	Function,
	Layer,
	MutableList,
	Option,
	Predicate,
	References,
	Tracer
} from 'effect'
import type {Context} from 'effect'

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
export function withOutcome<A, E, R>(effect: Effect.Effect<A, E, R>) {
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
) {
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

const answers = new WeakSet<object>()

// Marks an error as an answer, such as a page that is gone, and no failure of the app that asked; one that stands for another is an answer only where that was.
export function answered<E extends object>(error: E, cause: Option.Option<object> = Option.none()) {
	if (Option.match(cause, {onNone: Function.constTrue, onSome: found => answers.has(found)})) answers.add(error)
	return error
}

// Marks the span under way as answered where `error` is, for one a library ends with an error of its own making.
export function answersHere(error: object) {
	return Effect.map(
		Effect.option(Effect.currentSpan),
		Option.map(span => answered(span, Option.some(error)))
	)
}

export function layerSpans(
	wrap: (make: (options: Parameters<Tracer.Tracer['span']>[0]) => Tracer.Span) => Tracer.Tracer['span']
) {
	return Layer.effect(
		Tracer.Tracer,
		Effect.map(Effect.tracer, inner =>
			Tracer.make({context: inner.context, span: wrap(options => inner.span(options))})
		)
	)
}

// For a library that ends its span as failed before anyone judged the answer, as the HTTP client does at the headers of a 4xx or 5xx: a tracer whose spans stay open until the scope closes. Work that succeeded could use the answer, such as a 404 that says a page is gone, so it is no failure; a failed read fails the span even after a 200.
export const scopedSpans = Effect.gen(function* () {
	const ends = MutableList.make<(at: bigint, whole: Exit.Exit<unknown, unknown>) => void>()
	yield* Effect.addFinalizer(whole =>
		Effect.map(Clock.currentTimeNanos, at => {
			const exit = Exit.isSuccess(whole) ? Exit.void : whole
			for (const end of MutableList.takeAll(ends)) end(at, exit)
		})
	)
	const inner = yield* Effect.tracer
	return Tracer.make({
		context: inner.context,
		span: options => {
			const span = inner.span(options)
			const end = span.end.bind(span)
			span.end = (_, headers) => {
				// A body deadline interrupts the read. Keep an HTTP failure already known at the headers.
				MutableList.append(ends, (at, read) =>
					end(at, Exit.isFailure(read) && Exit.isFailure(headers) ? headers : read)
				)
			}
			return span
		}
	})
})

// The spans an answer passes through say why and end without failing, so Scope counts only the app's own failures.
export const layerAnswers = layerSpans(make => options => {
	const span = make(options)
	const end = span.end.bind(span)
	span.end = (endTime, exit) => {
		// A failure of the app's own beside an answer still counts.
		const answer = Option.filter(
			Exit.findErrorOption(exit),
			() =>
				Exit.isFailure(exit) &&
				Array.every(
					exit.cause.reasons,
					reason =>
						Cause.isInterruptReason(reason) ||
						(Cause.isFailReason(reason) &&
							(answers.has(span) || (Predicate.isObject(reason.error) && answers.has(reason.error))))
				)
		)
		Option.map(answer, error => {
			span.attribute('failure', Predicate.hasProperty(error, 'message') ? error.message : 'answered')
		})
		end(endTime, Option.isSome(answer) ? Exit.void : exit)
	}
	return span
})
