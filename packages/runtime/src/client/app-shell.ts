import {Array, DateTime, Effect, Equal, Function, Match, Option, Predicate, Schema, Stream, Struct, pipe} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Command, Component, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import {SIGN_IN_FAILED, SIGN_OUT_FAILED} from '@deslop/components/components'

import {LaunchShown, LaunchSink} from '#client/launch.ts'
import {isDeniedCause, needsSignInCause, refusalOf} from '#client/live-stream.ts'
import {press} from '#client/parts.ts'
import {AccountRead, Authenticate, Refresh, Shell, SignOut} from '#client/shell.ts'
import {signedIn, unconfirmed} from '#client/sign-out.ts'
import {isSavedRead} from '#client/snapshot.ts'
import {Mismatch, UpdateApp} from '#client/version.ts'
import {NOWHERE} from '#client/workspace.ts'
import {isWaiting} from '#shared/auth.ts'
import type {AuthError} from '#shared/auth.ts'
import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'

// What the account's check says so far: nothing yet, who it is, that the server is away or refuses, that a sign-in is needed, or that one is because this browser's sign-out was not confirmed.
function accessOf(account: AsyncResult.AsyncResult<unknown, AuthError>) {
	if (AsyncResult.isInitial(account)) return 'asking'
	const error = Option.getOrUndefined(AsyncResult.error(account))
	if (Predicate.isUndefined(error)) return 'open'
	if (error.reason !== 'SignIn') return 'away'
	return Equal.equals(error, unconfirmed) ? 'held' : 'signIn'
}

// Who uses the app and whether its server answers, which every screen takes beside the clock and the route. A screen starts anew with another generation.
export class Session extends Schema.Class<Session, {readonly brand: unique symbol}>('runtime/Session')({
	account: AccountRead,
	// Nothing is shown until the server names the account again.
	blocked: Schema.Boolean,
	generation: Schema.Int,
	// Whether the app and its server are known to be different versions.
	mismatch: Schema.Option(Mismatch),
	// Whether the page stands on what this device kept, for want of the tailnet or a sign-in.
	outside: Schema.Boolean,
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean
}) {
	static readonly initial = Session.make({
		account: AsyncResult.initial(),
		blocked: false,
		generation: 0,
		mismatch: Option.none(),
		outside: false,
		reachable: true
	})

	// Writes need the account let in, not only a copy of it.
	static admitted(session: Session) {
		return (
			Option.isSome(AsyncResult.value(session.account)) &&
			!(AsyncResult.isFailure(session.account) && isDeniedCause(session.account.cause))
		)
	}
}

// What every app's screen is given.
export function screenProps<Route>(route: Schema.Codec<Route, unknown>) {
	return Schema.Struct({now: DateTimeUtcFromFiniteMillis, route, session: Session})
}

// What failed, as its alert is titled, and why.
const Failure = {text: Schema.String, title: Schema.String}

const ShellMessage = UiSchema.TaggedEnum({
	AcknowledgeSignOutProblem: {},
	Clock: {now: DateTimeUtcFromFiniteMillis},
	Failed: Failure,
	Retry: {},
	Session: {session: Session},
	SignIn: {},
	SignOut: {}
})

