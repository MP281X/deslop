import {
	Number,
	Array,
	Cause,
	Context,
	Effect,
	Function,
	Layer,
	MutableHashMap,
	Option,
	Schema,
	Stream,
	SubscriptionRef
} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {Command} from 'effect/ui'

import {DetailPane} from '@deslop/components/panes'

import {accountLifecycle} from '#client/account.ts'
import type {AccountHost} from '#client/account.ts'
import {refreshFailed} from '#client/atom.ts'
import {blockingFailure, isDeniedCause, isDropped, isReadmittedCause, needsSignInCause} from '#client/live-stream.ts'
import type {layerSocketProtocol} from '#client/protocol.ts'
import {SignOutOutcome} from '#client/sign-out.ts'
import {isSavedRead} from '#client/snapshot.ts'
import {AuthError, AuthReason} from '#shared/auth.ts'

// A retired socket cannot deliver a late reply or accept another request, even if its client is still held by a command.
const retired = RpcClientError.RpcClientError.make({
	reason: Socket.SocketOpenError.make({cause: 'The account changed', kind: 'Unknown'})
})

// Whether the shell sends the caller to sign in by itself, or the app draws a link for it.
export type SignInMode = typeof SignInMode.Type
export const SignInMode = Schema.Literals(['automatic', 'manual'])

type LiveRead = Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>

