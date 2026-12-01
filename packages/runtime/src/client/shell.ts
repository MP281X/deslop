import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {
	Array,
	Boolean,
	Context,
	DateTime,
	Effect,
	Function,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Schema,
	Stream,
	pipe
} from 'effect'
import type {Duration} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'

import type {Absent} from '@deslop/components/model'

import {accountLifecycle, signOutPresentation, signOutProblem} from '#client/account.ts'
import type {AccountHost} from '#client/account.ts'
import {observe, refreshFailed} from '#client/atom.ts'
import {clockAtom} from '#client/clock.ts'
import {blockingFailure, isDeniedCause, needsSignInCause} from '#client/live-stream.ts'
import type {layerSocketProtocol} from '#client/protocol.ts'
import {AuthError} from '#shared/auth.ts'
import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'

// A retired socket cannot deliver a late reply or accept another request, even if its client is still held by a command.
const retired = RpcClientError.RpcClientError.make({
	reason: Socket.SocketOpenError.make({cause: 'The account changed', kind: 'Unknown'})
})

function makeShell(
	transport: ReturnType<typeof layerSocketProtocol>,
	host: AccountHost,
	autoSignIn: boolean,
	registry: AtomRegistry.AtomRegistry
) {
	const reads = MutableRef.make(Array.empty<Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>())
	const lifecycle = accountLifecycle(host, registry, () =>
		Array.forEach(Array.dedupe(MutableRef.get(reads)), read => {
			registry.ensureNode(read).setInitialValue(AsyncResult.initial(true))
		})
	)
	return {
		...lifecycle,
		autoSignIn,
		protocol: (get: Atom.AtomContext) => {
			const generation = get(lifecycle.credentials)
			const blocked = get(lifecycle.blocked)
			function active() {
				return !blocked && !registry.get(lifecycle.blocked) && registry.get(lifecycle.credentials) === generation
			}
			return pipe(
				Layer.effect(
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
				),
				Layer.provideMerge(transport),
				Layer.fresh
			)
		},
		reads,
		signInRequested: Atom.make(false)
	}
}

export class Shell extends Context.Service<Shell, ReturnType<typeof makeShell>>()('@deslop/runtime/client/shell') {}

export class Authenticate extends Command.Service<Authenticate>()('Shell/Authenticate', {
	args: {},
	error: AuthError,
	success: Schema.Boolean
}) {}

// The iPhone adapters that have not yet moved to the shell action.
export class SignOutSession extends Command.Service<SignOutSession>()('Shell/SignOutSession', {
	args: {failure: Schema.String},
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
export class Refresh extends Command.Service<Refresh>()('Shell/Refresh', {args: {authenticated: Schema.Boolean}}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			return request =>
				Effect.sync(() => {
					// The iPhone session transition already checked once; older callers still pass this flag.
					if (request.authenticated) return
					shell.check()
					Array.forEach(Array.dedupe(MutableRef.get(shell.reads)), read => refreshFailed(registry, read))
				})
		})
	)
}

