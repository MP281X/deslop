import {
	Array,
	Context,
	Duration,
	Effect,
	Exit,
	Function,
	Layer,
	MutableHashMap,
	MutableList,
	Option,
	Predicate,
	Queue,
	Stream,
	Tracer,
	pipe
} from 'effect'

import {outcomeOf} from '#shared/metrics.ts'
import {detached, withOutcome} from '#shared/spans.ts'

// A round this long is recorded for that alone.
const SLOW = Duration.seconds(1)

// Marks the span a round starts with.
const Leads = Context.Reference<boolean>('@deslop/runtime/server/rounds/Leads', {defaultValue: Function.constFalse})

// Nobody asked for a round, and most find nothing to do: recorded like a request, they were half of what Scope kept. Its trace is held back until it ends, then exported whole when it changed something, failed or warned anywhere inside or was slow, else let go. What it logs and its SQL's durations count all the same, so this goes under what measures them.
export const layerRounds = Layer.effect(
	Tracer.Tracer,
	Effect.map(Effect.tracer, inner => {
		// `kept` is open until the round ends, and `worth` whether something in it already says to keep it.
		type Trace = {readonly held: MutableList.MutableList<() => void>; kept: Option.Option<boolean>; worth: boolean}
		const traces = MutableHashMap.empty<string, Trace>()
		return Tracer.make({
			context: inner.context,
			span: options => {
				const span = inner.span(options)
				const leads = Context.get(options.annotations, Leads)
				if (leads) {
					MutableHashMap.set(traces, span.traceId, {
						held: MutableList.make<() => void>(),
						kept: Option.none(),
						worth: false
					})
				}
				const trace = Option.getOrUndefined(MutableHashMap.get(traces, span.traceId))
				if (Predicate.isUndefined(trace)) return span
				const end = span.end.bind(span)
				const event = span.event.bind(span)
				// A step that failed and was passed over leaves only its warning.
				span.event = (name, startTime, attributes) => {
					if (Array.contains(['WARN', 'ERROR', 'FATAL'], attributes?.['effect.logLevel'])) trace.worth = true
					event(name, startTime, attributes)
				}
				span.end = (endTime, exit) => {
					if (Exit.isFailure(exit) && outcomeOf(exit) !== 'interrupted') trace.worth = true
					if (leads) {
						const slow = Duration.isGreaterThan(Duration.nanos(endTime - options.startTime), SLOW)
						const kept = trace.worth || slow || span.attributes.get('changed') === true
						trace.kept = Option.some(kept)
						MutableHashMap.remove(traces, span.traceId)
						if (kept) Array.forEach(MutableList.takeAll(trace.held), release => release())
					}
					// What outlives its round goes the way the round went.
					Option.match(trace.kept, {
						onNone: () => MutableList.append(trace.held, () => end(endTime, exit)),
						onSome: kept => {
							if (kept) end(endTime, exit)
						}
					})
				}
				return span
			}
		})
	})
)

// One round as a trace of its own, kept by the rule above: `changed` says whether what it answered is news. For a round that something else sets off; `everySoOften` runs one on a timer.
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
		{annotations: Context.make(Leads, true), attributes: options.attributes}
	)
}

// The one way a server does something every so often: at start, then `every` after the last round ended, and at once when `when` says so, however often it did meanwhile. `work` answers whether it changed something. A round that fails is logged, and the next still comes.
export const everySoOften = Effect.fn('Rounds.everySoOften')(function* <E, R, R2 = never>(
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