// The part of every app's screen that is not its own: the clock, the sign-in, the retry and the refusals. `view` draws the app and gets the parts to put in its screen.
function appShell(options: {readonly name: string}) {
	return Component.define({
		message: ShellMessage,
		model: Schema.Struct({
			// Why the last sign-in or sign-out failed, until the next one or until someone is let in.
			failure: Schema.Option(Schema.Struct(Failure)),
			now: DateTimeUtcFromFiniteMillis,
			session: Session,
			// Whether the sign-in screen stood last, which an outage does not change.
			signedOut: Schema.Boolean
		}),
		name: `${options.name}Shell`
	}).make({
		init: () => ({failure: Option.none(), now: DateTime.nowUnsafe(), session: Session.initial, signedOut: false}),
		parts: (p, model) => ({
			accountSignOut: {
				account: Option.map(AsyncResult.value(model.session.account), signedIn),
				acknowledge: press(p, ShellMessage.AcknowledgeSignOutProblem()),
				pending: p.isRunning(SignOut),
				press: press(p, ShellMessage.SignOut()),
				// Said once it is known whether it goes over the app or on the sign-in screen.
				problem: Option.filter(model.failure, () => !model.signedOut && accessOf(model.session.account) !== 'asking'),
				signIn: press(p, ShellMessage.SignIn()),
				signsIn: model.session.outside
			},
			appName: options.name,
			authenticate: press(p, ShellMessage.SignIn()),
			now: model.now,
			// The problem that replaces the screen: a sign-in the server asks for, or an account it refuses or has yet to approve. `signInFailed` is whether the last sign-in, or the sign-out before it, failed, its reason then the text.
			problem: (screen: readonly AsyncResult.AsyncResult<unknown, unknown>[]) => {
				const access = accessOf(model.session.account)
				const reads = [model.session.account, ...screen]
				const held = Option.liftPredicate(unconfirmed.message, () => access === 'held')
				if (
					Option.isSome(held) ||
					access === 'signIn' ||
					Array.some(reads, read => AsyncResult.isFailure(read) && needsSignInCause(read.cause))
				) {
					const failure = pipe(
						model.failure,
						Option.map(Struct.get('text')),
						Option.orElse(() => held)
					)
					return Option.some({
						signIn: true,
						signInFailed: Option.isSome(failure),
						text: Option.getOrElse(failure, Function.constant(`Sign in to ${options.name}`)),
						waiting: false
					})
				}
				return pipe(
					reads,
					Array.findFirst(read => (AsyncResult.isFailure(read) ? refusalOf(read.cause) : Option.none())),
					Option.map(refusal => ({
						signIn: false,
						signInFailed: false,
						text: refusal.message,
						waiting: isWaiting(refusal)
					}))
				)
			},
			retry: press(p, ShellMessage.Retry()),
			session: model.session,
			signingIn: p.isRunning(Authenticate)
		}),
		subscriptions: () => [
			Subscription.make(
				'clock',
				Stream.mapEffect(Stream.tick('1 minute'), () => Effect.map(DateTime.now, now => ShellMessage.Clock({now})))
			),
			Subscription.make(
				'account-session',
				Stream.unwrap(
					Effect.map(Shell, shell =>
						pipe(
							Atom.readable(get =>
								Session.make({
									account: get(shell.account),
									blocked: get(shell.blocked),
									generation: get(shell.credentials),
									mismatch: get(shell.mismatch),
									outside: get(shell.outside),
									reachable: get(shell.reachable)
								})
							),
							Atom.toStream,
							Stream.map(session => ShellMessage.Session({session}))
						)
					)
				)
			)
		],
		update: {
			AcknowledgeSignOutProblem: $ => $.evolve({failure: Option.none()}),
			Clock: ($, message) => $.evolve({now: message.now}),
			Failed: ($, message) => $.evolve({failure: Option.some(Struct.pick(message, ['text', 'title']))}),
			// Between different versions only an update helps, which the same button then offers.
			Retry: $ =>
				$.run(
					Option.exists($.model.session.mismatch, mismatch => mismatch.standing === 'Ready')
						? Command.asNoop(UpdateApp.make({}))
						: Command.asNoop(Refresh.make({}))
				),
			// Never retain the previous page in a transition snapshot when access changes.
			Session: ($, message) => {
				const signedOut = Match.value(accessOf(message.session.account)).pipe(
					Match.whenOr('held', 'signIn', Function.constTrue),
					Match.when('open', Function.constFalse),
					Match.whenOr('asking', 'away', Function.constant($.model.signedOut)),
					Match.exhaustive
				)
				return $.evolve({
					failure: $.model.signedOut && !signedOut ? Option.none() : $.model.failure,
					session: message.session,
					signedOut
				})
			},
			SignIn: $ =>
				$.evolve({failure: Option.none()}).run(
					pipe(
						Authenticate.make({}),
						Command.match({
							onFailure: error => ShellMessage.Failed({text: error.message, title: SIGN_IN_FAILED}),
							onSuccess: Function.constant(Component.noop)
						})
					)
				),
			SignOut: $ =>
				$.evolve({failure: Option.none()}).run(
					Command.match(SignOut.make({}), {
						onFailure: error => ShellMessage.Failed({text: error.message, title: SIGN_OUT_FAILED}),
						onSuccess: Function.constant(Component.noop)
					})
				)
		}
	})
}

