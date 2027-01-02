import {Cause, Number, Context, Effect, Function, Layer, Option, Schema, Stream, pipe} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {Command, Query, Subscription, UiRpc} from 'effect/ui'

import {VERSION_MISMATCH} from '@deslop/components/format'

import {accountLifecycle} from '#client/account.ts'
import type {AccountHost} from '#client/account.ts'
import {isDeniedCause, isOutage, isOutdated, isRefusal, isUnread, liveStream, watchQuery} from '#client/live-stream.ts'
import {WriteError, writeOutcome} from '#client/protocol.ts'
import type {layerSocketProtocol} from '#client/protocol.ts'
import {isSavedRead} from '#client/snapshot.ts'
import {watchVersion} from '#client/version.ts'
import type {Standing} from '#client/version.ts'
import {Account, AuthError} from '#shared/auth.ts'
import {Reopened} from '#shared/rpc.ts'

// A retired socket cannot deliver a late reply or accept another request, even if its client is still held by a command.
const retired = RpcClientError.RpcClientError.make({
	reason: Socket.SocketOpenError.make({cause: 'The account changed', kind: 'Unknown'})
})

// The account as a screen keeps it.
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

// An app's RPC client, made with `AtomRpc.Service` on the shell's protocol.
type Client<Self, Call> = Pick<Context.Service<Self, Call>, 'useSync'> & {readonly runtime: Atom.AtomRuntime<Self>}

