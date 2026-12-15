import {Number, Option, Schema, Stream, Struct, pipe, Array, Function} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Subscription, UiSchema} from 'effect/ui'

import type {MessageOptions} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import type {Press, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import type {SessionId, UserId} from '@deslop/runtime/shared/auth'
import {AuthError} from '@deslop/runtime/shared/auth'

import type {AuthScreen, ShellScreen} from '#app'
import {Admit, AuthReadFailure, AuthReads, AuthRoute, Remove, ReturnTo, isHome, navigation, readValue} from '#reads'

import {Pane, paneId, paneOfRoute} from '#home/screen.ts'
import {SignedAccount} from '#identity/contract.ts'
import {Asking, actsFor, isPending, peopleFields, peopleMessages, questionOf} from '#people/screen.ts'
import type {Answer, AskedAct, PeopleRead} from '#people/screen.ts'
import {sessionsFields, sessionsMessages} from '#sessions/screen.ts'
import type {SessionsRead} from '#sessions/screen.ts'

const SIGN_OUT_ACTION = Control.cases.Command.make({
	id: 'sign-out',
	label: 'Sign out',
	symbol: Option.some('rectangle.portrait.and.arrow.right')
})

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Option(SignedAccount)})

// How many answers and session ends have finished, and how the last one ended: the iPhone plays one haptic for each.
export class Writes extends Schema.Class<Writes, {readonly brand: unique symbol}>('auth/Writes')({
	count: Schema.Finite,
	feedback: Schema.Literals(['error', 'success'])
}) {
	static next(writes: Writes, feedback: Writes['feedback']) {
		return Writes.make({count: Number.increment(writes.count), feedback})
	}
}

// The signed-in account and Auth’s own sign-in, with the messages that fill them.
const identityFields = {account: AccountRead, signInError: Schema.OptionFromOptional(Schema.String), writes: Writes}
const identityMessages = {
	Account: {result: AccountRead},
	// The failure an alert said is acknowledged.
	DismissFailure: {},
	// The web's sidebar: the People page, or the sessions on the home.
	ShowPage: {people: Schema.Boolean},
	SignIn: {},
	SignInFailed: {error: AuthError}
}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- effect/ui's evolve rebuilds the model as a plain record.
export const Model = Schema.Struct({...identityFields, ...peopleFields, ...sessionsFields, route: AuthRoute})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...identityMessages,
	...peopleMessages,
	...sessionsMessages,
	Back: {},
	Pick: {pane: Schema.Option(Pane)},
	Route: {route: AuthRoute}
})

// The screens that list people, or one person's browser sessions to end.
export type DirectoryScreen = Extract<AuthScreen, {kind: 'directory'}>
export type ListedScreen = DirectoryScreen | Extract<AuthScreen, {kind: 'sessions'}>
export type AccessScreen = Extract<AuthScreen, {kind: 'access'}>

export function signed(result: AccountRead) {
	return Option.flatten(readValue(result))
}

// Once someone is in, the app that sent them to sign in gets them back.
export function returnAfter(route: AuthRoute, result: AccountRead) {
	if (isSavedRead(result) || !isHome(route) || !Option.exists(signed(result), account => account.role !== 'Waiting')) {
		return []
	}
	return Array.map(Option.toArray(route.search.next), next => Command.asNoop(ReturnTo.make({next})))
}

// A person who is still themselves, and in, keeps what was read for their sessions.
export function sameSessionOwner(previous: Option.Option<SignedAccount>, next: Option.Option<SignedAccount>) {
	return Option.exists(
		Option.all({after: next, before: previous}),
		found => found.before.id === found.after.id && found.before.role !== 'Waiting' && found.after.role !== 'Waiting'
	)
}

// The same person in the same role, so nothing read for them is stale.
export function sameAccount(previous: Option.Option<SignedAccount>, next: Option.Option<SignedAccount>) {
	return Option.makeEquivalence(
		(left: SignedAccount, right: SignedAccount) => left.id === right.id && left.role === right.role
	)(previous, next)
}

// Whoever is signed in is still this person.
export function isViewer(account: AccountRead, viewer: UserId) {
	return Option.exists(signed(account), found => found.id === viewer)
}

// Whoever is signed in and in: a member or an admin.
export function memberOf(account: AccountRead) {
	return Option.filter(signed(account), found => found.role !== 'Waiting')
}

export function adminOf(account: AccountRead) {
	return Option.filter(signed(account), found => found.role === 'Admin')
}

// Whoever is signed in is still this person, and in.
export function isMember(account: AccountRead, viewer: UserId) {
	return Option.exists(memberOf(account), found => found.id === viewer)
}

