import {Array, DateTime, Effect, Equal, Function, Match, Option, Predicate, Schema, Stream, Struct, pipe} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Command, Component, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import {SIGN_IN_FAILED, SIGN_OUT_FAILED} from '@deslop/components/components'
import {SignedIn} from '@deslop/components/model'

import {LaunchShown, LaunchSink} from '#client/launch.ts'
import {needsSignInCause, refusalOf} from '#client/live-stream.ts'
import {Authenticate, Refresh, Shell, SignOut} from '#client/shell.ts'
import {signedIn, unconfirmed} from '#client/sign-out.ts'
import {isSavedRead} from '#client/snapshot.ts'
import {NOWHERE} from '#client/workspace.ts'
import {isWaiting} from '#shared/auth.ts'
import type {AuthError} from '#shared/auth.ts'
import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'

// What the account's check says so far: nothing yet, who it is, that the server is away or refuses, that a sign-in is needed, or that one is because this browser's sign-out was not confirmed.
const Access = Schema.Literals(['asking', 'away', 'held', 'open', 'signIn'])

function accessOf(account: AsyncResult.AsyncResult<unknown, AuthError>) {
	if (AsyncResult.isInitial(account)) return 'asking'
	const error = Option.getOrUndefined(AsyncResult.error(account))
	if (Predicate.isUndefined(error)) return 'open'
	if (error.reason !== 'SignIn') return 'away'
	return Equal.equals(error, unconfirmed) ? 'held' : 'signIn'
}

class SessionView extends Schema.Class<SessionView, {readonly brand: unique symbol}>('runtime/SessionView')({
	access: Access,
	account: Schema.OptionFromUndefinedOr(SignedIn),
	generation: Schema.Int,
	// Whether the page stands on what this device kept, for want of the tailnet or a sign-in.
	outside: Schema.Boolean
}) {
	static readonly initial = SessionView.make({access: 'asking', account: Option.none(), generation: 0, outside: false})
}

// What failed, as its alert is titled, and why.
const Failure = {text: Schema.String, title: Schema.String}

const ShellMessage = UiSchema.TaggedEnum({
	AcknowledgeSignOutProblem: {},
	Clock: {now: DateTimeUtcFromFiniteMillis},
	Failed: Failure,
	Retry: {},
	Session: {session: SessionView},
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
			session: SessionView,
			// Whether the sign-in screen stood last, which an outage does not change.
			signedOut: Schema.Boolean
		}),
		name: `${options.name}Shell`
	}).make({
		init: () => ({failure: Option.none(), now: DateTime.nowUnsafe(), session: SessionView.initial, signedOut: false}),
		parts: (p, model) => ({
			accountGeneration: model.session.generation,
			accountSignOut: {
				account: model.session.account,
				acknowledge: p.part((el, event: string) => el.on(event, ShellMessage.AcknowledgeSignOutProblem())),
				pending: p.isRunning(SignOut),
				press: p.part((el, event: string) => el.on(event, ShellMessage.SignOut())),
				// Said once it is known whether it goes over the app or on the sign-in screen.
				problem: Option.filter(model.failure, () => !model.signedOut && model.session.access !== 'asking'),
				signIn: p.part((el, event: string) => el.on(event, ShellMessage.SignIn())),
				signsIn: model.session.outside
			},
			appName: options.name,
			authenticate: p.part((el, event: string) => el.on(event, ShellMessage.SignIn())),
			now: model.now,
			// The problem that replaces the screen: a sign-in the server asks for, or an account it refuses or has yet to approve. `signInFailed` is whether the last sign-in, or the sign-out before it, failed, its reason then the text.
			problem: (reads: readonly AsyncResult.AsyncResult<unknown, unknown>[]) => {
				const held = Option.liftPredicate(unconfirmed.message, () => model.session.access === 'held')
				if (
					Option.isSome(held) ||
					model.session.access === 'signIn' ||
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
			retry: p.part((el, event: string) => el.on(event, ShellMessage.Retry())),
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
								SessionView.make({
									access: accessOf(get(shell.account)),
									account: Option.map(AsyncResult.value(get(shell.account)), signedIn),
									generation: get(shell.credentials),
									outside: get(shell.outside)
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
			Retry: $ => $.run(Command.asNoop(Refresh.make({}))),
			// Never retain the previous page in a transition snapshot when access changes.
			Session: ($, message) => {
				const signedOut = Match.value(message.session.access).pipe(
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
export function shellApp<
	Props extends {readonly route: {readonly _tag: string}},
	Parts extends ScreenParts,
	Needs
>(options: {
	readonly name: string
	readonly props: Schema.Codec<Props, unknown>
	readonly screen: Component.Headless<{readonly now: DateTime.Utc; readonly route: Props['route']}, never, Parts, Needs>
	// Why the sign-in that came back to this address failed, said until the next one does.
	readonly signInError?: (route: Props['route']) => Option.Option<string>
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
