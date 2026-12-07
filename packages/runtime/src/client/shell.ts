import {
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
import {blockingFailure, isDeniedCause, isDropped, needsSignInCause} from '#client/live-stream.ts'
import type {layerSocketProtocol} from '#client/protocol.ts'
import {signOutProblem} from '#client/sign-out.ts'
import {AuthError, AuthReason} from '#shared/auth.ts'

// A retired socket cannot deliver a late reply or accept another request, even if its client is still held by a command.
const retired = RpcClientError.RpcClientError.make({
	reason: Socket.SocketOpenError.make({cause: 'The account changed', kind: 'Unknown'})
})

// Whether the shell sends the caller to sign in by itself, or the app draws a link for it.
export type SignInMode = typeof SignInMode.Type
const SignInMode = Schema.Literals(['automatic', 'manual'])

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
							const remaining = Option.getOrElse(count, Function.constant(0)) - 1
							if (remaining <= 0) return Option.none()
							return Option.some(remaining)
						})
					)
			)
	}

	const lifecycle = accountLifecycle(host, registry, reads.forget)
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
						run: (client, receive) =>
							protocol.run(client, response =>
								Effect.suspend(() => {
									if (!active()) return Effect.void
									return receive(response)
								})
							),
						send: (client, request, transferables) =>
							Effect.suspend(() => {
								if (!active()) return Effect.fail(retired)
								return protocol.send(client, request, transferables)
							})
					})
				)
			).pipe(Layer.provideMerge(transport), Layer.fresh)
		},
		// Reads every observed read again and finishes once each has answered with a new result, or after five seconds. A live read stays `waiting` for good, so only a new result tells.
		pull: Effect.suspend(() => {
			lifecycle.check()
			const pending = Array.map(Array.fromIterable(MutableHashMap.keys(observers)), read => ({
				before: registry.get(read),
				read
			}))
			Array.forEach(pending, item => registry.refresh(item.read))
			function answered(): Effect.Effect<void> {
				return Effect.suspend(() => {
					if (!Array.some(pending, item => registry.get(item.read) === item.before)) return Effect.void
					return Effect.andThen(Effect.sleep('100 millis'), answered())
				})
			}
			return Effect.timeoutOrElse(answered(), {duration: '5 seconds', orElse: () => Effect.void})
		}),
		retry: () => {
			lifecycle.check()
			reads.refresh()
		},
		signIn,
		signInRequested: Atom.make(false),
		trackRead: reads.track
	}
}

export class Shell extends Context.Service<Shell, ReturnType<typeof makeShell>>()('@deslop/runtime/client/shell') {}

// Only the iPhone host starts this clock; opening a pane or restoring its data never restarts it.
export class NativeFirstRead extends Context.Service<NativeFirstRead, SubscriptionRef.SubscriptionRef<boolean>>()(
	'@deslop/runtime/client/shell/NativeFirstRead'
) {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const elapsed = yield* SubscriptionRef.make(false)
			yield* Effect.sleep('300 millis').pipe(Effect.andThen(SubscriptionRef.set(elapsed, true)), Effect.forkScoped)
			return elapsed
		})
	)
}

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

// Reads the live data again and keeps running until it has arrived.
export class Pull extends Command.Service<Pull>()('Shell/Pull', {args: {}}) {}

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
		Pull.toLayer(Effect.map(Shell, shell => () => shell.pull)),
		Authenticate.toLayer(Effect.map(Shell, shell => () => shell.authenticate)),
		SignOut.toLayer(
			Effect.map(
				Shell,
				shell => () =>
					Effect.flatMap(shell.signOut, outcome =>
						Option.match(signOutProblem(outcome), {
							onNone: () => Effect.succeed(true),
							onSome: problem =>
								AuthError.make({cause: Option.none(), message: problem, reason: AuthReason.cases.Unavailable.make({})})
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
					yield* Effect.acquireRelease(
						Effect.sync(() => registry.mount(shell.account)),
						unmount => Effect.sync(unmount)
					)
					return shell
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
	const selected = Effect.suspend(() => {
		if (Effect.isEffect(source)) return source
		return Effect.succeed(source)
	})
	return Stream.unwrap(
		Effect.gen(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			const atom = yield* selected
			const account = atom === shell.account
			const generation = registry.get(shell.credentials)
			if (!account) yield* shell.trackRead(atom)
			return Atom.toStream(atom).pipe(
				Stream.filter(
					() => account || (!registry.get(shell.blocked) && registry.get(shell.credentials) === generation)
				),
				Stream.tap(value =>
					Effect.sync(() => {
						if (!AsyncResult.isFailure(value)) return
						// A socket that failed to open says nothing of the origin: ask it over HTTP again.
						if (!account && Option.exists(Cause.findErrorOption(value.cause), isDropped)) shell.recheck()
						if (!isDeniedCause(value.cause)) return
						if (needsSignInCause(value.cause) && Option.isNone(registry.get(shell.outcome))) {
							registry.set(shell.signInRequested, true)
						}
						if (!account && AsyncResult.isSuccess(registry.get(shell.account))) shell.recheck()
					})
				),
				Stream.map(toMessage)
			)
		})
	)
}

export type ReadState = typeof ReadState.Type
const ReadState = Schema.Literals(['failed', 'stale'])

// How reads stand: `failed` when one has nothing to show, `stale` when one failed but keeps its last value.
export function readState(reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]) {
	if (Array.some(reads, read => Option.isSome(blockingFailure(read)))) return Option.some<ReadState>('failed')
	if (Array.some(reads, AsyncResult.isFailure)) return Option.some<ReadState>('stale')
	return Option.none<ReadState>()
}

// A list/detail workspace reports the pane the host actually draws, not a second interpretation of its route.
export function observeDetailPane<M>(toMessage: (visible: boolean) => M) {
	return Stream.map(Stream.unwrap(DetailPane.useSync(SubscriptionRef.changes)), toMessage)
}
