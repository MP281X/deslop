import {Array, DateTime, Effect, Equal, Function, Option, Schema, Stream, pipe} from 'effect'
import type {Duration, Layer} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Command, Component, Subscription, UiSchema} from 'effect/ui'
import type {View, Router} from 'effect/ui'

import {SignedIn} from '@deslop/components/model'

import {observe} from '#client/atom.ts'
import {clockAtom} from '#client/clock.ts'
import {isDeniedCause, needsSignInCause} from '#client/live-stream.ts'
import {Authenticate, Refresh, Shell, SignOut} from '#client/shell.ts'
import {signOutPresentation, signedIn} from '#client/sign-out.ts'
import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'

class SessionView extends Schema.Class<SessionView, {readonly brand: unique symbol}>('runtime/SessionView')({
	account: Schema.OptionFromUndefinedOr(SignedIn),
	generation: Schema.Int,
	problem: Schema.OptionFromUndefinedOr(Schema.String),
	saved: Schema.Boolean,
	signOutGate: Schema.OptionFromUndefinedOr(Schema.String),
	signingOut: Schema.Boolean
}) {
	static readonly initial = SessionView.make({
		account: Option.none(),
		generation: 0,
		problem: Option.none(),
		saved: false,
		signOutGate: Option.none(),
		signingOut: false
	})
}

export type ShellMessage = typeof ShellMessage.Type
export const ShellMessage = UiSchema.TaggedEnum({
	AcknowledgeSignOutProblem: {},
	Clock: {now: DateTimeUtcFromFiniteMillis},
	Retry: {},
	Session: {session: SessionView},
	SignIn: {},
	SignInFailed: {text: Schema.String},
	SignInRequested: {},
	SignOut: {}
})

export function signOutMessage<Payload>(payload: Payload, matches: (payload: Payload) => boolean) {
	if (!matches(payload)) return undefined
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
			// The sign-out problem he closed on the iPhone, so its alert stays closed until the problem changes or he signs out again.
			acknowledged: Schema.Option(Schema.String),
			authError: Schema.Option(Schema.String),
			now: DateTimeUtcFromFiniteMillis,
			redirected: Schema.Boolean,
			session: SessionView
		}),
		name: `${options.name}Shell`
	}).make({
		init: () => ({
			acknowledged: Option.none(),
			authError: Option.none(),
			now: DateTime.nowUnsafe(),
			redirected: false,
			session: SessionView.initial
		}),
		parts: (p, model) => ({
			accountGeneration: model.session.generation,
			accountSignOut: {
				account: model.session.account,
				acknowledge: p.part((el, event: string) => el.on(event, ShellMessage.AcknowledgeSignOutProblem())),
				canEndRefusedSession: model.session.saved,
				pending: model.session.signingOut,
				press: p.part((el, event: string) => el.on(event, ShellMessage.SignOut())),
				// A shared control, such as a toolbar menu, signs out only for the payload `matches` accepts.
				pressWhen: p.part((el, event: string, matches: (payload: unknown) => boolean) =>
					el.on(event, payload => signOutMessage(payload, matches))
				),
				problem: Option.filter(model.session.problem, text => !Option.contains(model.acknowledged, text))
			},
			appName: options.name,
			authenticate: p.part((el, event: string) => el.on(event, ShellMessage.SignIn())),
			now: model.now,
			// The problem that replaces the screen: a sign-in the server asks for, or an account it refuses. `signInFailed` is whether the last sign-in failed, its reason then the text.
			problem: (reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]) =>
				Option.match(model.session.signOutGate, {
					onNone: () => {
						if (Array.some(reads, read => AsyncResult.isFailure(read) && needsSignInCause(read.cause))) {
							return Option.some({
								signIn: true,
								signInFailed: Option.isSome(model.authError),
								text: Option.getOrElse(model.authError, Function.constant(`Sign in to ${options.name}`))
							})
						}
						if (Array.some(reads, read => AsyncResult.isFailure(read) && isDeniedCause(read.cause))) {
							return Option.some({signIn: false, signInFailed: false, text: 'This account has no access'})
						}
						return Option.none()
					},
					onSome: text => Option.some({signIn: true, signInFailed: true, text})
				}),
			retry: p.part((el, event: string) => el.on(event, ShellMessage.Retry())),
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
							Atom.readable(get =>
								SessionView.make({
									account: signedIn({account: AsyncResult.value(get(shell.account)), saved: get(shell.savedSession)}),
									generation: get(shell.credentials),
									...signOutPresentation(get(shell.account), get(shell.outcome)),
									saved: get(shell.savedSession),
									signingOut: get(shell.signingOut)
								})
							),
							session => ShellMessage.Session({session})
						)
					)
				)
			),
			Subscription.make(
				'signIn',
				Stream.unwrap(
					Effect.map(Shell, shell =>
						shell.signIn === 'automatic'
							? observe(shell.signInRequested, Function.identity).pipe(
									Stream.filter(Function.identity),
									Stream.map(() => ShellMessage.SignInRequested())
								)
							: Stream.empty
					)
				)
			)
		],
		update: {
			AcknowledgeSignOutProblem: $ => $.evolve({acknowledged: $.model.session.problem}),
			Clock: ($, message) => $.evolve({now: message.now}),
			Retry: $ => $.run(Command.asNoop(Refresh.make({}))),
			// Signing in or out swaps the whole page for the problem or back, so the page fades through it.
			Session: ($, message) => {
				const step = $.evolve({session: message.session})
				if (
					$.model.session.generation === message.session.generation &&
					Equal.equals($.model.session.signOutGate, message.session.signOutGate)
				) {
					return step
				}
				return step.viewTransition(['design-page'])
			},
			SignIn: $ => $.evolve({authError: Option.none()}).run(authenticate()),
			SignInFailed: ($, message) => $.evolve({authError: Option.some(message.text)}),
			SignInRequested: $ => {
				if ($.model.redirected) return $.model
				return $.evolve({redirected: true}).run(authenticate())
			},
			// A new attempt forgets the problem he closed, so the same problem from this attempt is said again.
			SignOut: $ => {
				if ($.model.session.signingOut) return $.model
				return $.evolve({acknowledged: Option.none()}).run(
					Command.match(SignOut.make({}), {
						onFailure: Function.constant(Component.noop),
						onSuccess: Function.constant(Component.noop)
					})
				)
			}
		}
	})
}

