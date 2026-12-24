import {
	Array,
	Context,
	Duration,
	Effect,
	Exit,
	Function,
	Layer,
	MutableList,
	MutableRef,
	Option,
	Queue,
	Stream,
	Tracer,
	pipe
} from 'effect'

import {detached, outcomeOf, withOutcome} from '#shared/spans.ts'

// A round this long is recorded for that alone.
const SLOW = Duration.seconds(1)

// Marks the span a round starts with.
const Leads = Context.Reference<boolean>('@deslop/runtime/server/rounds/Leads', {defaultValue: Function.constFalse})

// A trace this long is kept without waiting for its end, so neither memory nor the exporter's queue holds more. A stream, open for days, is judged this many steps at a time instead.
const HELD = 1000

// A trace held back until its first span ends.
type Held = {
	ended: boolean
	readonly held: MutableList.MutableList<() => void>
	// Open until it ends, and `worth` whether something in it already says to keep it.
	readonly kept: MutableRef.MutableRef<Option.Option<boolean>>
	lead: Option.Option<Tracer.Span>
	// Whether an earlier part of a stream was kept, so the stream itself is too.
	told: boolean
	worth: boolean
}

// The held trace a span belongs to, which those started inside it read from it.
const Holding = Context.Reference<Option.Option<Held>>('@deslop/runtime/server/rounds/Holding', {
	defaultValue: Option.none
})

// Held open on purpose, so its length says nothing.
function isStream(trace: Held) {
	return Option.exists(trace.lead, span => span.attributes.get('rpc.stream') === true)
}

function decide(trace: Held, options: {readonly kept: boolean}) {
	MutableRef.set(trace.kept, Option.some(options.kept))
	const held = MutableList.takeAll(trace.held)
	if (options.kept) Array.forEach(held, release => release())
}

// Nobody asked for a round, and most find nothing to do: recorded like a request, they were half of what Scope kept. Its trace is held back until it ends, then exported whole when it changed something, failed or warned anywhere inside or was slow, else let go. What it logs is sent all the same. With `everything`, an app holds whatever it does by the same rule, requests too.
export function layerRounds(app: {readonly everything: boolean}) {
	return Layer.effect(
		Tracer.Tracer,
		Effect.map(Effect.tracer, inner =>
			Tracer.make({
				context: inner.context,
				span: options => {
					const inside = pipe(
						options.parent,
						Option.flatMap(parent => Context.get(parent.annotations, Holding)),
						Option.filter(trace => !trace.ended)
					)
					const leads = Context.get(options.annotations, Leads) || (app.everything && Option.isNone(inside))
					if (!leads && Option.isNone(inside)) return inner.span(options)
					const trace = pipe(
						inside,
						Option.filter(() => !leads),
						Option.getOrElse(
							// oxlint-disable-next-line @deslop/lint/no-redundant-annotation -- What it holds changes until it ends.
							(): Held => ({
								ended: false,
								held: MutableList.make(),
								kept: MutableRef.make(Option.none()),
								lead: Option.none(),
								told: false,
								worth: false
							})
						)
					)
					const span = inner.span({
						...options,
						annotations: Context.add(options.annotations, Holding, Option.some(trace))
					})
					if (leads) trace.lead = Option.some(span)
					// Unsampled until it is kept, so an app this one calls records no answer to what is let go. A request's own span calls nobody, and says its route and status only while sampled.
					const sampling: {sampled: boolean} = span
					sampling.sampled = options.kind === 'server'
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
							trace.ended = true
							const slow = !isStream(trace) && Duration.isGreaterThan(Duration.nanos(endTime - options.startTime), SLOW)
							const changed = span.attributes.get('changed') === true
							if (Option.isNone(MutableRef.get(trace.kept))) {
								decide(trace, {kept: trace.worth || trace.told || slow || changed})
							}
						}
						function release() {
							sampling.sampled = true
							end(endTime, exit)
						}
						// What outlives it goes the way it went.
						Option.match(MutableRef.get(trace.kept), {
							onNone: () => {
								MutableList.append(trace.held, release)
								if (trace.held.length < HELD) return
								if (!isStream(trace)) return decide(trace, {kept: true})
								const held = MutableList.takeAll(trace.held)
								if (!trace.worth) return
								Array.forEach(held, step => step())
								trace.told = true
								trace.worth = false
							},
							onSome: kept => {
								if (kept) release()
							}
						})
					}
					return span
				}
			})
		)
	)
}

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