function makeShell(
	transport: ReturnType<typeof layerSocketProtocol>,
	host: AccountHost,
	signIn: SignInMode,
	registry: AtomRegistry.AtomRegistry
) {
	const observers = MutableHashMap.empty<LiveRead, number>()
	const reads = {
		forget: () => {
			Array.forEach(MutableHashMap.keys(observers), read =>
				registry.ensureNode(read).setInitialValue(AsyncResult.initial(true))
			)
		},
		refresh: () => {
			Array.forEach(MutableHashMap.keys(observers), read => refreshFailed(registry, read))
		},
		track: (read: LiveRead) =>
			Effect.acquireRelease(
				Effect.sync(() =>
					MutableHashMap.modifyAt(observers, read, count =>
						Option.some(1 + Option.getOrElse(count, Function.constant(0)))
					)
				),
				() =>
					Effect.sync(() =>
						MutableHashMap.modifyAt(observers, read, count => {
							const remaining = Number.decrement(Option.getOrElse(count, Function.constant(0)))
							if (remaining <= 0) return Option.none()
							return Option.some(remaining)
						})
					)
			)
	}

	const lifecycle = accountLifecycle(host, registry, reads.forget)

	const writeContext = Effect.fnUntraced(function* <A, E>(runtime: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
		const generation = registry.get(lifecycle.credentials)
		const context = yield* AtomRegistry.getResult(registry, runtime, {suspendOnWaiting: true})
		if (registry.get(lifecycle.blocked) || generation !== registry.get(lifecycle.credentials)) {
			return yield* AuthError.make({
				message: 'The account changed. Try again.',
				reason: AuthReason.cases.Refused.make({})
			})
		}
		return context
	})

	return {
		...lifecycle,
		protocol: (get: Atom.AtomContext) => {
			const generation = get(lifecycle.credentials)
			const blocked = get(lifecycle.blocked)
			function active() {
				return !blocked && !registry.get(lifecycle.blocked) && registry.get(lifecycle.credentials) === generation
			}
			return Layer.effect(
				RpcClient.Protocol,
				Effect.map(RpcClient.Protocol, protocol =>
					RpcClient.Protocol.of({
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
				)
			).pipe(Layer.provideMerge(transport), Layer.fresh)
		},
		retry: () => {
			lifecycle.check()
			reads.refresh()
		},
		signIn,
		// Isolate each atom's previous success even when a saved view wraps the stream.
		stream<A, E, R, ER>(
			runtime: Atom.AtomRuntime<R, ER>,
			open: (get: Atom.AtomContext, generation: number) => Stream.Stream<A, E, R>
		) {
			const generationAtoms = Atom.family((generation: number) =>
				runtime.atom(get => {
					if (generation !== get(lifecycle.credentials)) return Stream.never
					return Stream.tapCause(open(get, generation), cause =>
						isReadmittedCause(cause) ? lifecycle.readmit(generation) : Effect.void
					)
				})
			)
			return Atom.readable(
				get => get(generationAtoms(get(lifecycle.credentials))),
				refresh => refresh(generationAtoms(registry.get(lifecycle.credentials)))
			)
		},
		trackRead: reads.track,
		writeContext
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
export class SignOut extends Command.Service<SignOut>()('Shell/SignOut', {
	args: {},
	error: AuthError,
	success: Schema.Boolean
}) {}

export class OpenUrl extends Command.Service<OpenUrl>()('Shell/OpenUrl', {args: {url: Schema.String}}) {}

// Reads the account again and retries the failed reads; the account lifecycle alone rotates credentials.
export class Refresh extends Command.Service<Refresh>()('Shell/Refresh', {args: {}}) {
	static readonly layer = this.toLayer(Shell.useSync(shell => () => Effect.sync(shell.retry)))
}

// The host gives the shell its transport and account operations; the commands share the same lifecycle and registry.
export function layerShell(
	protocol: ReturnType<typeof layerSocketProtocol>,
	host: AccountHost<HttpClient.HttpClient>,
	signIn: SignInMode
) {
	return Layer.mergeAll(
		Refresh.layer,
		Authenticate.toLayer(Effect.map(Shell, shell => () => shell.authenticate)),
		SignOut.toLayer(
			Effect.map(
				Shell,
				shell => () =>
					Effect.flatMap(shell.signOut, outcome =>
						Option.match(SignOutOutcome.problem(outcome), {
							onNone: () => Effect.succeed(true),
							onSome: problem => AuthError.make({message: problem, reason: AuthReason.cases.Unavailable.make({})})
						})
					)
			)
		)
	).pipe(
		Layer.provideMerge(
			Layer.effect(
				Shell,
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- hands the client to the host's reads, which fetch through fetchDecoded
					const client = yield* HttpClient.HttpClient
					const shell = makeShell(
						protocol,
						{
							...host,
							endSession: Effect.provideService(host.endSession, HttpClient.HttpClient, client),
							read: Effect.provideService(host.read, HttpClient.HttpClient, client)
						},
						signIn,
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
			if (!account) yield* shell.trackRead(atom)
			return Atom.toStream(atom).pipe(
				Stream.filter(
					() => account || (!registry.get(shell.blocked) && registry.get(shell.credentials) === generation)
				),
				Stream.tap(
					Effect.fnUntraced(function* (value) {
						if (!AsyncResult.isFailure(value) || isSavedRead(value)) return
						// A socket that failed to open says nothing of the origin: ask it over HTTP again.
						if (!account && Option.exists(Cause.findErrorOption(value.cause), isDropped)) yield* shell.checkDrop
						if (!isDeniedCause(value.cause)) return
						if (needsSignInCause(value.cause)) shell.requestSignIn()
						if (!account && AsyncResult.isSuccess(registry.get(shell.account))) shell.recheck()
					})
				),
				// Keep checking authorization on transport failures without rendering the same outage every second.
				Stream.changesWith(
					(before, after) =>
						AsyncResult.isFailure(before) &&
						AsyncResult.isFailure(after) &&
						before.waiting === after.waiting &&
						Option.getOrUndefined(before.previousSuccess) === Option.getOrUndefined(after.previousSuccess) &&
						Option.exists(Cause.findErrorOption(before.cause), isDropped) &&
						Option.exists(Cause.findErrorOption(after.cause), isDropped) &&
						!isDeniedCause(before.cause) &&
						!isDeniedCause(after.cause)
				),
				Stream.map(toMessage)
			)
		})
	)
}

// Replacing a keyed search subscription cancels its delay before it can acquire an observer.
export function observeSearch<A extends AsyncResult.AsyncResult<unknown, unknown>, M, R>(
	source: Effect.Effect<Atom.Atom<A>, never, R>,
	toMessage: (value: A) => M
) {
	return observeRead(Effect.delay(source, '150 millis'), toMessage)
}

export type ReadState = typeof ReadState.Type
export const ReadState = Schema.Literals(['failed', 'stale'])

// How reads stand: `failed` when one has nothing to show, `stale` when one failed but keeps its last value.
export function readState(reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]) {
	if (Array.some(reads, read => Option.isSome(blockingFailure(read)))) return Option.some<ReadState>('failed')
	if (Array.some(reads, AsyncResult.isFailure)) return Option.some<ReadState>('stale')
	return Option.none<ReadState>()
}

// A list/detail workspace reports the pane the host actually draws, not a second interpretation of its route.
export function observeDetailPane<M>(toMessage: (visible: boolean) => M) {
	return Stream.unwrap(DetailPane.useSync(SubscriptionRef.changes)).pipe(
		Stream.map(count => count > 0),
		Stream.changes,
		Stream.map(toMessage)
	)
}
