import {
	Array,
	Cause,
	Clock,
	Duration,
	Effect,
	Exit,
	MutableRef,
	Option,
	Predicate,
	References,
	Schedule,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {HttpClientError} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {trackOutage} from '#client/outage.ts'
import {AuthError, isDenied} from '#shared/auth.ts'
import {NoteCall} from '#shared/rpc.ts'
import type {ReadCall} from '#shared/rpc.ts'
import {FirstValueSink} from '#shared/telemetry.ts'

// How the server words a method it does not know or a question it cannot read, the only ones it answers with these words.
const UNREAD_QUESTION = /^(?:Unknown request tag|Expected |Missing key|Unexpected key)/u

// Whether a failure is a refusal, which only a sign-in or a grant mends.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- every read fails with its own union; this narrows each to AuthError before reading it.
function isRefusal(error: unknown) {
	return Schema.is(AuthError)(error) && isDenied(error)
}

function isDeniedReason(reason: Cause.Reason<unknown>) {
	return Cause.isFailReason(reason) && isRefusal(reason.error)
}

function denials<E>(cause: Cause.Cause<E>) {
	const reasons = Array.filter(cause.reasons, isDeniedReason)
	if (Array.isArrayEmpty(reasons)) return Option.none()
	return Option.some(Cause.fromReasons(reasons))
}

// Whether a failure clears up on its own: a dropped or unanswered transport, or an authorization outage; never a refusal, a domain failure or a frame the client cannot read.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- every read and stream fails with its own union; this narrows each to AuthError or RpcClientError before reading it.
export function isDropped(error: unknown) {
	if (Schema.is(AuthError)(error)) return error.reason === 'Unavailable'
	return Schema.is(RpcClientError.RpcClientError)(error) && !Schema.is(RpcClientError.RpcClientDefect)(error.reason)
}

// Whether a failure is an outage and nothing else.
export function isOutage(cause: Cause.Cause<unknown>) {
	return Array.every(cause.reasons, reason => Cause.isFailReason(reason) && isDropped(reason.error))
}

// Whether a failure holds a refusal: a sign-in the server no longer accepts or access it does not grant.
export function isDeniedCause(cause: Cause.Cause<unknown>) {
	return Option.isSome(denials(cause))
}

// Every reason is asked: a saved copy's comes before the live refusal behind it.
export function needsSignInCause(cause: Cause.Cause<unknown>) {
	return Array.some(
		cause.reasons,
		reason => Cause.isFailReason(reason) && Schema.is(AuthError)(reason.error) && reason.error.reason === 'SignIn'
	)
}

// Whether a read's stream answered and runs on: one asked anew after an outage shows what it kept, and has not answered yet.
export function isLive(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isSuccess(read) && read.waiting
}

// The failure a screen shows in place of a read's content: any refusal, or an outage with nothing kept.
export function blockingFailure<A, E>(result: AsyncResult.AsyncResult<A, E>) {
	if (!AsyncResult.isFailure(result)) return Option.none<Cause.Cause<E>>()
	if (!isDeniedCause(result.cause) && Option.isSome(result.previousSuccess)) return Option.none<Cause.Cause<E>>()
	return Option.some(result.cause)
}

// An atom's live read keeps its last value through an outage, reopens by itself and clears it on a refusal, which only a real emission lifts.
export function keepValueThroughOutages<A, E, R>(
	get: {
		self: () => Option.Option<AsyncResult.AsyncResult<NoInfer<A>, NoInfer<E>>>
		setSelf: (result: AsyncResult.AsyncResult<NoInfer<A>, NoInfer<E>>) => void
	},
	source: Stream.Stream<A, E, R>
) {
	const denied = MutableRef.make(
		pipe(
			get.self(),
			Option.filter(AsyncResult.isFailure),
			Option.flatMap(result => denials(result.cause))
		)
	)
	function gated(cause: Cause.Cause<E>) {
		return Option.match(MutableRef.get(denied), {
			onNone: () => cause,
			onSome: refusal =>
				Cause.fromReasons([...refusal.reasons, ...Array.filter(cause.reasons, reason => !isDeniedReason(reason))])
		})
	}
	const misses = trackOutage()
	// Whether the server was last found out of reach, with no answer since.
	const outage = MutableRef.make(false)
	// The first call made since the last miss with when it was made, and whether an answer came since.
	const first = MutableRef.make(Option.none<ReadCall & {readonly start: bigint}>())
	const answered = MutableRef.make(false)
	const reopened = MutableRef.make<Effect.Effect<void>>(Effect.never)
	// How long the read last waited to be asked again, which is no sleep of the app.
	const waits = MutableRef.make(0n)
	// A read waiting to be asked again is asked at once when its connection opens.
	function untilReopened<Output, Input, Failure, Env>(schedule: Schedule.Schedule<Output, Input, Failure, Env>) {
		return Schedule.modifyDelay(schedule, step =>
			pipe(
				Effect.suspend(() => {
					MutableRef.set(waits, Duration.toNanosUnsafe(step.duration))
					return MutableRef.get(reopened)
				}),
				Effect.timeoutOption(step.duration),
				Effect.as(Duration.zero)
			)
		)
	}
	const observed = Stream.tapCause(source, cause =>
		Effect.gen(function* () {
			const now = yield* Clock.currentTimeNanos
			const call = MutableRef.getAndSet(first, Option.none())
			MutableRef.set(answered, false)
			MutableRef.set(outage, isOutage(cause))
			const refusals = denials(cause)
			if (Option.isSome(refusals)) MutableRef.set(denied, refusals)
			const failure = gated(cause)
			if (Option.isSome(MutableRef.get(denied))) {
				get.setSelf(AsyncResult.failure(failure))
				return
			}
			const start = Option.match(call, {onNone: () => now, onSome: Struct.get('start')})
			if (!misses.missed(start - MutableRef.get(waits), now)) return
			get.setSelf(AsyncResult.failureWithPrevious(failure, {previous: get.self()}))
		})
	)
	return Stream.unwrap(
		Effect.gen(function* () {
			// Asked anew, as someone comes back, an outage found earlier has to be found again before it shows.
			const kept = pipe(
				get.self(),
				Option.filter(AsyncResult.isFailure),
				Option.filter(result => isOutage(result.cause)),
				Option.flatMap(Struct.get('previousSuccess'))
			)
			if (Option.isSome(kept)) {
				get.setSelf(AsyncResult.success(kept.value.value, {timestamp: kept.value.timestamp}))
			}
			const clock = yield* Clock.Clock
			const start = clock.currentTimeNanosUnsafe()
			const sink = yield* FirstValueSink
			const parent = yield* Effect.option(Effect.currentParentSpan)
			const sampled = (yield* References.TracerEnabled) && !Option.exists(parent, span => !span.sampled)
			const useful = MutableRef.make(false)
			return observed.pipe(
				Stream.tap(
					Effect.fnUntraced(function* () {
						MutableRef.set(answered, true)
						if (sampled && !MutableRef.getAndSet(useful, true)) {
							const call = MutableRef.get(first)
							yield* sink({
								call: Option.flatMap(call, Struct.get('span')),
								end: yield* Clock.currentTimeNanos,
								kept: Option.none(),
								method: Option.map(call, Struct.get('method')),
								name: 'Read.firstValue',
								// Reconnecting is no part of what the server took.
								start: Option.match(call, {onNone: () => start, onSome: Struct.get('start')})
							})
						}
					})
				),
				Stream.provideService(
					NoteCall,
					Option.some(call => {
						// An outage is recorded once, by the call that met it: a read that can't reopen asks again each second. Any other failure, as a refusal or an answer it can't read, is recorded, and the server records its own side.
						for (const span of MutableRef.get(outage) ? Option.toArray(call.span) : []) {
							const sampling: {sampled: boolean} = span
							const end = span.end.bind(span)
							span.end = (at, exit) => {
								if (Exit.isFailure(exit) && !MutableRef.get(answered) && isOutage(exit.cause)) {
									sampling.sampled = false
								}
								end(at, exit)
							}
						}
						MutableRef.set(reopened, call.reopened)
						MutableRef.update(
							first,
							Option.orElse(() => Option.some({...call, start: clock.currentTimeNanosUnsafe()}))
						)
					})
				),
				// Each second after a dropped transport or an authorization outage, and after any other failure but a refusal from 2 seconds, doubling up to a minute: a read comes back by itself, never by a Retry.
				// oxlint-disable-next-line @deslop/lint/retry-policy -- a live subscription reopens for the page's whole life, so its cadence is its bound.
				Stream.retry($ =>
					untilReopened(Schedule.while($(Schedule.spaced('1 second')), metadata => isDropped(metadata.input)))
				),
				// oxlint-disable-next-line @deslop/lint/retry-policy -- a live subscription reopens for the page's whole life; the backoff caps at a minute.
				Stream.retry($ =>
					untilReopened(
						Schedule.while(
							$(Schedule.min([Schedule.exponential('2 seconds'), Schedule.spaced('1 minute')])),
							metadata => !isRefusal(metadata.input)
						)
					)
				),
				Stream.tap(() =>
					Effect.sync(() => {
						MutableRef.set(denied, Option.none())
						misses.answered()
						MutableRef.set(outage, false)
					})
				),
				Stream.catchCause(cause => Stream.failCause(gated(cause)))
			)
		})
	)
}

// Whether this app and its server no longer speak the same contract, which only the app's update mends: the server does not know the method or cannot read what it was asked, or the app cannot read the answer. Any other fault, in a handler or on the way, may pass, so it keeps its Retry.
export function isOutdated(cause: Cause.Cause<unknown>) {
	return Array.some(cause.reasons, reason => {
		if (!Cause.isDieReason(reason)) return false
		if (Predicate.isString(reason.defect)) return Option.isSome(String.match(reason.defect, UNREAD_QUESTION))
		return Schema.isSchemaError(reason.defect)
	})
}

// Whether a failure holds the origin not answering at all: an HTTP request that never connected or never got its answer, not an answer of its own, however bad, nor a socket that failed to open.
export function isOutOfReach(error: AuthError) {
	return (
		error.reason === 'Unavailable' &&
		Option.exists(
			error.cause,
			cause =>
				Cause.isTimeoutError(cause) ||
				(HttpClientError.isHttpClientError(cause) && cause.reason instanceof HttpClientError.TransportError)
		)
	)
}

// A reconnect asks only for what changed. A new sign-in must never send a revision from before the wipe.
export function revisions<A extends {readonly revision: string}, B, E, R>(
	reopened: MutableRef.MutableRef<Option.Option<A>>,
	generation: number,
	open: (request: {held: Option.Option<string>}) => Stream.Stream<B, E, R>,
	apply: (before: Option.Option<A>, event: B) => A
) {
	const held = MutableRef.make(generation === 0 ? MutableRef.get(reopened) : Option.none())
	return Stream.map(
		Stream.suspend(() => open({held: Option.map(MutableRef.get(held), Struct.get('revision'))})),
		event => {
			const value = apply(MutableRef.get(held), event)
			MutableRef.set(held, Option.some(value))
			return value
		}
	)
}