function makeShell(
	transport: ReturnType<typeof layerSocketProtocol>,
	host: AccountHost,
	// How often somebody came back to the app or asked it again, and how it stands to its server's release.
	kept: {readonly looksAtom: Atom.Writable<number>; readonly version: Effect.Success<ReturnType<typeof watchVersion>>},
	registry: AtomRegistry.AtomRegistry
) {
	const looksAtom = kept.looksAtom
	const version = kept.version
	const lifecycle = accountLifecycle(host, registry)
	// Closing the previous account's layer interrupts every open stream and drops its entries together.
	const queryRuntime = Atom.runtime(get => {
		get(lifecycle.credentials)
		return Query.layer({idleTimeToLive: 0})
	})

	// Asks as the account signed in now, never as the one that comes after it.
	const ask = Effect.fnUntraced(function* <Self, Call, A, E, R>(
		client: Client<Self, Call>,
		request: (call: Call) => Effect.Effect<A, E, R>
	) {
		const generation = registry.get(lifecycle.credentials)
		const context = yield* AtomRegistry.getResult(registry, client.runtime, {suspendOnWaiting: true})
		if (registry.get(lifecycle.blocked) || generation !== registry.get(lifecycle.credentials)) {
			return yield* AuthError.make({message: 'The account changed. Try again.', reason: 'Refused'})
		}
		const warning = registry.get(lifecycle.warning)
		if (Option.isSome(warning)) return yield* warning.value
		return yield* client.useSync(request).pipe(
			Effect.flatten,
			Effect.catchIf(isRefusal, error =>
				generation === registry.get(lifecycle.credentials) ? lifecycle.taken(error) : Effect.fail(error)
			),
			Effect.provideContext(context)
		)
	})

	function askAnew() {
		registry.update(looksAtom, Number.increment)
		lifecycle.check()
	}

	return {
		...lifecycle,
		ask,
		// Opens the connection ahead of the first read, so that it is not kept waiting by the device's own copy.
		connect: <Self, Call>(client: Client<Self, Call>) => AtomRegistry.mount(registry, client.runtime),
		// Counts each time somebody came back to the app or asked it again.
		looksAtom: Atom.readable(get => get(looksAtom)),
		mismatch: version.mismatch,
		protocol: (get: Atom.AtomContext) => {
			const generation = get(lifecycle.credentials)
			const connection = get(lifecycle.connection)
			const blocked = get(lifecycle.blocked)
			function active() {
				return (
					connection === registry.get(lifecycle.connection) &&
					!blocked &&
					!registry.get(lifecycle.blocked) &&
					registry.get(lifecycle.credentials) === generation
				)
			}
			return Layer.effect(
				RpcClient.Protocol,
				Effect.gen(function* () {
					const protocol = yield* RpcClient.Protocol
					// A server that comes back may be another version.
					yield* Reopened.pipe(Effect.flatMap(Effect.andThen(version.recheck)), Effect.forever, Effect.forkScoped)
					return RpcClient.Protocol.of({
						...protocol,
						run(client, receive) {
							return protocol.run(client, response =>
								Effect.suspend(() => {
									if (!active()) return Effect.void
									return receive(response)
								})
							)
						},
						send: Effect.fnUntraced(function* (client, request, transferables) {
							if (!active()) return yield* retired
							return yield* protocol.send(client, request, transferables)
						})
					})
				})
			).pipe(Layer.provideMerge(transport), Layer.fresh)
		},
		retry: askAnew,
		stream: Effect.fnUntraced(function* <
			Self,
			Call,
			Id,
			Name extends string,
			Args extends Schema.Top,
			Success extends Schema.Top,
			Failure extends Schema.Top
		>(
			client: Client<Self, Call>,
			query: Query.StreamService<Id, Name, Args, Success, Failure>,
			open: (
				call: Call,
				args: Args['Type'],
				read: {readonly generation: number; readonly latest: Option.Option<Success['Type']>}
			) => Stream.Stream<Success['Type'], Failure['Type'] | RpcClientError.RpcClientError, Self>
		) {
			const fetch = Effect.fnUntraced(function* (args: Args['Type']) {
				const generation = registry.get(lifecycle.credentials)
				if (registry.get(lifecycle.blocked)) return Stream.never
				const warning = registry.get(lifecycle.warning)
				if (Option.isSome(warning)) return Stream.fail(warning.value)
				const context = yield* AtomRegistry.getResult(registry, client.runtime, {suspendOnWaiting: true})
				if (generation !== registry.get(lifecycle.credentials) || registry.get(lifecycle.blocked)) return Stream.never
				// A retry reopens the stream, so look up the answer this generation actually holds on each attempt.
				return pipe(
					Effect.zipWith(client.useSync(Function.identity<Call>), query.peek(args), (call, read) =>
						open(call, args, {generation, latest: AsyncResult.value(read)})
					),
					Stream.unwrap,
					Stream.provideContext(context),
					UiRpc.wrapStream,
					stream => lifecycle.waited(generation, stream),
					liveStream(query.peek(args)),
					// A mismatch ends where its server came to match without the connection dropping.
					Stream.onFirst(() => version.recheck),
					// Query stores typed failures, but a defect ends changes and an interruption reverts to a live-looking success.
					Stream.catchCause(cause => {
						if (Cause.hasFails(cause)) return Stream.failCause(cause)
						const stopped = Stream.fail(
							AuthError.make({
								cause: Option.some(Cause.squash(cause)),
								message: 'The live read stopped.',
								reason: 'Invalid'
							})
						)
						if (!isOutdated(cause)) return stopped
						lifecycle.check()
						return Stream.unwrap(Effect.as(version.ask, stopped))
					})
				)
			})
			const services = yield* Layer.build(query.toLayer(args => Stream.unwrap(fetch(args))))
			return (args: Args['Type']) => {
				const againAtom = Atom.make(0)
				// How often somebody asked for it: by its Retry, or the app's.
				const asksAtom = Atom.readable(get => get(looksAtom) + get(againAtom))
				const watchedAtom = queryRuntime.atom(get => {
					const generation = get(lifecycle.credentials)
					const invalidate = query.invalidate(args)
					const signalsAtom = Atom.readable(read => ({
						again: read(againAtom),
						connection: read(lifecycle.connection),
						warning: read(lifecycle.warning)
					}))
					const restart = Stream.runForEach(get.stream(signalsAtom, {withoutInitialValue: true}), () => invalidate)
					const retryFailed = Effect.flatMap(query.peek(args), read =>
						AsyncResult.isFailure(read) && !read.waiting ? invalidate : Effect.void
					)
					const retry = Stream.runForEach(get.stream(looksAtom, {withoutInitialValue: true}), () => retryFailed)
					return watchQuery(query.changes(args), invalidate, () => registry.get(lifecycle.outside)).pipe(
						Stream.provideContext(services),
						// The asks counted when it last answered or failed: a failure being asked about with no more of them asks by itself.
						Stream.mapAccum(
							() => get.once(asksAtom),
							(before, read) => {
								const asks = AsyncResult.isFailure(read) && read.waiting ? before : registry.get(asksAtom)
								return [asks, [{asks, generation, read}]]
							}
						),
						Stream.drainFork(Stream.fromEffectDrain(restart)),
						Stream.drainFork(Stream.fromEffectDrain(retry))
					)
				})
				return Atom.readable(
					get => {
						if (get(lifecycle.blocked)) return AsyncResult.initial(true)
						const result = get(watchedAtom)
						if (!AsyncResult.isSuccess(result) || result.value.generation !== get(lifecycle.credentials)) {
							return AsyncResult.initial(true)
						}
						const read: AsyncResult.AsyncResult<Success['Type'], Failure['Type']> = result.value.read
						if (!AsyncResult.isFailure(read)) return read
						// What asks by itself, each few seconds, says what it said: only somebody's own ask shows that it asks.
						return AsyncResult.failure<Success['Type'], Failure['Type']>(read.cause, {
							previousSuccess: isDeniedCause(read.cause) ? Option.none() : read.previousSuccess,
							waiting: read.waiting && get(asksAtom) !== result.value.asks
						})
					},
					() => registry.update(againAtom, Number.increment)
				)
			}
		}),
		updateBy: <E, R>(update: Effect.Effect<void, E, R>) => version.updateBy(update, askAnew),
		// Asks for a change and says of one that failed whether it may have been made.
		write: <Self, Call, A, E, R>(client: Client<Self, Call>, request: (call: Call) => Effect.Effect<A, E, R>) =>
			Effect.catchCauseIf(
				writeOutcome(ask(client, request)),
				cause => isOutdated(cause),
				cause =>
					Effect.flatMap(version.ask, differs => {
						if (!differs) return Effect.failCause(cause)
						const defect = Cause.squash(cause)
						return WriteError.make({
							cause: defect,
							message: isUnread(defect)
								? `${VERSION_MISMATCH}, so nothing was changed.`
								: `${VERSION_MISMATCH}. Check if the change was made before trying again.`
						})
					})
			)
	}
}

