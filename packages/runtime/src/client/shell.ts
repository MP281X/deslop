import {
	Array,
	Boolean,
	Cause,
	Context,
	DateTime,
	Effect,
	Function,
	Layer,
	MutableHashMap,
	Option,
	Predicate,
	Record,
	Schema,
	Stream,
	SubscriptionRef,
	pipe
} from 'effect'
import type {Duration} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {Absent} from '@deslop/components/model'
import {DetailPane, WorkspaceFrame} from '@deslop/components/model'
import {RouteIntent, routeDecision, trackHistory} from '@deslop/components/navigation'

import {accountLifecycle, signOutPresentation, signOutProblem} from '#client/account.ts'
import type {AccountHost} from '#client/account.ts'
import {observe, refreshFailed} from '#client/atom.ts'
import {clockAtom} from '#client/clock.ts'
import {blockingFailure, isDeniedCause, isDropped, needsSignInCause} from '#client/live-stream.ts'
import type {layerSocketProtocol} from '#client/protocol.ts'
import {AuthError} from '#shared/auth.ts'
import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'

// A retired socket cannot deliver a late reply or accept another request, even if its client is still held by a command.
const retired = RpcClientError.RpcClientError.make({
	reason: Socket.SocketOpenError.make({cause: 'The account changed', kind: 'Unknown'})
})

type LiveRead = Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>

function makeShell(
	transport: ReturnType<typeof layerSocketProtocol>,
	host: AccountHost,
	autoSignIn: boolean,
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
			yield* pipe(Effect.sleep('300 millis'), Effect.andThen(SubscriptionRef.set(elapsed, true)), Effect.forkScoped)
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
class SignOut extends Command.Service<SignOut>()('Shell/SignOut', {
	args: {},
	error: AuthError,
	success: Schema.Boolean
}) {}

// Reads the live data again and keeps running until it has arrived.
class Pull extends Command.Service<Pull>()('Shell/Pull', {args: {}}) {}

export class OpenUrl extends Command.Service<OpenUrl>()('Shell/OpenUrl', {args: {url: Schema.String}}) {}

// Reads the account again and retries the failed reads; the account lifecycle alone rotates credentials.
class Refresh extends Command.Service<Refresh>()('Shell/Refresh', {args: {}}) {
	static readonly layer = this.toLayer(Shell.useSync(shell => () => Effect.sync(shell.retry)))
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
			Pull.toLayer(Effect.map(Shell, shell => () => shell.pull)),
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
			return pipe(
				Atom.toStream(atom),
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
	FirstReadElapsed: {},
	Pull: {},
	Retry: {},
	Session: {session: SessionView},
	SignIn: {},
	SignInFailed: {text: Schema.String},
	SignInRequested: {},
	SignOut: {}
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
			onSuccess: Function.constant(Component.noop)
		})
	)
}

// The part of every app's screen that is not its own: the clock, the sign-in, the retry and the refusals. `view` draws the app and gets the parts to put in its screen.
function appShell(options: {readonly every: Duration.Input; readonly name: string}) {
	return Component.define({
		message: ShellMessage,
		model: Schema.Struct({
			authError: Schema.Option(Schema.String),
			firstReadElapsed: Schema.Boolean,
			now: DateTimeUtcFromFiniteMillis,
			redirected: Schema.Boolean,
			session: SessionView
		}),
		name: `${options.name}Shell`
	}).make({
		init: () => ({
			authError: Option.none(),
			firstReadElapsed: false,
			now: DateTime.nowUnsafe(),
			redirected: false,
			session: initialSession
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
			hideInitialPlaceholder: !model.firstReadElapsed && model.session.generation === 0,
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
			pull: p.part((el, event: string) => el.on(event, ShellMessage.Pull())),
			pulling: p.isRunning(Pull),
			retry: p.part((el, event: string) => el.on(event, ShellMessage.Retry())),
			signingIn: p.isRunning(Authenticate)
		}),
		subscriptions: () => [
			Subscription.make(
				'first-read',
				Stream.unwrap(
					Effect.map(
						Effect.serviceOption(NativeFirstRead),
						Option.match({
							onNone: () => Stream.empty,
							onSome: elapsed =>
								pipe(
									SubscriptionRef.changes(elapsed),
									Stream.filter(Function.identity),
									Stream.take(1),
									Stream.map(() => ShellMessage.FirstReadElapsed())
								)
						})
					)
				)
			),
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
			FirstReadElapsed: $ => $.evolve({firstReadElapsed: true}),
			Pull: $ => $.evolve({firstReadElapsed: true}).run(Command.asNoop(Pull.make({}))),
			Retry: $ => $.evolve({firstReadElapsed: true}).run(Command.asNoop(Refresh.make({}))),
			// Signing in or out swaps the whole page for the problem or back, so the page fades through it.
			Session: ($, message) => {
				const step = $.evolve({session: message.session})
				if (
					$.model.session.generation === message.session.generation &&
					$.model.session.signOutGate === message.session.signOutGate
				) {
					return step
				}
				return step.viewTransition(['design-page'])
			},
			SignIn: $ => $.evolve({authError: Option.none(), firstReadElapsed: true}).run(authenticate()),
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
			}
		}
	})
}