// A saved directory can show a request, but only a current admin and waiting list can answer it.
export function answeringAdmin(model: Model) {
	return Option.filter(
		adminOf(model.account),
		() => AsyncResult.isSuccess(model.account) && AsyncResult.isSuccess(model.people)
	)
}

// The act a choice gives an admin, while no other write is on its way and the act still fits the person.
export function answerOf(model: Model, answer: Answer) {
	return Option.all({
		admin: answeringAdmin(model),
		answer: Option.liftPredicate(
			answer,
			found =>
				!isPending(model.admission) &&
				Option.exists(readValue(model.people), rows =>
					Array.some(rows, person => person.id === found.id && Array.contains(actsFor(person.role), found.act))
				)
		)
	})
}

// The denial or removal an admin confirms, while no other write is on its way and the act still fits the person. The confirmation names both, so it holds whichever of the dialog's close and its answer arrives first.
export function confirmable(model: Model, asked: {readonly act: AskedAct; readonly id: UserId}) {
	return Option.all({
		admin: answeringAdmin(model),
		target: Option.liftPredicate(
			Asking.make(asked),
			target => !isPending(model.admission) && Option.isSome(questionOf(model.people, Option.some(target)))
		)
	})
}

// The write an act sends: approving or denying answers a request, removing takes a member out.
export function actOn(viewer: UserId, answer: {readonly act: Answer['act']; readonly id: UserId}) {
	const settle = {
		onFailure: (error: {readonly message: string}) =>
			Message.Admission({error: Option.some(error.message), id: answer.id, viewer}),
		onSuccess: () => Message.Admission({error: Option.none(), id: answer.id, viewer})
	}
	if (answer.act === 'remove') return pipe(Remove.make({id: answer.id}), Command.match(settle))
	return pipe(Admit.make({allow: answer.act === 'approve', id: answer.id}), Command.match(settle))
}

export function showSignOut(viewer: Option.Option<SignedAccount>) {
	if (!Option.exists(viewer, Struct.get('signOut'))) return []
	return [SIGN_OUT_ACTION]
}

export function accessState(account: AccountRead, viewer: Option.Option<SignedAccount>) {
	if (Option.exists(viewer, found => found.role === 'Waiting')) return 'waiting'
	// Auth shows its own sign-in for a refused account, rather than a shell gate.
	if (AsyncResult.isFailure(account) && isDeniedCause(account.cause)) return 'sign-in'
	if (Option.exists(readValue(account), Option.isNone)) return 'sign-in'
	return 'refused'
}

export function withSignOut(screen: ShellScreen) {
	if (screen.kind === 'not-found') return screen
	const signOut = screen.accountSignOut
	const baseToolbar = screen.toolbar
	function actions(items: readonly ToolbarAction[]) {
		return Array.map(items, item => {
			if (item.id === 'sign-out') return {...item, disabled: signOut.pending}
			return item
		})
	}
	const toolbar = {
		actions: actions(baseToolbar.actions),
		choose: (el, event, identify) =>
			signOut.pressWhen(
				baseToolbar.choose(el, event, payload => Option.filter(identify(payload), id => id !== 'sign-out')),
				event,
				payload => Option.contains(identify(payload), 'sign-out')
			)
	} satisfies ToolbarOptions
	if (screen.kind === 'access') {
		// Auth draws its own access screen. With no other shell reads or missing route, a shell gate is a sign-out notice; the runtime retries an unconfirmed sign-out itself.
		const notices = pipe(
			signOut.problem,
			Option.orElse(() => Option.map(screen.problem, Struct.get('text'))),
			Option.map(text => ({retry: false, text})),
			Option.toArray
		)
		const accessToolbar =
			signOut.canEndRefusedSession && Array.isReadonlyArrayEmpty(toolbar.actions)
				? {actions: actions([SIGN_OUT_ACTION]), choose: toolbar.choose}
				: toolbar
		return {...screen, entries: [...notices, ...screen.entries], toolbar: accessToolbar}
	}
	return {...screen, toolbar}
}

// What the access screen hands the shell's problem screen.
type AccessProblemOptions = MessageOptions & {
	retry?: Press
	signIn?: {press: Press; running: boolean}
	signOutProblem?: string
}