export class Shell extends Context.Service<
	Shell,
	ReturnType<typeof makeShell> & {readonly checkDrop: Effect.Effect<void>}
>()('@deslop/runtime/client/shell') {}

export class Authenticate extends Command.Service<Authenticate>()('Shell/Authenticate', {
	args: {},
	error: AuthError,
	success: Schema.Boolean
}) {}

// Ends this host’s session; only a confirmed end succeeds.
export class SignOut extends Command.Service<SignOut>()('Shell/SignOut', {args: {}, error: AuthError}) {}

// Reads the account again and retries the failed reads; the account lifecycle alone rotates credentials.
export class Refresh extends Command.Service<Refresh>()('Shell/Refresh', {args: {}}) {
	static readonly layer = this.toLayer(Shell.useSync(shell => () => Effect.sync(shell.retry)))
}

// The host gives the shell its transport, account operations and how it stands to its server's release; the commands share the same lifecycle and registry.
export function layerShell(
	protocol: ReturnType<typeof layerSocketProtocol>,
	host: AccountHost<HttpClient.HttpClient>,
	standing: Effect.Effect<Option.Option<Standing>, never, HttpClient.HttpClient>
) {
	return Layer.mergeAll(
		Refresh.layer,
		Authenticate.toLayer(Effect.map(Shell, shell => () => shell.authenticate)),
		SignOut.toLayer(Effect.map(Shell, shell => () => shell.signOut))
	).pipe(
		Layer.provideMerge(
			Layer.effect(
				Shell,
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					// oxlint-disable-next-line repository/fetch-decoded -- hands the client to the host's reads, which fetch through fetchDecoded
					const client = yield* HttpClient.HttpClient
					const looksAtom = Atom.keepAlive(Atom.make(0))
					// Once they match again, what could not be read is asked for anew.
					const version = yield* watchVersion(
						Effect.provideService(standing, HttpClient.HttpClient, client),
						registry,
						() => registry.update(looksAtom, Number.increment)
					)
					const shell = makeShell(
						protocol,
						{
							...host,
							endSession: Effect.provideService(host.endSession, HttpClient.HttpClient, client),
							read: Effect.provideService(host.read, HttpClient.HttpClient, client)
						},
						{looksAtom, version},
						registry
					)
					yield* AtomRegistry.mount(registry, shell.account)
					// When only the socket is down, all panes share one HTTP check per interval.
					const checkDrop = yield* Effect.cachedWithTTL(Effect.sync(shell.recheck), '30 seconds')
					return {...shell, checkDrop}
				})
			)
		),
		Layer.provideMerge(AtomRegistry.layer)
	)
}

// A pane's typed live read. The shell shares Retry across mounted observers and handles refusals.
export function observeRead<A extends AsyncResult.AsyncResult<unknown, unknown>, M, R = never>(
	source: Atom.Atom<A> | Effect.Effect<Atom.Atom<A>, never, R>,
	toMessage: (value: A) => M
) {
	return Stream.unwrap(
		Effect.gen(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			const atom = yield* Effect.isEffect(source) ? source : Effect.succeed(source)
			const account = atom === shell.account
			const generation = registry.get(shell.credentials)
			return Atom.toStream(atom).pipe(
				Stream.filter(
					() => account || (!registry.get(shell.blocked) && registry.get(shell.credentials) === generation)
				),
				// Reads and writes already report refusals to the lifecycle. A dead socket still needs an HTTP check.
				Stream.tap(value =>
					!account && AsyncResult.isFailure(value) && !isSavedRead(value) && isOutage(value.cause)
						? shell.checkDrop
						: Effect.void
				),
				// Keep checking authorization on transport failures without rendering the same outage every second.
				Stream.changesWith(
					(before, after) =>
						AsyncResult.isFailure(before) &&
						AsyncResult.isFailure(after) &&
						before.waiting === after.waiting &&
						Option.getOrUndefined(before.previousSuccess) === Option.getOrUndefined(after.previousSuccess) &&
						isOutage(before.cause) &&
						isOutage(after.cause)
				),
				Stream.map(toMessage)
			)
		})
	)
}

// Follows one read of an app for as long as its screen asks for it.
export function watchRead<Id, Reads, A extends AsyncResult.AsyncResult<unknown, unknown>, M>(
	name: string,
	reads: Pick<Context.Service<Id, Reads>, 'useSync'>,
	read: (reads: Reads) => Atom.Atom<A>,
	message: (value: {readonly result: A}) => M
) {
	return Subscription.make(
		name,
		observeRead(reads.useSync(read), result => message({result}))
	)
}
