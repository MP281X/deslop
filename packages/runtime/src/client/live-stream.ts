import {
	Array,
	Cause,
	Clock,
	Duration,
	Effect,
	Exit,
	MutableRef,
	Number,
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
import {Query, UiRpc} from 'effect/ui'

import {trackOutage} from '#client/outage.ts'
import {AuthError, isDenied} from '#shared/auth.ts'
import {NoteCall} from '#shared/rpc.ts'
import type {ReadCall} from '#shared/rpc.ts'
import {FirstValueSink} from '#shared/telemetry.ts'

// How the server words a method it does not know or a question it cannot read, the only ones it answers with these words.
const UNREAD_QUESTION = /^(?:Unknown request tag|Expected |Missing key|Unexpected key)/u

export function isRefusal<E>(error: E): error is Extract<E, AuthError> {
	return Schema.is(AuthError)(error) && isDenied(error)
}

// Whether a failure clears up on its own: a dropped or unanswered transport, or an authorization outage; never a refusal, a domain failure or a frame the client cannot read.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- every read and stream fails with its own union; this narrows each to AuthError or RpcClientError before reading it.
export function isDropped(error: unknown) {
	if (Schema.is(UiRpc.UiRpcError)(error)) return error.kind !== 'RpcClientDefect'
	if (Schema.is(AuthError)(error)) return error.reason === 'Unavailable'
	return Schema.is(RpcClientError.RpcClientError)(error) && !Schema.is(RpcClientError.RpcClientDefect)(error.reason)
}

// Whether the server only ended what was open because its caller is somebody else now, who is let in anew: a page guests may use is asked nothing in between.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- as above.
function isMoved(error: unknown) {
	return Schema.is(AuthError)(error) && Option.isSome(error.readmit)
}

// Whether a failure is an outage and nothing else.
export function isOutage(cause: Cause.Cause<unknown>) {
	return Array.every(cause.reasons, reason => Cause.isFailReason(reason) && isDropped(reason.error))
}

// The refusal a failure holds: a sign-in the server no longer accepts or access it does not grant.
export function refusalOf(cause: Cause.Cause<unknown>) {
	return Array.findFirst(cause.reasons, reason =>
		Cause.isFailReason(reason)
			? pipe(reason.error, Option.liftPredicate(Schema.is(AuthError)), Option.filter(isDenied))
			: Option.none()
	)
}

export function isDeniedCause(cause: Cause.Cause<unknown>) {
	return Option.isSome(refusalOf(cause))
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
	return AsyncResult.isSuccess(read) && !read.waiting
}

// The failure a screen shows in place of a read's content: any refusal, or an outage with nothing kept.
export function blockingFailure<A, E>(result: AsyncResult.AsyncResult<A, E>) {
	if (!AsyncResult.isFailure(result)) return Option.none<Cause.Cause<E>>()
	if (!isDeniedCause(result.cause) && Option.isSome(result.previousSuccess)) return Option.none<Cause.Cause<E>>()
	return Option.some(result.cause)
}

// A connection can fail even before Query sees its first element. Retry transient drops here;
// a lasting failure is stored by Query and a refusal is never retried by the transport.
export function liveStream(peek: Effect.Effect<AsyncResult.AsyncResult<unknown, unknown>, never, Query.Cache>) {
	return <A, E, R>(source: Stream.Stream<A, E, R>) =>
		Stream.unwrap(
			Effect.gen(function* () {
				const previous = yield* peek
				const misses = trackOutage()
				// Whether the server was last found out of reach, with no answer since.
				const outage = MutableRef.make(AsyncResult.isFailure(previous) && isOutage(previous.cause))
				// The first call made since the last miss with when it was made, and whether an answer came since.
				const first = MutableRef.make(Option.none<ReadCall & {readonly start: bigint}>())
				const answered = MutableRef.make(false)
				const reopened = MutableRef.make<Effect.Effect<void>>(Effect.never)
				// How long the read last waited to be asked again, which is no sleep of the app.
				const waits = MutableRef.make(0n)
				const prolonged = MutableRef.make(false)
				const observed = Stream.tapCause(source, cause =>
					Effect.gen(function* () {
						const now = yield* Clock.currentTimeNanos
						const call = MutableRef.getAndSet(first, Option.none())
						MutableRef.set(answered, false)
						MutableRef.set(outage, isOutage(cause))
						const start = Option.match(call, {onNone: () => now, onSome: Struct.get('start')})
						MutableRef.set(prolonged, misses.missed(start - MutableRef.get(waits), now))
						if (isOutage(cause)) yield* Query.reconnecting
					})
				)
				const clock = yield* Clock.Clock
				const start = clock.currentTimeNanosUnsafe()
				const sink = yield* FirstValueSink
				const parent = yield* Effect.option(Effect.currentParentSpan)
				const sampled = (yield* References.TracerEnabled) && !Option.exists(parent, span => !span.sampled)
				return observed.pipe(
					Stream.tap(() =>
						Effect.sync(() => {
							misses.answered()
							MutableRef.set(outage, false)
							MutableRef.set(answered, true)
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
					// oxlint-disable-next-line @deslop/lint/retry-policy -- the first two seconds are retried inside the subscription, interrupted by its scope.
					Stream.retry($ =>
						pipe(
							$(Schedule.spaced('1 second')),
							Schedule.while(
								metadata => (isDropped(metadata.input) || isMoved(metadata.input)) && !MutableRef.get(prolonged)
							),
							Schedule.modifyDelay(step => {
								MutableRef.set(waits, Duration.toNanosUnsafe(step.duration))
								return MutableRef.get(reopened).pipe(Effect.timeoutOption(step.duration), Effect.as(Duration.zero))
							})
						)
					),
					Stream.onFirst(
						Effect.fnUntraced(function* () {
							if (!sampled || Option.isSome(AsyncResult.value(previous))) return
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
						})
					)
				)
			})
		)
}

// A lasting failure closes a Query stream. Wait only while the failed entry is watched;
// a manual invalidation, recovery or a refusal cancels the pending retry.
export function watchQuery<A, E, R>(
	changes: Stream.Stream<AsyncResult.AsyncResult<A, E>, never, R>,
	invalidate: Effect.Effect<void, never, Query.Cache>,
	paused: () => boolean
) {
	const delay = MutableRef.make(1)
	return Stream.switchMap(changes, read => {
		if (AsyncResult.isSuccess(read)) MutableRef.set(delay, 1)
		const event = Stream.succeed(read)
		if (!AsyncResult.isFailure(read) || read.waiting || isDeniedCause(read.cause) || paused()) return event
		return Stream.concat(
			event,
			Stream.fromEffectDrain(
				Effect.delay(
					invalidate,
					Duration.seconds(
						isOutage(read.cause) ? 1 : MutableRef.updateAndGet(delay, previous => Number.min(60, previous * 2))
					)
				)
			)
		)
	})
}

// Whether this app and its server no longer speak the same contract, which only the app's update mends: the server does not know the method or cannot read what it was asked, or the app cannot read the answer. Any other fault, in a handler or on the way, may pass, so it keeps its Retry.
export function isOutdated(cause: Cause.Cause<unknown>) {
	return Array.some(cause.reasons, reason => {
		const local =
			Cause.isFailReason(reason) && Schema.is(AuthError)(reason.error)
				? Option.getOrUndefined(reason.error.cause)
				: undefined
		const defect = Cause.isDieReason(reason) ? reason.defect : local
		if (Predicate.isString(defect)) return Option.isSome(String.match(defect, UNREAD_QUESTION))
		return Schema.isSchemaError(defect)
	})
}

// An unreachable origin and a broken upstream both leave an offline view usable. A refusal never does.
export function isOutOfReach(error: AuthError) {
	return (
		error.reason === 'Unavailable' &&
		Option.exists(
			error.cause,
			cause =>
				Cause.isTimeoutError(cause) ||
				(HttpClientError.isHttpClientError(cause) &&
					(cause.reason instanceof HttpClientError.TransportError || (cause.response?.status ?? 0) >= 500))
		)
	)
}

// A reconnect asks only for what changed. A new sign-in must never send a revision from before the wipe.
export function revisions<A extends {readonly revision: string}, B, E, R>(
	reopened: MutableRef.MutableRef<Option.Option<A>>,
	read: {readonly generation: number; readonly latest: Option.Option<A>},
	open: (request: {held: Option.Option<string>}) => Stream.Stream<B, E, R>,
	apply: (before: Option.Option<A>, event: B) => A
) {
	const held = Option.orElse(read.latest, () => (read.generation === 0 ? MutableRef.get(reopened) : Option.none<A>()))
	return Stream.mapAccum(
		open({held: Option.map(held, Struct.get('revision'))}),
		() => held,
		(before, event) => {
			const value = apply(before, event)
			return [Option.some(value), [value]]
		}
	)
}