// The host gives the shell its transport and account operations; the commands share the same lifecycle and registry.
export function layerShell(
	protocol: ReturnType<typeof layerSocketProtocol>,
	host: AccountHost<HttpClient.HttpClient>,
	autoSignIn: boolean
) {
	return pipe(
		Layer.mergeAll(
			Refresh.layer,
			Authenticate.toLayer(Effect.map(Shell, shell => () => shell.authenticate)),
			SignOut.toLayer(
				Effect.map(
					Shell,
					shell => () =>
						Effect.flatMap(shell.signOut, outcome => {
							const problem = signOutProblem(outcome)
							if (problem !== undefined) {
								return AuthError.make({error: 'temporarily_unavailable', message: problem})
							}
							return Effect.succeed(true)
						})
				)
			),
			SignOutSession.toLayer(
				Effect.map(
					Shell,
					shell => request =>
						Effect.flatMap(shell.signOut, outcome => {
							if (outcome.local === 'sealed') return AuthError.make({message: request.failure})
							if (outcome.cleanup !== undefined) return AuthError.make({message: outcome.cleanup})
							return Effect.succeed(outcome.remote === 'confirmed')
						})
				)
			)
		),
		Layer.provideMerge(
			Layer.effect(
				Shell,
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const client = yield* HttpClient.HttpClient
					const shell = makeShell(
						protocol,
						{
							...host,
							endSession: Effect.provideService(host.endSession, HttpClient.HttpClient, client),
							read: Effect.provideService(host.read, HttpClient.HttpClient, client)
						},
						autoSignIn,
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

// An app's live read, which the shell retries when it fails and answers when the server asks for a sign-in.
export function observeRead<A extends AsyncResult.AsyncResult<unknown, unknown>, M>(
	atom: Atom.Atom<A>,
	toMessage: (value: A) => M
) {
	return Stream.unwrap(
		Effect.gen(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			return pipe(
				observe(atom, Function.identity),
				Stream.filter(() => atom === shell.account || !registry.get(shell.blocked)),
				Stream.tap(value =>
					Effect.sync(() => {
						if (!AsyncResult.isFailure(value) || !isDeniedCause(value.cause)) return
						if (needsSignInCause(value.cause) && Option.isNone(registry.get(shell.outcome))) {
							registry.set(shell.signInRequested, true)
						}
						if (atom !== shell.account && AsyncResult.isSuccess(registry.get(shell.account))) shell.recheck()
					})
				),
				Stream.map(toMessage),
				Stream.onStart(
					Effect.sync(() => {
						if (atom !== shell.account) MutableRef.update(shell.reads, Array.append(atom))
					})
				),
				Stream.ensuring(
					Effect.sync(() =>
						MutableRef.update(shell.reads, held =>
							pipe(
								held,
								Array.findFirstIndex(read => read === atom),
								Option.match({onNone: () => held, onSome: index => Array.remove(held, index)})
							)
						)
					)
				)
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

// What a screen keeps of ending the session: what Auth did not end and how many sign-ins had begun then, so a later sign-in no longer shows it, and whether the end is under way. `init` is where it starts and `signedOut` the fields of the answer, the screen's `SignedOut` message.
export const signOutState = {
	fields: {
		signOutProblem: Schema.UndefinedOr(Schema.Struct({signIns: Schema.UndefinedOr(Schema.Int), text: Schema.String})),
		signingOut: Schema.Boolean
	},
	init: {signOutProblem: undefined, signingOut: false},
	signedOut: {changed: Schema.Boolean, problem: Schema.UndefinedOr(Schema.String)}
}

export type SignedOut = Schema.Struct.Type<typeof signOutState.signedOut>

// Starts ending the session unless that is under way; the answer is the screen's `SignedOut` message.
export function startSignOut<Model extends Schema.Struct.Type<typeof signOutState.fields>, Msg, R, L>(
	$: Component.Step<Model, Msg, never, R, L>,
	signedOut: (outcome: SignedOut) => Msg
) {
	if ($.model.signingOut) return $.model
	return $.set({...$.model, signOutProblem: undefined, signingOut: true}).run(
		Command.match(SignOut.make({}), {
			onFailure: error => signedOut({changed: false, problem: error.message}),
			onSuccess: confirmed =>
				signedOut({
					changed: true,
					problem: Boolean.match(confirmed, {
						onFalse: Function.constant('Auth did not confirm ending the shared session.'),
						onTrue: Function.constUndefined
					})
				})
		})
	)
}

// Settles the remaining app-specific adapters while their notices move into the shell.
export function endSignOut<Model extends Schema.Struct.Type<typeof signOutState.fields>, Msg, R, L>(
	$: Component.Step<Model, Msg, never, R, L>,
	outcome: SignedOut,
	signIns?: number
) {
	return $.set({
		...$.model,
		signOutProblem: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(outcome.problem), text => ({signIns, text}))
		),
		signingOut: false
	})
}

// The text Auth left unended, until a sign-in begins.
export function signOutNotice(model: Schema.Struct.Type<typeof signOutState.fields>, signIns?: number) {
	return Option.getOrUndefined(
		pipe(
			Option.fromUndefinedOr(model.signOutProblem),
			Option.filter(found => found.signIns === signIns),
			Option.map(found => found.text)
		)
	)
}

type SessionView = typeof SessionView.Type
const SessionView = Schema.Struct({
	generation: Schema.Int,
	problem: Schema.UndefinedOr(Schema.String),
	saved: Schema.Boolean,
	signOutGate: Schema.UndefinedOr(Schema.String),
	signingOut: Schema.Boolean
})
const initialSession: SessionView = {
	generation: 0,
	problem: undefined,
	saved: false,
	signOutGate: undefined,
	signingOut: false
}

const ShellMessage = UiSchema.TaggedEnum({
	Clock: {now: DateTimeUtcFromFiniteMillis},
	Retry: {},
	Session: {session: SessionView},
	SignIn: {},
	SignInFailed: {text: Schema.String},
	SignInRequested: {},
	SignOut: {},
	SignedIn: {signedIn: Schema.Boolean}
})

// fallow-ignore-next-line unused-export -- Unit tests exercise toolbar payload routing without mounting a view.
export function signOutMessage(payload: unknown, matches?: (payload: unknown) => boolean) {
	if (matches !== undefined && !matches(payload)) return undefined
	return ShellMessage.SignOut()
}

function authenticate() {
	return pipe(
		Authenticate.make({}),
		Command.match({
			onFailure: error => ShellMessage.SignInFailed({text: error.message}),
			onSuccess: signedIn => ShellMessage.SignedIn({signedIn})
		})
	)
}

// The part of every app's screen that is not its own: the clock, the sign-in, the retry and the refusals. `view` draws the app and gets the parts to put in its screen.
function appShell(options: {readonly every: Duration.Input; readonly name: string}) {
	return Component.define({
		message: ShellMessage,
		model: Schema.Struct({
			authError: Schema.Option(Schema.String),
			now: DateTimeUtcFromFiniteMillis,
			redirected: Schema.Boolean,
			session: SessionView,
			signIns: Schema.Int
		}),
		name: `${options.name}Shell`
	}).make({
		init: () => ({
			authError: Option.none(),
			now: DateTime.nowUnsafe(),
			redirected: false,
			session: initialSession,
			signIns: 0
		}),
		parts: (p, model) => ({
			accountGeneration: model.session.generation,
			accountSignOut: {
				canEndRefusedSession: model.session.saved,
				pending: model.session.signingOut,
				press: p.part((el, event: string, matches?: (payload: unknown) => boolean) =>
					el.on(event, payload => signOutMessage(payload, matches))
				),
				problem: model.session.problem
			},
			authenticate: p.part((el, event: string) => el.on(event, ShellMessage.SignIn())),
			now: model.now,
			// The problem that replaces the screen: a sign-in the server asks for, or an account it refuses. `signInFailed` is whether the last sign-in failed, its reason then the text.
			problem: (reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]) => {
				if (model.session.signOutGate !== undefined) {
					return {signIn: true, signInFailed: true, text: model.session.signOutGate}
				}
				if (Array.some(reads, read => AsyncResult.isFailure(read) && needsSignInCause(read.cause))) {
					return {
						signIn: true,
						signInFailed: Option.isSome(model.authError),
						text: Option.getOrElse(model.authError, Function.constant(`Sign in to ${options.name}`))
					}
				}
				if (Array.some(reads, read => AsyncResult.isFailure(read) && isDeniedCause(read.cause))) {
					return {signIn: false, signInFailed: false, text: 'Access denied'}
				}
				return undefined
			},
			retry: p.part((el, event: string) => el.on(event, ShellMessage.Retry())),
			signIns: model.signIns,
			signingIn: p.isRunning(Authenticate)
		}),
		subscriptions: () => [
			Subscription.make(
				'clock',
				observe(clockAtom(options.every), now => ShellMessage.Clock({now}))
			),
			Subscription.make(
				'account-session',
				Stream.unwrap(
					Effect.map(Shell, shell =>
						observe(
							Atom.readable(get => ({
								generation: get(shell.credentials),
								...signOutPresentation(get(shell.account), get(shell.outcome)),
								saved: get(shell.savedSession),
								signingOut: get(shell.signingOut)
							})),
							session => ShellMessage.Session({session})
						)
					)
				)
			),
			Subscription.make(
				'signIn',
				Stream.unwrap(
					Effect.map(Shell, shell =>
						Boolean.match(shell.autoSignIn, {
							onFalse: () => Stream.empty,
							onTrue: () =>
								pipe(
									observe(shell.signInRequested, Function.identity),
									Stream.filter(Function.identity),
									Stream.map(() => ShellMessage.SignInRequested())
								)
						})
					)
				)
			)
		],
		update: {
			Clock: ($, message) => $.evolve({now: message.now}),
			Retry: $ => $.run(Command.asNoop(Refresh.make({authenticated: false}))),
			Session: ($, message) => $.evolve({session: message.session}),
			SignIn: $ => $.evolve({authError: Option.none(), signIns: $.model.signIns + 1}).run(authenticate()),
			SignInFailed: ($, message) => $.evolve({authError: Option.some(message.text)}),
			SignInRequested: $ => {
				if ($.model.redirected) return $.model
				return $.evolve({redirected: true}).run(authenticate())
			},
			SignOut: $ => {
				if ($.model.session.signingOut) return $.model
				return $.run(
					Command.match(SignOut.make({}), {
						onFailure: Function.constant(Component.noop),
						onSuccess: Function.constant(Component.noop)
					})
				)
			},
			SignedIn: $ => $.model
		}
	})
}

export type RouteValue = {readonly _tag: string}

// Back from an item: to the home route from any other, to the page before when the list is behind the item, else to the list.
export function goBack(
	model: {readonly hasListBehind: boolean; readonly route: RouteValue},
	home: RouteValue,
	list: Readonly<Record<string, unknown>>
) {
	if (!Predicate.isTagged(model.route, home._tag)) return Command.asNoop(Router.Replace.make({route: home}))
	if (model.hasListBehind) return Command.asNoop(Router.Back.make({}))
	return Command.asNoop(Router.PatchSearch.make({history: 'replace', patch: list, route: model.route, scroll: false}))
}

// Opening an item from the list pushes a page; from another item it replaces the page.
export function openItem<Route extends RouteValue>(
	route: Route,
	isOpen: (route: Route) => boolean,
	patch: Readonly<Record<string, unknown>>
) {
	return Command.asNoop(
		Router.PatchSearch.make({
			history: Boolean.match(isOpen(route), {
				onFalse: Function.constant('push' as const),
				onTrue: Function.constant('replace' as const)
			}),
			patch,
			route,
			scroll: false
		})
	)
}

// The detail slides in as an item opens and out as it closes.
export function slide<Route extends RouteValue, Step extends {viewTransition: (types?: readonly string[]) => Step}>(
	step: Step,
	isOpen: (route: Route) => boolean,
	from: Route,
	to: Route
) {
	if (isOpen(to) && !isOpen(from)) return step.viewTransition(['design-detail-in'])
	if (!isOpen(to) && isOpen(from)) return step.viewTransition(['design-detail-out'])
	return step
}

// Whether the list stays one step behind the item: it does once the item opened from it.
export function listBehind<Route extends RouteValue>(
	model: {readonly hasListBehind: boolean; readonly route: Route},
	isOpen: (route: Route) => boolean
) {
	return model.hasListBehind || !isOpen(model.route)
}

// The parts that select an item in a list and go back from it.
export function selection<Msg, Props, V extends View.Elements>(
	p: Component.PartsHelper<Msg, Props, V>,
	input: {
		readonly back: Msg
		readonly id: string | Absent
		readonly open: boolean
		readonly select: (id: string) => Msg
	}
) {
	return {
		back: p.part((el, event: string) => el.on(event, input.back)),
		id: Boolean.match(input.open, {onFalse: Function.constUndefined, onTrue: Function.constant(input.id)}),
		select: p.part((el, event: string, id: string) => el.on(event, input.select(id)))
	}
}

export type ScreenParts = {
	readonly reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]
	readonly routeMissing: boolean
}

// The shell's refusals and sign-in come first, then a route the screen does not answer.
function problemOf(screen: ScreenParts, shell: Component.Headless.Parts<ReturnType<typeof appShell>>, missing: string) {
	const refusal = shell.problem(screen.reads)
	if (refusal !== undefined) return {...refusal, back: false}
	if (screen.routeMissing) return {back: true, signIn: false, signInFailed: false, text: missing}
	return undefined
}

// What an app's views draw from: its screen, the shell's parts, and the one problem that replaces the screen.
export type AppScreen<Parts extends ScreenParts> = Parts &
	Omit<Component.Headless.Parts<ReturnType<typeof appShell>>, 'problem'> & {
		readonly problem: ReturnType<typeof problemOf>
	}

// An app's root: the shell around its one screen, which takes the route as a prop beside the shell's clock.
export function shellApp<
	Props extends {readonly route: {readonly _tag: string}},
	Parts extends ScreenParts,
	Needs
>(options: {
	readonly every: Duration.Input
	readonly missing: string
	readonly name: string
	readonly props: Schema.Codec<Props, unknown>
	readonly screen: Component.Headless<
		{readonly now: DateTime.Utc; readonly route: Props['route']; readonly signIns?: number},
		never,
		Parts,
		Needs
	>
}) {
	const AppShell = appShell(options)
	return function App<V extends View.Elements, R>(
		elements: View.Vocabulary<V>,
		view: (h: View.WithTags<never, unknown, V>, screen: AppScreen<Parts>) => View.Content<never, R>
	) {
		return Component.withElements(elements)({
			message: Schema.Never,
			model: Schema.Null,
			name: 'App',
			props: options.props
		}).make({
			init: Function.constNull,
			update: Function.constNull,
			view: h =>
				AppShell(h, {
					view: shell =>
						options.screen(h, {
							key: `${shell.accountGeneration}`,
							props: {now: shell.now, route: h.props.route, signIns: shell.signIns},
							view: screen => view(h, {...screen, ...shell, problem: problemOf(screen, shell, options.missing)})
						})
				})
		})
	}
}