export type RouteValue = {readonly _tag: string}

class NavigateWorkspace extends Command.Service<NavigateWorkspace>()('NavigateWorkspace', {
	args: {from: Schema.String, intent: RouteIntent, to: Schema.String}
}) {}

export function workspaceNavigation<Route extends RouteValue & {readonly search: Readonly<Record<string, unknown>>}>(
	routes: {
		readonly parse: (url: string) => Option.Option<Route>
		readonly print: (route: Route) => string
		readonly printPath: (route: Route) => string
	},
	depth: (route: Route) => number | Absent,
	parent: (previous: Route, target: Route) => boolean
) {
	return {
		issue: (intent: RouteIntent, from: Route, to: Route) =>
			Command.asNoop(NavigateWorkspace.make({from: routes.print(from), intent, to: routes.print(to)})),
		layer: NavigateWorkspace.toLayer(
			Effect.gen(function* () {
				const router = yield* Router.Router
				const history = yield* trackHistory
				return request =>
					Stream.runForEachWhile(history, state =>
						Option.match(Option.all({from: routes.parse(router.location().url), to: routes.parse(request.to)}), {
							onNone: () => Effect.succeed(false),
							onSome: route => {
								if (routes.print(route.from) !== request.from) return Effect.succeed(false)
								const decision = routeDecision(
									request.intent,
									route.from,
									route.to,
									pipe(state.entries, Array.get(state.index - 1), Option.flatMap(routes.parse)),
									{depth, equal: (left, right) => routes.print(left) === routes.print(right), parent}
								)
								if (decision === undefined) return Effect.succeed(false)
								if (decision === 'back') return Effect.as(router.back, false)
								if (routes.printPath(route.from) !== routes.printPath(route.to)) {
									return Effect.as(router.replace(route.to), false)
								}
								return Effect.as(
									router.patchSearch(
										route.from,
										{...Record.map(route.from.search, Function.constUndefined), ...route.to.search},
										{history: decision, scroll: false}
									),
									false
								)
							}
						})
					)
			})
		)
	}
}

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
	readonly screen: Component.Headless<{readonly now: DateTime.Utc; readonly route: Props['route']}, never, Parts, Needs>
	// fallow-ignore-next-line private-type-leak -- Apps supply the navigation layer made by workspaceNavigation, not its command.
	readonly workspace?: Layer.Layer<NavigateWorkspace, never, Router.Router>
}) {
	const AppShell = appShell(options)
	return function App<V extends View.Elements, R>(
		elements: View.Vocabulary<V>,
		view: (h: View.WithTags<never, unknown, V>, screen: AppScreen<Parts>) => View.Content<never, R>
	) {
		return pipe(
			Component.withElements(elements)({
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
								props: {now: shell.now, route: h.props.route},
								view: screen => view(h, {...screen, ...shell, problem: problemOf(screen, shell, options.missing)})
							})
					})
			}),
			Component.provide(Layer.effect(DetailPane, SubscriptionRef.make(false)), {local: true}),
			Component.provide(
				Option.match(Option.fromUndefinedOr(options.workspace), {
					onNone: () => Layer.empty,
					onSome: navigation => Layer.merge(navigation, Layer.succeed(WorkspaceFrame, true))
				}),
				{local: true}
			)
		)
	}
}
