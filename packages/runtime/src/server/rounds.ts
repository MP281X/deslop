import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	Function,
	Layer,
	MutableList,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Stream,
	Struct,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {CHANGES_PATH, IDENTIFY_PATH} from '#shared/auth.ts'
import {MCP_PATH, RUNTIME_PATH} from '#shared/schema.ts'
import {detached, layerSpans, outcomeOf, withOutcome} from '#shared/spans.ts'

// A round this long is recorded for that alone.
const SLOW = Duration.seconds(1)

// The requests programs send each other by themselves: which release answers, who a caller is, when sessions end, and an agent connecting.
export const HANDSHAKES = [`GET ${RUNTIME_PATH}`, `POST ${IDENTIFY_PATH}`, `GET ${CHANGES_PATH}`, `POST ${MCP_PATH}`]

// Marks the span a round starts with, and whether it is the server's startup round.
const Leads = Context.Reference('@deslop/runtime/server/rounds/Leads', {defaultValue: Function.constFalse})
const StartingLead = Context.Reference('@deslop/runtime/server/rounds/StartingLead', {
	defaultValue: Function.constFalse
})

// A trace this long is kept without waiting for its end, so neither memory nor the exporter's queue holds more. A stream, open for days, is judged this many steps at a time instead.
const HELD = 1000

// A trace held back until its first span ends.
type Held = {
	ended: boolean
	// One of the requests programs send each other by themselves.
	readonly handshake: boolean
	readonly held: MutableList.MutableList<() => void>
	// Open until it ends, and `worth` whether something in it already says to keep it.
	readonly kept: MutableRef.MutableRef<Option.Option<boolean>>
	lead: Option.Option<Tracer.Span>
	// Whether this trace is `Server.start`, whose late-finishing children must still be judged on their own.
	readonly startup: boolean
	// Whether an earlier part of a stream was kept, so the stream itself is too.
	told: boolean
	worth: boolean
}

// The held trace a span belongs to, which those started inside it read from it.
const Holding = Context.Reference<Option.Option<Held>>('@deslop/runtime/server/rounds/Holding', {
	defaultValue: Option.none
})

// The held trace of a server's start while its layers are still being built, so bare startup spans join it without leaving a parent on forked fibers or request handlers.
const Startup = Context.Reference<Option.Option<MutableRef.MutableRef<Option.Option<Held>>>>(
	'@deslop/runtime/server/rounds/Startup',
	{defaultValue: Option.none}
)

// Held open on purpose, so its length says nothing.
function isStream(trace: Held) {
	return Option.exists(trace.lead, span => span.attributes.get('rpc.stream') === true)
}

function decide(trace: Held, options: {readonly kept: boolean}) {
	MutableRef.set(trace.kept, Option.some(options.kept))
	const held = MutableList.takeAll(trace.held)
	if (options.kept) Array.forEach(held, release => release())
}

// Bare startup work joins the start, but a request, a root or a new round stands alone.
function inherited(options: Parameters<Tracer.Tracer['span']>[0], active: Option.Option<Held>) {
	if (
		Option.isNone(options.parent) &&
		!options.root &&
		options.kind !== 'server' &&
		!Context.get(options.annotations, Leads) &&
		options.sampled &&
		Option.exists(active, trace => !trace.ended)
	) {
		return {inside: active, parent: Option.flatMap(active, Struct.get('lead'))}
	}
	return {
		inside: pipe(
			options.parent,
			Option.flatMap(parent => Context.get(parent.annotations, Holding)),
			Option.filter(trace => !trace.ended)
		),
		parent: options.parent
	}
}

function roleOf(
	options: Parameters<Tracer.Tracer['span']>[0],
	inside: Option.Option<Held>,
	app: {readonly everything: boolean}
) {
	// One that a caller lets go stands on its own here, so what went wrong on this side is still sent.
	const handshake =
		!app.everything &&
		Option.isNone(inside) &&
		Array.contains(HANDSHAKES, options.name) &&
		!Option.exists(options.parent, Struct.get('sampled'))
	return {
		handshake,
		leads: Context.get(options.annotations, Leads) || handshake || (app.everything && Option.isNone(inside))
	}
}

// A refused request ends without failing, and says only so. A stream says it whenever its client leaves.
function isRefused(trace: Held, span: Tracer.Span, kind: Tracer.SpanKind) {
	const status = span.attributes.get('http.response.status_code')
	return (
		(span.attributes.has('rpc.status_code') && !isStream(trace)) ||
		(kind === 'server' && Predicate.isNumber(status) && status >= 400)
	)
}

function finish(trace: Held, span: Tracer.Span, options: {readonly slow: boolean}) {
	if (Option.isSome(MutableRef.get(trace.kept))) return
	decide(trace, {kept: trace.worth || trace.told || options.slow || span.attributes.get('changed') === true})
}