// What the screen for someone not in yet says, the same on both hosts: sign in, wait for an admin, or why they were refused.
function accessMessage(screen: AccessScreen, texts: readonly string[]) {
	if (screen.state === 'waiting') return {kind: 'waiting', title: 'Waiting for an Admin'} satisfies MessageOptions
	if (screen.state === 'refused') {
		return {
			cause: pipe(texts, Array.get(0), Option.getOrElse(Function.constant('Auth refused this account.'))),
			kind: 'refused',
			title: 'Access Denied'
		} satisfies MessageOptions
	}
	return {kind: 'sign-in', title: 'Sign in to Auth'} satisfies MessageOptions
}

// What the screen for someone not in yet offers: sign in, wait for an admin, or read why they were refused.
export function accessProblem(screen: AccessScreen) {
	const texts = Array.map(screen.entries, Struct.get('text'))
	const stopped = screen.state === 'refused'
	return {
		...accessMessage(screen, texts),
		...pipe(screen.entries, Array.some(Struct.get('retry')), retry => (retry ? {retry: screen.retry} : {})),
		...(screen.state === 'sign-in' && {signIn: {press: screen.signIn, running: screen.startingSignIn}}),
		...pipe(
			screen.error,
			Option.orElse(() => Array.get(texts, stopped ? 1 : 0)),
			Option.match({onNone: Function.constant({}), onSome: signOutProblem => ({signOutProblem})})
		)
	} satisfies AccessProblemOptions
}

// The home with one item open, or none for the list.
function homeWith(route: Extract<AuthRoute, {_tag: 'Home'}>, item: Option.Option<Pane>) {
	const none = {person: Option.none<UserId>(), session: Option.none<SessionId>()}
	return AuthRoute.Home({
		search: {
			...route.search,
			...Option.match(item, {
				onNone: () => none,
				onSome: pane =>
					Pane.match(pane, {
						Person: found => ({...none, page: Option.some('people' as const), person: Option.some(found.id)}),
						Session: found => ({...none, page: Option.none<'people'>(), session: Option.some(found.id)})
					})
			})
		}
	})
}

// What choosing a row of the list does to the route: a person (for an admin) or a session opens beside it, none is Back to the list.
export function pickStep(model: Model, picked: Option.Option<Pane>) {
	const route = model.route
	if (!isHome(route)) return Option.none()
	return Option.match(picked, {
		onNone: () => Option.some(navigation.issue('back', route, homeWith(route, Option.none()))),
		onSome: pane =>
			Option.map(Pane.match(pane, {Person: () => adminOf(model.account), Session: () => memberOf(model.account)}), () =>
				navigation.issue('select', route, homeWith(route, Option.some(pane)))
			)
	})
}

// The open item a live read no longer holds, removed, denied or ended anywhere, leaves its page for the list. The device's saved copy is no answer: it leaves out people waiting to join, so a link to one would otherwise close before Auth answers.
export function leaveGone(route: AuthRoute, reads: {readonly people?: PeopleRead; readonly sessions?: SessionsRead}) {
	if (!isHome(route)) return []
	return Option.exists(paneOfRoute(route), pane =>
		Pane.match(pane, {
			Person: found =>
				pipe(
					Option.fromUndefinedOr(reads.people),
					Option.filter(read => !isSavedRead(read)),
					Option.flatMap(readValue),
					Option.exists(rows => !Array.some(rows, person => person.id === found.id))
				),
			Session: found =>
				pipe(
					Option.fromUndefinedOr(reads.sessions),
					Option.filter(read => !isSavedRead(read)),
					Option.flatMap(readValue),
					Option.exists(rows => !Array.some(rows, session => session.id === found.id))
				)
		})
	)
		? [navigation.issue('back', route, homeWith(route, Option.none()))]
		: []
}

// What failed on an item, said on its page on the web and as an alert on the iPhone: an act on a person, or the end of a session.
export function failureOf(model: Model) {
	return pipe(
		model.endFailed,
		Option.map(id => ({
			cause: 'It is still signed in.',
			id: paneId(Pane.cases.Session.make({id})),
			text: 'Couldn’t end session',
			title: 'Couldn’t End Session'
		})),
		Option.orElse(() =>
			Option.flatMap(model.admission, found =>
				Option.map(found.error, text => ({
					cause: text,
					id: paneId(Pane.cases.Person.make({id: found.id})),
					text,
					title: 'Couldn’t Change Access'
				}))
			)
		)
	)
}

// Once sign-out settles, a sealed host cannot read its own account to show the sign-in screen.
export const sealedSignOut = Subscription.make(
	'sealed-sign-out',
	Stream.unwrap(
		AuthReads.useSync(reads =>
			observe(reads.signedOut, Function.identity).pipe(
				Stream.filter(Function.identity),
				Stream.map(() => Message.Account({result: AsyncResult.success(Option.none())}))
			)
		)
	)
)
