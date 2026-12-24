import {
	Array,
	Cause,
	Clock,
	Effect,
	Exit,
	Function,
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
import type {Context} from 'effect'

import {HttpClientError} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'
import type {Atom, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import type {Rpc, RpcClient, RpcSchema} from 'effect/rpc'

import type {Shell} from '#client/shell.ts'
import {AuthError, isDenied} from '#shared/auth.ts'
import {NoteCall} from '#shared/rpc.ts'
import type {ReadCall} from '#shared/rpc.ts'
import {FirstValueSink} from '#shared/telemetry.ts'

// How the server words a method it does not know or a question it cannot read, the only ones it answers with these words.
const UNREAD_QUESTION = /^(?:Unknown request tag|Expected |Missing key|Unexpected key)/u

function isDeniedReason(reason: Cause.Reason<unknown>) {
	return Cause.isFailReason(reason) && Schema.is(AuthError)(reason.error) && isDenied(reason.error)
}

function denials<E>(cause: Cause.Cause<E>) {
	const reasons = Array.filter(cause.reasons, isDeniedReason)
	if (Array.isArrayEmpty(reasons)) return Option.none()
	return Option.some(Cause.fromReasons(reasons))
}

// Whether a failure clears up on its own: a dropped or unanswered transport, or an authorization outage; never a refusal, a domain failure or a frame the client cannot read.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- every read and stream fails with its own union; this narrows each to AuthError or RpcClientError before reading it.
export function isDropped(error: unknown) {
	if (Schema.is(AuthError)(error)) return Predicate.isTagged(error.reason, 'Unavailable')
	return Schema.is(RpcClientError.RpcClientError)(error) && !Schema.is(RpcClientError.RpcClientDefect)(error.reason)
}

function isDroppedReason(reason: Cause.Reason<unknown>) {
	return Cause.isFailReason(reason) && isDropped(reason.error)
}

// Whether a failure holds a refusal: a sign-in the server no longer accepts or access it does not grant.
export function isDeniedCause(cause: Cause.Cause<unknown>) {
	return Option.isSome(denials(cause))
}

// Whether a failure holds the server asking for a sign-in, as opposed to refusing the account.
export function needsSignInCause(cause: Cause.Cause<unknown>) {
	return Array.some(
		cause.reasons,
		reason =>
			Cause.isFailReason(reason) &&
			Schema.is(AuthError)(reason.error) &&
			Predicate.isTagged(reason.error.reason, 'SignIn')
	)
}

// Whether a failure says the caller's access changed, so they are to be let in anew rather than refused for good.
export function isReadmittedCause(cause: Cause.Cause<unknown>) {
	return Array.some(
		cause.reasons,
		reason => Cause.isFailReason(reason) && Schema.is(AuthError)(reason.error) && Option.isSome(reason.error.readmit)
	)
}

// The failure a screen shows in place of a read's content: any refusal, or an outage with nothing kept.
export function blockingFailure<A, E>(result: AsyncResult.AsyncResult<A, E>) {
	if (!AsyncResult.isFailure(result)) return Option.none<Cause.Cause<E>>()
	if (!isDeniedCause(result.cause) && Option.isSome(result.previousSuccess)) return Option.none<Cause.Cause<E>>()
	return Option.some(result.cause)
}

// An atom's live read keeps its last value through an outage and clears it on a refusal; it observes the read before `recover` can swallow a refusal, since only a real emission restores authorization.
export function keepValueThroughOutages<A, E, R, R2 = never>(
	get: {
		self: () => Option.Option<AsyncResult.AsyncResult<NoInfer<A>, NoInfer<E>>>
		setSelf: (result: AsyncResult.AsyncResult<NoInfer<A>, NoInfer<E>>) => void
	},
	source: Stream.Stream<A, E, R>,
	recover: (stream: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R | R2> = Function.identity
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
	// A dropped socket, as after a hidden tab or a suspended app, usually heals on the first retry; only a second miss in a row is an outage worth showing.
	const misses = MutableRef.make(0)
	// Whether the server was last found out of reach, with no answer since.
	const outage = MutableRef.make(false)
	// The first call made since the last miss, and whether an answer came since.
	const first = MutableRef.make(Option.none<ReadCall>())
	const answered = MutableRef.make(false)
	const observed = Stream.tapCause(source, cause =>
		Effect.sync(() => {
			MutableRef.set(first, Option.none())
			MutableRef.set(answered, false)
			MutableRef.set(outage, Array.every(cause.reasons, isDroppedReason))
			const refusals = denials(cause)
			if (Option.isSome(refusals)) MutableRef.set(denied, refusals)
			const failure = gated(cause)
			if (Option.isSome(MutableRef.get(denied))) {
				get.setSelf(AsyncResult.failure(failure))
				return
			}
			if (MutableRef.incrementAndGet(misses) < 2) return
			get.setSelf(AsyncResult.failureWithPrevious(failure, {previous: get.self()}))
		})
	)
	return Stream.unwrap(
		Effect.gen(function* () {
			const start = yield* Clock.currentTimeNanos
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
								method: Option.map(call, Struct.get('method')),
								start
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
								if (
									Exit.isFailure(exit) &&
									!MutableRef.get(answered) &&
									Array.every(exit.cause.reasons, isDroppedReason)
								) {
									sampling.sampled = false
								}
								end(at, exit)
							}
						}
						MutableRef.update(
							first,
							Option.orElse(() => Option.some(call))
						)
					})
				),
				recover,
				Stream.tap(() =>
					Effect.sync(() => {
						MutableRef.set(denied, Option.none())
						MutableRef.set(misses, 0)
						MutableRef.set(outage, false)
					})
				)
			)
		})
	).pipe(
		Stream.catchCause(cause => Stream.failCause(gated(cause))),
		Stream.concat(
			Stream.suspend(() => Option.match(MutableRef.get(denied), {onNone: () => Stream.empty, onSome: Stream.failCause}))
		)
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
		Predicate.isTagged(error.reason, 'Unavailable') &&
		Option.exists(
			error.cause,
			cause =>
				Cause.isTimeoutError(cause) ||
				(HttpClientError.isHttpClientError(cause) && cause.reason instanceof HttpClientError.TransportError)
		)
	)
}

