import {
	Array,
	Cause,
	Clock,
	Effect,
	Function,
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
import type {Context} from 'effect'

import {HttpClientError} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'
import type {Atom, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import type {Rpc, RpcClient, RpcSchema} from 'effect/rpc'

import {RECONNECTING} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'

import type {Shell} from '#client/shell.ts'
import {AuthError, isDenied} from '#shared/auth.ts'
import {ReadMethod} from '#shared/rpc.ts'
import {FirstValueSink} from '#shared/telemetry.ts'

// How the server words a method it does not know or a question it cannot read, the only ones it answers with these words.
const UNREAD_QUESTION = /^(?:Unknown request tag|Expected |Missing key|Unexpected key)/u

// How long a failure's own words may run under “Couldn’t load …”: one short line, the rest cut.
const CAUSE_LENGTH = 80

function isDeniedReason(reason: Cause.Reason<unknown>) {
	return Cause.isFailReason(reason) && Schema.is(AuthError)(reason.error) && isDenied(reason.error)
}

function denials<E>(cause: Cause.Cause<E>) {
	const reasons = Array.filter(cause.reasons, isDeniedReason)
	if (Array.isArrayEmpty(reasons)) return Option.none()
	return Option.some(Cause.fromReasons(reasons))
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
	const observed = Stream.tapCause(source, cause =>
		Effect.sync(() => {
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
			const method = MutableRef.make(Option.none<string>())
			return observed.pipe(
				Stream.tap(
					Effect.fnUntraced(function* () {
						if (sampled && !MutableRef.getAndSet(useful, true)) {
							yield* sink({end: yield* Clock.currentTimeNanos, method: MutableRef.get(method), start})
						}
					})
				),
				Stream.provideService(
					ReadMethod,
					Option.some(tag => {
						if (Option.isNone(MutableRef.get(method))) MutableRef.set(method, Option.some(tag))
					})
				),
				recover,
				Stream.tap(() =>
					Effect.sync(() => {
						MutableRef.set(denied, Option.none())
						MutableRef.set(misses, 0)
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

// Whether a failure clears up on its own: a dropped or unanswered transport, or an authorization outage; never a refusal, a domain failure or a frame the client cannot read.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- every read and stream fails with its own union; this narrows each to AuthError or RpcClientError before reading it.
export function isDropped(error: unknown) {
	if (Schema.is(AuthError)(error)) return Predicate.isTagged(error.reason, 'Unavailable')
	return Schema.is(RpcClientError.RpcClientError)(error) && !Schema.is(RpcClientError.RpcClientDefect)(error.reason)
}

// Whether this app and its server no longer speak the same contract, which only the app's update mends: the server does not know the method or cannot read what it was asked, or the app cannot read the answer. Any other fault, in a handler or on the way, may pass, so it keeps its Retry.
export function isOutdated(cause: Cause.Cause<unknown>) {
	return Array.some(cause.reasons, reason => {
		if (!Cause.isDieReason(reason)) return false
		if (Predicate.isString(reason.defect)) return Option.isSome(String.match(reason.defect, UNREAD_QUESTION))
		return Schema.isSchemaError(reason.defect)
	})
}

// A pane whose read failed with nothing to show, `why` in the app's words, or one the app is too old to read.
export function failedPane(
	cause: Cause.Cause<unknown>,
	pane: {readonly app: string; readonly noun: string; readonly why: string}
) {
	return isOutdated(cause)
		? PaneRead.Outdated({app: pane.app, noun: pane.noun})
		: PaneRead.Failed({cause: pane.why, noun: pane.noun})
}

// Why a read with nothing kept failed, as every pane words it under “Couldn’t load …” beside Retry: Reconnecting… only while a dropped connection opens again, else the first line of the failure's own words, cut to one short line, else the app's service to check.
export function readCause(cause: Cause.Cause<unknown>, app: string) {
	const error = Cause.squash(cause)
	if (isDropped(error)) return RECONNECTING
	return pipe(
		Option.liftPredicate(error, Predicate.hasProperty('message')),
		Option.map(Struct.get('message')),
		Option.filter(Predicate.isString),
		Option.flatMap(message => Array.head(String.split(String.trim(message), /\r?\n/u))),
		Option.map(String.trim),
		Option.filter(String.isNonEmpty),
		Option.map(line =>
			line.length > CAUSE_LENGTH ? `${String.trimEnd(String.slice(line, 0, Number.decrement(CAUSE_LENGTH)))}…` : line
		),
		Option.getOrElse(() => `Check the ${app} service.`)
	)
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
