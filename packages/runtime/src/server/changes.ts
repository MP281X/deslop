import {Context, Duration, Effect, Function, PubSub, Schedule, Scope, Stream, String} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {AuthError, CHANGES_PATH, recheckUser} from '#shared/auth.ts'
import type {Caller} from '#shared/auth.ts'

// Two of Gateway's empty lines missed: the connection is dead even when nothing closed it.
const SILENCE = Duration.seconds(50)

const silent = AuthError.make({message: 'Gateway does not say when a session ends', reason: 'Unavailable'})
const cut = AuthError.make({message: 'Gateway ended the connection', reason: 'Unavailable'})

// Starts to listen, for as long as its scope lasts, and answers what resolves once for each time a session ended.
export type HearEnded = Effect.Effect<Effect.Effect<void>, never, Scope.Scope>

// A local install and a test hear nothing: the periodic checks remain.
export const unheard: HearEnded = Effect.succeed(Effect.never)

export function hearing(ended: PubSub.PubSub<void>): HearEnded {
	return Effect.map(PubSub.subscribe(ended), PubSub.take)
}

// Runs what a caller opened for only as long as their access stands: until a check refuses them or its answers run out. It listens from before Gateway is first asked, so an answer from before a session ended is asked for again at once.
export function whileAdmitted<A, E, R>(
	hearEnded: HearEnded,
	checks: {readonly again: Effect.Effect<Caller, AuthError>; readonly first: Effect.Effect<Caller, AuthError>},
	opened: (caller: Caller) => Effect.Effect<A, E, R>
) {
	return Effect.acquireUseRelease(
		Scope.make(),
		Effect.fnUntraced(function* (scope) {
			const ended = yield* Scope.provide(hearEnded, scope)
			const found = yield* checks.first
			return yield* Effect.raceFirst(opened(found), recheckUser(checks.again, found, ended))
		}),
		Scope.close
	)
}

// Tells of each session that ended, or that may have while nobody listened, and connects again whenever the connection ends. Without Gateway only the periodic checks remain.
export function followGateway<E, R>(told: Effect.Effect<unknown>, connection: Stream.Stream<string, E, R>) {
	return connection.pipe(
		Stream.timeoutOrElse({duration: SILENCE, orElse: () => Stream.fail(silent)}),
		// Gateway never ends it: one that ends was cut on the way.
		Stream.concat(Stream.fail(cut)),
		Stream.tap(line => (String.isEmpty(line) ? Effect.void : told)),
		// The wait starts over at a sign of life, never at the first line: a connection that only ever opens must not make an app check everyone each second.
		Stream.filter(String.isEmpty),
		// oxlint-disable-next-line @deslop/lint/retry-policy -- the app listens for as long as it runs; the backoff caps at a minute. A restart of Gateway cuts it and takes three tries at most, so only a longer absence or a dead connection is said.
		Stream.retry(
			Schedule.tap(Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('1 minute')]), step =>
				Effect.when(
					Effect.logWarning('Gateway does not say when a session ends; only the periodic checks remain', step.input),
					Effect.succeed(step.attempt > 3 || step.input === silent)
				)
			)
		),
		Stream.runDrain
	)
}

// `forget` drops the answers this app kept: first, so nobody asked again hears one from before.
export const listenToGateway = Effect.fnUntraced(function* (gateway: URL, forget: Effect.Effect<void>) {
	const client = Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
	const ended = yield* PubSub.sliding<void>(1)
	yield* followGateway(
		Effect.andThen(forget, PubSub.publish(ended, undefined)),
		HttpClient.withScope(client)
			.execute(HttpClientRequest.get(new URL(CHANGES_PATH, gateway).href))
			.pipe(
				Effect.flatMap(HttpClientResponse.filterStatusOk),
				HttpClientResponse.stream,
				Stream.decodeText,
				Stream.splitLines
			)
	).pipe(Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue), Effect.forkScoped)
	return ended
})
