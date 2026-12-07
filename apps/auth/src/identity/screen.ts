import {Option, Schema, Stream, pipe, Array, Function} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Router, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {Press, ToolbarActionOptions, ToolbarOptions} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import type {UserId} from '@deslop/runtime/shared/auth'
import {AuthError} from '@deslop/runtime/shared/auth'

import type {AuthScreen, ShellScreen} from '#app'
import {Admit, AuthReadFailure, AuthReads, AuthRoute, ReturnTo, isHome, readValue} from '#reads'
import type {Reader} from '#reads'

import {Pane, paneFromId} from '#home/screen.ts'
import {SignedAccount} from '#identity/contract.ts'
import {
	admissionOf,
	denialOf,
	group,
	isPending,
	notice,
	peopleFields,
	peopleMessages,
	personDetail,
	personRow
} from '#people/screen.ts'
import type {Found, Notice} from '#people/screen.ts'
import {sessionEntries, sessionsFields, sessionsMessages} from '#sessions/screen.ts'

const SIGN_OUT_ACTION = {
	id: 'sign-out',
	label: 'Sign out',
	symbol: 'rectangle.portrait.and.arrow.right'
} satisfies ToolbarActionOptions

const AccountRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Option(SignedAccount)})
export type AccountRead = typeof AccountRead.Type

// The signed-in account and Auth’s own sign-in, with the messages that fill them.
const identityFields = {account: AccountRead, signInError: Schema.OptionFromOptional(Schema.String)}
const identityMessages = {Account: {result: AccountRead}, SignIn: {}, SignInFailed: {error: AuthError}}

export type Model = typeof Model.Type
export const Model = Schema.Struct({
	...identityFields,
	...peopleFields,
	...sessionsFields,
	hasListBehind: Schema.Boolean,
	route: AuthRoute
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...identityMessages,
	...peopleMessages,
	...sessionsMessages,
	Back: {},
	Pick: {id: Schema.String},
	Route: {route: AuthRoute}
})

// The screens that list people, or one person's browser sessions to end.
export type DirectoryScreen = Extract<AuthScreen, {kind: 'directory'}>
export type ListedScreen = DirectoryScreen | Extract<AuthScreen, {kind: 'sessions'}>
export type AccessScreen = Extract<AuthScreen, {kind: 'access'}>

// The people an admin lists beside the viewer's sessions: everyone but the viewer.
export function othersOf(screen: ListedScreen) {
	if (screen.kind !== 'directory') return []
	return pipe(
		screen.groups,
		Array.flatMap(found => found.entries),
		Array.flatMap(entry =>
			entry.kind === 'row' && Option.getOrUndefined(screen.id) !== entry.row.item.id ? [entry.row] : []
		)
	)
}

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

// The answer a choice gives an admin to send, while no other is on its way and the person still waits.
export function answerOf(model: Model, id: string) {
	return Option.all({
		admin: adminOf(model.account),
		answer: Option.filter(
			admissionOf(id),
			answer =>
				!isPending(model.admission) &&
				Option.exists(readValue(model.people), rows =>
					Array.some(rows, person => person.id === answer.id && person.role === 'Waiting')
				)
		)
	})
}

// The denial an admin confirms, while no other answer is on its way and the person still waits.
export function denialToConfirm(model: Model) {
	return Option.all({
		admin: adminOf(model.account),
		target: Option.filter(
			model.denying,
			() => !isPending(model.admission) && Option.isSome(denialOf(model.people, model.denying))
		)
	})
}

export function admit(viewer: UserId, answer: {allow: boolean; id: UserId}) {
	return pipe(
		Admit.make(answer),
		Command.match({
			onFailure: error => Message.Admission({error: Option.some(error.message), id: answer.id, viewer}),
			onSuccess: () => Message.Admission({error: Option.none(), id: answer.id, viewer})
		})
	)
}

