import {Context, Effect, Function, Layer, MutableRef, Option, Predicate, Queue, Stream, pipe} from 'effect'
import type {Duration, Tracer} from 'effect'

import {detached, layerSpans, outcomeOf, withOutcome} from '#shared/spans.ts'

// Only bare layer construction belongs to startup. Installing ParentSpan instead would also parent
// requests and background fibers that live for the lifetime of the server.
const Startup = Context.Reference('@deslop/runtime/server/rounds/Startup', {
	defaultValue: () => MutableRef.make(Option.none<Tracer.Span>())
})

export const layerStartup = Layer.unwrap(
	Effect.sync(() => {
		const active = MutableRef.make(Option.none<Tracer.Span>())
		return Layer.merge(
			Layer.succeed(Startup, active),
			layerSpans(make => options => {
				// A caller exporting no trace has no parent for our work to join.
				if (!options.sampled && Option.exists(options.parent, Predicate.isTagged('ExternalSpan'))) {
					return make({...options, parent: Option.none(), sampled: true})
				}
				return Option.isNone(options.parent) && !options.root && options.kind !== 'server' && options.sampled
					? make({...options, parent: MutableRef.get(active)})
					: make(options)
			})
		)
	})
)

// oxlint-disable-next-line @deslop/lint/service-method-span -- useSpan creates Server.start without installing ParentSpan.
export const starting = Effect.fnUntraced(function* <A, E, R>(work: Effect.Effect<A, E, R>) {
	const active = yield* Startup
	return yield* Effect.useSpan('Server.start', {root: true}, span => {
		MutableRef.set(active, Option.some(span))
		return Effect.onExit(work, exit => {
			MutableRef.set(active, Option.none())
			span.attribute('outcome', outcomeOf(exit))
			return Effect.void
		})
	})
})

// A round set off by other work; everySoOften runs one on a timer.
export function round<A, E, R>(
	name: string,
	options: {
		readonly attributes?: Record<string, unknown> | undefined
		readonly changed: (answer: NoInfer<A>) => boolean
	},
	work: Effect.Effect<A, E, R>
) {
	return detached(
		name,
		withOutcome(Effect.tap(work, answer => Effect.annotateCurrentSpan('changed', options.changed(answer)))),
		{attributes: {...options.attributes, 'server.round': true}}
	)
}

// The one way a server does something every so often: at start, then `every` after the last round ended, and at once when `when` says so, however often it did meanwhile. `work` answers whether it changed something. A round that fails is logged, and the next still comes.
export const everySoOften = Effect.fnUntraced(function* <E, R, R2 = never>(
	name: string,
	options: {
		readonly every: Duration.Input
		readonly failed: string
		readonly when?: Stream.Stream<unknown, never, R2> | undefined
	},
	work: Effect.Effect<boolean, E, R>
) {
	const wake = yield* Queue.sliding<void>(1)
	yield* pipe(
		options.when ?? Stream.empty,
		Stream.runForEach(() => Queue.offer(wake, undefined)),
		Effect.forkScoped
	)
	// oxlint-disable-next-line @deslop/lint/every-so-often -- This is everySoOften.
	yield* round(name, {changed: Function.identity}, work).pipe(
		Effect.ignoreCause({log: 'Warn', message: options.failed}),
		Effect.andThen(Effect.timeoutOption(Queue.take(wake), options.every)),
		Effect.forever,
		Effect.forkScoped
	)
})