export type ScreenParts = {
	readonly reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]
	readonly routeMissing: boolean
	// The reads that what the address names is drawn from; none while it waits or failed.
	readonly shown: Option.Option<readonly AsyncResult.AsyncResult<unknown, unknown>[]>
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
				{back: true, signIn: false, signInFailed: false, text: NOWHERE, waiting: false},
				() => screen.routeMissing
			),
		onSome: refusal =>
			pipe(
				signInError,
				Option.filter(() => refusal.signIn && !refusal.signInFailed),
				Option.match({
					onNone: () => ({...refusal, back: false}),
					onSome: text => ({back: false, signIn: true, signInFailed: true, text, waiting: false})
				}),
				Option.some
			)
	})
}

// Tells how far the launch has come, once what it says is drawn.
const Launch = Component.define({
	message: Schema.Never,
	model: Schema.Null,
	name: 'Launch',
	props: Schema.Struct({shown: LaunchShown})
}).make({
	init: Function.constNull,
	parts: () => ({}),
	subscriptions: $ =>
		Array.map(Array.dedupe([LaunchShown.cases.Frame.make({}), $.props.shown]), shown =>
			Subscription.make(shown._tag, Stream.fromEffectDrain(Effect.flatMap(LaunchSink, tell => tell(shown))))
		),
	update: Function.constNull
})

function launchShown(screen: ScreenParts, problem: Option.Option<unknown>) {
	if (Option.isSome(problem)) return LaunchShown.cases.Problem.make({})
	return Option.match(screen.shown, {
		onNone: () => LaunchShown.cases.Frame.make({}),
		onSome: reads => LaunchShown.cases.Content.make({kept: Array.some(reads, isSavedRead)})
	})
}

// What an app's views draw from: its screen, the shell's parts, and the one problem that replaces the screen.
export type AppScreen<Parts extends ScreenParts> = Parts &
	Omit<Component.Headless.Parts<ReturnType<typeof appShell>>, 'problem'> & {
		readonly problem: ReturnType<typeof problemOf>
	}

// An app's root: the shell around its one screen, which takes the route as a prop beside the shell's clock.
export function shellApp<Route extends {readonly _tag: string}, Parts extends ScreenParts, Needs>(options: {
	readonly name: string
	readonly route: Schema.Codec<Route, unknown>
	readonly screen: Component.Headless<
		{readonly now: DateTime.Utc; readonly route: Route; readonly session: Session},
		never,
		Parts,
		Needs
	>
	// Why the sign-in that came back to this address failed, said until the next one does.
	readonly signInError?: (route: Route) => Option.Option<string>
}) {
	const AppShell = appShell(options)
	const signInError = options.signInError ?? (() => Option.none())
	return function App<V extends View.Elements, R>(
		elements: View.Vocabulary<V>,
		view: (h: View.WithTags<never, unknown, V>, screen: AppScreen<Parts>) => View.Content<never, R>
	) {
		return Component.withElements(elements)({
			message: Schema.Never,
			model: Schema.Null,
			name: 'App',
			props: Schema.Struct({route: options.route})
		}).make({
			init: Function.constNull,
			update: Function.constNull,
			view: h =>
				AppShell(h, {
					view: shell =>
						options.screen(h, {
							key: `${shell.session.generation}`,
							props: {now: shell.now, route: h.props.route, session: shell.session},
							view: screen => {
								const problem = problemOf(screen, shell, signInError(h.props.route))
								return Launch(h, {
									props: {shown: launchShown(screen, problem)},
									view: () => view(h, {...screen, ...shell, problem})
								})
							}
						})
				})
		})
	}
}