export function showSignOut(viewer: Option.Option<SignedAccount>) {
	if (!Option.exists(viewer, found => found.signOut)) return []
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
	function actions(items: readonly ToolbarActionOptions[]) {
		return Array.map(items, item => {
			if (item.id === 'sign-out') return {...item, disabled: signOut.pending}
			return item
		})
	}
	const runs = {
		choose: (el, event, identify) =>
			signOut.pressWhen(
				baseToolbar.choose(el, event, payload => Option.filter(identify(payload), id => id !== 'sign-out')),
				event,
				payload => Option.contains(identify(payload), 'sign-out')
			),
		reload: (el, event, _target) => screen.retry(el, event)
	} satisfies {choose: ToolbarOptions['choose']; reload: View.Part<string, [event: string, target: Reader]>}
	const toolbar = {actions: actions(baseToolbar.actions), choose: runs.choose}
	// Auth draws its own access screen. With no other shell reads or missing route, a shell gate is a sign-out notice; the runtime retries an unconfirmed sign-out itself.
	const notices = pipe(
		signOut.problem,
		Option.orElse(() => Option.map(screen.problem, problem => problem.text)),
		Option.map(text => notice(text)),
		Option.toArray
	)
	if (screen.kind === 'access') {
		const accessToolbar =
			signOut.canEndRefusedSession && Array.isReadonlyArrayEmpty(toolbar.actions)
				? {actions: actions([SIGN_OUT_ACTION]), choose: runs.choose}
				: toolbar
		return {...screen, entries: [...notices, ...screen.entries], reload: runs.reload, toolbar: accessToolbar}
	}
	if (screen.kind === 'sessions') {
		return {
			...screen,
			detail: {...screen.detail, notes: [...notices, ...screen.detail.notes]},
			reload: runs.reload,
			toolbar
		}
	}
	return {
		...screen,
		detail: Option.map(screen.detail, detail => ({...detail, notes: [...notices, ...detail.notes]})),
		detailToolbar: actions(screen.detailToolbar),
		reload: runs.reload,
		toolbar
	}
}

export function selectedDetail(
	model: Model,
	viewer: SignedAccount,
	selected: Option.Option<UserId>,
	account: readonly Notice[],
	now: DateTime.Utc
): Found {
	return pipe(
		selected,
		Option.filter(id => id !== viewer.id && viewer.role === 'Admin'),
		Option.match({
			onNone: () => ({
				// Signing out is the account menu's, never an answer to a request.
				actions: [],
				detail: {
					groups: isSavedRead(model.account)
						? Array.empty()
						: [group('Sessions', sessionEntries(model.sessions, now, model.ended))],
					notes: [...account, ...Array.fromOption(Option.map(model.sessionError, text => notice(text)))],
					person: Option.some(personRow(viewer, Option.none()))
				}
			}),
			onSome: id =>
				personDetail(
					model.people,
					id,
					{account: isSavedRead(model.account) ? Array.empty() : account, signOut: []},
					model.admission
				)
		})
	)
}

// What the access screen hands the shell's problem screen.
type AccessProblemOptions = {
	retry?: Press
	signIn?: {press: Press; running: boolean}
	signOutProblem?: string
	text: string
}

// What the screen for someone not in yet says and offers, the same on both hosts: sign in, wait for an admin, or read why they were refused.
export function accessProblem(screen: AccessScreen) {
	const texts = Array.map(screen.entries, entry => entry.text)
	const stopped = screen.state === 'refused'
	const unwaiting = stopped
		? pipe(texts, Array.get(0), Option.getOrElse(Function.constant('Access denied')))
		: 'Sign in with GitHub'
	return {
		text: screen.state === 'waiting' ? 'Waiting for an admin' : unwaiting,
		...pipe(
			screen.entries,
			Array.findFirst(entry => entry.retry),
			Option.match({
				onNone: Function.constant({}),
				onSome: target => ({retry: (el, event) => screen.reload(el, event, target)})
			})
		),
		...(screen.state === 'sign-in' && {signIn: {press: screen.signIn, running: screen.startingSignIn}}),
		...pipe(
			screen.error,
			Option.orElse(() => Array.get(texts, stopped ? 1 : 0)),
			Option.match({onNone: Function.constant({}), onSome: signOutProblem => ({signOutProblem})})
		)
	} satisfies AccessProblemOptions
}

// What choosing a row of the list does to the route: a person (for an admin) or a session opens beside it, anything else is Back and leaves none open.
export function pickStep(model: Model, id: string) {
	const route = model.route
	if (!isHome(route)) return Option.none()
	return Option.match(paneFromId(id), {
		onNone: () =>
			Option.some(Command.asNoop(Router.patchSearch(AuthRoute, route, {person: undefined, session: undefined}))),
		onSome: pane =>
			Pane.match(pane, {
				Person: found =>
					Option.map(adminOf(model.account), () =>
						Command.asNoop(
							Router.patchSearch(
								AuthRoute,
								route,
								{person: Option.some(found.id), session: undefined},
								{history: 'push'}
							)
						)
					),
				Session: found =>
					Option.map(memberOf(model.account), () =>
						Command.asNoop(
							Router.patchSearch(
								AuthRoute,
								route,
								{person: undefined, session: Option.some(found.id)},
								{history: 'push'}
							)
						)
					)
			})
	})
}

// The session that ends leaves nothing for its page to show.
export function closeSession(route: AuthRoute, id: string) {
	if (!isHome(route) || !Option.contains(route.search.session, id)) return []
	return [Command.asNoop(Router.patchSearch(AuthRoute, route, {session: undefined}))]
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