export type ScreenParts = {
	readonly reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]
	readonly routeMissing: boolean
}

// The shell's refusals and sign-in come first, then a route the screen does not answer.
function problemOf(
	screen: ScreenParts,
	shell: Component.Headless.Parts<ReturnType<typeof appShell>>,
	signInError: Option.Option<string>
) {
	return Option.match(shell.problem(screen.reads), {
		onNone: () =>
			Option.liftPredicate(
				{back: true, signIn: false, signInFailed: false, text: 'Nothing is at this link.'},
				() => screen.routeMissing
			),
		onSome: refusal =>
			pipe(
				signInError,
				Option.filter(() => refusal.signIn && !refusal.signInFailed),
				Option.match({
					onNone: () => ({...refusal, back: false}),
					onSome: text => ({back: false, signIn: true, signInFailed: true, text})
				}),
				Option.some
			)
	})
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
	Needs,
	Workspace
>(options: {
	readonly every: Duration.Input
	readonly name: string
	readonly props: Schema.Codec<Props, unknown>
	readonly screen: Component.Headless<{readonly now: DateTime.Utc; readonly route: Props['route']}, never, Parts, Needs>
	// Why the sign-in that came back to this address failed, said until the next one does.
	readonly signInError?: (route: Props['route']) => Option.Option<string>
	// The layer of workspaceNavigation for a list-detail workspace, else Layer.empty.
	readonly workspace: Layer.Layer<Workspace, never, Router.Router>
}) {
	const AppShell = appShell(options)
	const signInError = options.signInError ?? (() => Option.none<string>())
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
								view: screen =>
									view(h, {...screen, ...shell, problem: problemOf(screen, shell, signInError(h.props.route))})
							})
					})
			}),
			Component.provide(options.workspace, {local: true})
		)
	}
}