// Whether a failure is a refusal, which only a sign-in or a grant mends.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- every read fails with its own union; this narrows each to AuthError before reading it.
function isRefusal(error: unknown) {
	return Schema.is(AuthError)(error) && isDenied(error)
}

// Reopens a stream each second after a dropped transport or an authorization outage, and after any other failure but a refusal from 2 seconds, doubling up to a minute: a read comes back by itself, never by a Retry.
export function reconnectOnDrop<A, E, R>(stream: Stream.Stream<A, E, R>) {
	return stream.pipe(
		// oxlint-disable-next-line @deslop/lint/retry-policy -- a live subscription reopens for the page's whole life, so its cadence is its bound.
		Stream.retry($ => Schedule.while($(Schedule.spaced('1 second')), metadata => isDropped(metadata.input))),
		// oxlint-disable-next-line @deslop/lint/retry-policy -- a live subscription reopens for the page's whole life; the backoff caps at a minute.
		Stream.retry($ =>
			Schedule.while(
				$(Schedule.min([Schedule.exponential('2 seconds'), Schedule.spaced('1 minute')])),
				metadata => !isRefusal(metadata.input)
			)
		)
	)
}

// Each subscription starts empty but only emits after a delta, including on retry.
export function foldDeltas<A, D, E, R>(source: Stream.Stream<D, E, R>, reduce: (shown: readonly A[], delta: D) => A[]) {
	return source.pipe(Stream.scan(Array.empty<A>, reduce), Stream.drop(1))
}

// The answer type is conditional on the tag, so only a generic streaming RPC can open it.
export function liveAtom<
	Self,
	Id extends string,
	Rpcs extends Rpc.Any,
	const Tag extends Extract<Rpcs, {readonly successSchema: {readonly Type: Stream.Stream<unknown, unknown>}}>['_tag'],
	Answer = RpcClient.RpcClient.Result<Rpc.ExtractTag<Rpcs, Tag>, RpcClientError.RpcClientError, false, false>
>(
	shell: Context.Service.Shape<typeof Shell>,
	client: AtomRpc.AtomRpcClient<Self, Id, Rpcs>,
	tag: Tag,
	...rest: [void] extends [Rpc.PayloadConstructor<Rpc.ExtractTag<Rpcs, Tag>>]
		? []
		: [payload: Rpc.PayloadConstructor<Rpc.ExtractTag<Rpcs, Tag>>]
): Atom.Atom<
	AsyncResult.AsyncResult<Stream.Success<NoInfer<Answer>>, Stream.Error<NoInfer<Answer>> | Cause.NoSuchElementError>
>
export function liveAtom<Self, Id extends string>(
	shell: Context.Service.Shape<typeof Shell>,
	client: AtomRpc.AtomRpcClient<
		Self,
		Id,
		Rpc.Rpc<string, Schema.Codec<unknown>, RpcSchema.Stream<Schema.Codec<unknown>, Schema.Codec<unknown>>>
	>,
	tag: string,
	...rest: readonly unknown[]
) {
	return shell.stream(client.runtime, get =>
		keepValueThroughOutages(get, Stream.unwrap(Effect.map(client, call => call(tag, rest[0]))), reconnectOnDrop)
	)
}