// Nobody asked for a round, and most find nothing to do: recorded like a request, they were half of what Scope kept. Its trace is held back until it ends, then exported whole when it changed something, failed or warned anywhere inside or was slow, else let go. What it logs is sent all the same. A handshake is held alike, and sent too when it was refused or an agent used something through it. With `everything`, an app holds whatever it does by the same rule, requests too.
export function layerRounds(app: {readonly everything: boolean}) {
	const active = MutableRef.make(Option.none<Held>())
	return Layer.merge(
		Layer.succeed(Startup, Option.some(active)),
		layerSpans(make => options => {
			const origin = inherited(options, MutableRef.get(active))
			const role = roleOf(options, origin.inside, app)
			if (!role.leads && Option.isNone(origin.inside)) return make(options)
			const trace = pipe(
				origin.inside,
				Option.filter(() => !role.leads),
				Option.getOrElse(
					// oxlint-disable-next-line @deslop/lint/no-redundant-annotation -- What it holds changes until it ends.
					(): Held => ({
						ended: false,
						handshake: role.handshake,
						held: MutableList.make(),
						kept: MutableRef.make(Option.none()),
						lead: Option.none(),
						startup: Context.get(options.annotations, StartingLead),
						told: false,
						worth: false
					})
				)
			)
			const span = make({
				...options,
				annotations: Context.add(options.annotations, Holding, Option.some(trace)),
				parent: origin.parent
			})
			if (role.leads) {
				trace.lead = Option.some(span)
				// Tells Scope that no kept success here is no sign of failing. A handshake's steps are kept with the requests that take them.
				if (!role.handshake) span.attribute('quiet.dropped', true)
			}
			// Unsampled until it is kept, so an app this one calls records no answer to what is let go. A request's own span calls nobody, and says its route and status only while sampled.
			const sampling: {sampled: boolean} = span
			sampling.sampled = options.kind === 'server' || Option.contains(MutableRef.get(trace.kept), true)
			const end = span.end.bind(span)
			const event = span.event.bind(span)
			const ownWorth = MutableRef.make(false)
			// A step that failed and was passed over leaves only its warning.
			span.event = (name, startTime, attributes) => {
				if (Array.contains(['WARN', 'ERROR', 'FATAL'], attributes?.['effect.logLevel'])) {
					trace.worth = true
					MutableRef.set(ownWorth, true)
				}
				event(name, startTime, attributes)
			}
			span.end = (endTime, exit) => {
				if (Exit.isFailure(exit) && outcomeOf(exit) !== 'interrupted') {
					trace.worth = true
					MutableRef.set(ownWorth, true)
				}
				if ((trace.handshake || app.everything) && isRefused(trace, span, options.kind)) trace.worth = true
				const slow = !isStream(trace) && Duration.isGreaterThan(Duration.nanos(endTime - options.startTime), SLOW)
				if (role.leads) {
					trace.ended = true
					finish(trace, span, {slow})
				}
				function release() {
					sampling.sampled = true
					end(endTime, exit)
				}
				// What begins under it later, or outlives it, goes the way it went — except a startup child that outlives a clean start and fails, warns or is slow itself.
				sampling.sampled = false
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
						if (kept || (!role.leads && trace.startup && (MutableRef.get(ownWorth) || slow))) release()
					}
				})
			}
			return span
		})
	)
}

// Holds a server's startup as one round without setting a parent span on forked fibers or request handlers: a clean, fast start sends nothing, while one that fails, warns or is slow still shows whole.
// oxlint-disable-next-line @deslop/lint/service-method-span -- Creates Server.start directly via tracer.span so ParentSpan is not inherited by forked fibers or request handlers.
export const starting = Effect.fnUntraced(function* <A, E, R>(work: Effect.Effect<A, E, R>) {
	const found = yield* Startup
	if (Option.isNone(found)) return yield* work
	const active = found.value
	const tracer = yield* Effect.tracer
	return yield* Effect.acquireUseRelease(
		Effect.map(Clock.currentTimeNanos, startTime => {
			const span = tracer.span({
				annotations: Context.add(Context.make(Leads, true), StartingLead, true),
				kind: 'internal',
				links: [],
				name: 'Server.start',
				parent: Option.none(),
				root: true,
				sampled: true,
				startTime
			})
			MutableRef.set(active, Context.get(span.annotations, Holding))
			return span
		}),
		() => work,
		(span, exit) =>
			Effect.map(Clock.currentTimeNanos, endTime => {
				MutableRef.set(active, Option.none())
				span.attribute('outcome', outcomeOf(exit))
				span.end(endTime, exit)
			})
	)
})

// Keeps the handshake under way, whatever comes of it: an agent uses something through it, which makes it a request.
export const keepHandshake = Effect.map(Effect.option(Effect.currentSpan), current =>
	pipe(
		current,
		Option.flatMap(span => Context.get(span.annotations, Holding)),
		Option.filter(Struct.get('handshake')),
		Option.map(trace => decide(trace, {kept: true}))
	)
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
