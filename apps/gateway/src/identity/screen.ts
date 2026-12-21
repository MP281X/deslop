import {Number, Option, Schema, Stream, Struct, pipe, Array, Function} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Router, Subscription, UiSchema} from 'effect/ui'

import type {MessageOptions} from '@deslop/components/components'
import {NOT_FOUND} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import type {SessionId} from '@deslop/runtime/shared/auth'
import {AuthError, UserId} from '@deslop/runtime/shared/auth'
import type {AskedAct} from '@deslop/runtime/shared/identity'
import {SignedAccount} from '@deslop/runtime/shared/identity'

import type {GatewayScreen, ShellScreen} from '#app'
import {
	Admit,
	GatewayReadFailure,
	GatewayReads,
	GatewayRoute,
	GatewaySection,
	Remove,
	ReturnTo,
	isHome,
	navigation,
	readValue
} from '#reads'

import {WAITING_TITLE} from './shared.ts'

import {keysFields, keysMessages} from '#ai-proxy/screen.ts'
import {Fold, HOME, foldId, foldOfRoute, toggleRoute} from '#home/screen.ts'
import {Asking, fits, isPending, peopleFields, peopleMessages, questionOf, shownAnswers} from '#people/screen.ts'
import type {Answer, PeopleRead} from '#people/screen.ts'
import {sessionsFields, sessionsMessages} from '#sessions/screen.ts'
import type {SessionsRead} from '#sessions/screen.ts'
import {OnlineDevice} from '#tailnet/contract.ts'
import {usageFields, usageMessages} from '#usage/screen.ts'

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Option(SignedAccount)})

// How many answers, key saves and session ends have finished, and how the last one ended: the iPhone plays one haptic for each.
export class Writes extends Schema.Class<Writes, {readonly brand: unique symbol}>('gateway/Writes')({
	count: Schema.Finite,
	feedback: Schema.Literals(['error', 'success'])
}) {
	static next(writes: Writes, feedback: Writes['feedback']) {
		return Writes.make({count: Number.increment(writes.count), feedback})
	}
}

export type DevicesRead = typeof DevicesRead.Type
export const DevicesRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(OnlineDevice)})

// The signed-in account and Gateway’s sign-in, with the messages that fill them.
const identityFields = {
	account: AccountRead,
	breakdownVisible: Schema.Boolean,
	devices: DevicesRead,
	signInError: Schema.OptionFromOptional(Schema.String),
	writes: Writes
}
const identityMessages = {
	Account: {result: AccountRead},
	BreakdownVisibility: {visible: Schema.Boolean},
	Devices: {result: DevicesRead, viewer: UserId},
	DismissFailure: {},
	SignIn: {},
	SignInFailed: {error: AuthError}
}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- effect/ui's evolve rebuilds the model as a plain record.
export const Model = Schema.Struct({
	...identityFields,
	...keysFields,
	...peopleFields,
	...sessionsFields,
	...usageFields,
	route: GatewayRoute
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...identityMessages,
	...keysMessages,
	...peopleMessages,
	...sessionsMessages,
	...usageMessages,
	Back: {},
	// A page chosen from the web's sidebar or the iPhone's section menu.
	Pick: {section: GatewaySection},
	Route: {route: GatewayRoute},
	// The bar's query, edited.
	Search: {query: Schema.String},
	// A row opened in place, or shut again by a second press.
	Toggle: {fold: Fold}
})

// The screens that show the authenticated workspace.
export type DirectoryScreen = Extract<GatewayScreen, {kind: 'directory'}>
export type ListedScreen = DirectoryScreen | Extract<GatewayScreen, {kind: 'sessions'}>
export type AccessScreen = Extract<GatewayScreen, {kind: 'access'}>

export function signed(result: AccountRead) {
	return Option.flatten(readValue(result))
}

// Once someone is in, the app that sent them to sign in gets them back.
export function returnAfter(route: GatewayRoute, result: AccountRead) {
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
					Array.some(
						rows,
						person => person.id === found.id && fits(person, found.act, shownAnswers(model.answered, model.admission))
					)
				)
		)
	})
}

// The removal an admin confirms, while no other write is on its way and the act still fits the person.
export function confirmable(model: Model, asked: {readonly act: AskedAct; readonly id: UserId}) {
	return Option.all({
		admin: answeringAdmin(model),
		target: Option.liftPredicate(
			Asking.make(asked),
			target =>
				!isPending(model.admission) &&
				Option.isSome(questionOf(model.people, Option.some(target), shownAnswers(model.answered, model.admission)))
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

export function accessState(account: AccountRead, viewer: Option.Option<SignedAccount>) {
	if (Option.exists(viewer, found => found.role === 'Waiting')) return 'waiting'
	// Gateway can show pending approvals before the requester is admitted.
	if (AsyncResult.isFailure(account) && isDeniedCause(account.cause)) return 'sign-in'
	if (Option.exists(readValue(account), Option.isNone)) return 'sign-in'
	return 'refused'
}

export function withSignOut(screen: ShellScreen) {
	if (screen.kind === 'not-found') return screen

	if (screen.kind === 'access') {
		const notices = pipe(
			screen.accountSignOut.problem,
			Option.orElse(() => Option.map(screen.problem, Struct.get('text'))),
			Option.map(text => ({text})),
			Option.toArray
		)
		return {
			...screen,
			canSignOut: screen.accountSignOut.canEndRefusedSession || Option.exists(screen.signedIn, Struct.get('signOut')),
			entries: [...notices, ...screen.entries]
		}
	}
	return screen
}

type AccessProblemOptions = MessageOptions & {
	signIn?: {app: string; press: Press; running: boolean}
	signOutProblem?: string
}

function accessMessage(screen: AccessScreen, texts: readonly string[]) {
	if (screen.state === 'waiting') return {kind: 'waiting', title: WAITING_TITLE} satisfies MessageOptions
	if (screen.state === 'refused') {
		return {
			cause: pipe(texts, Array.get(0), Option.getOrElse(Function.constant('This account does not have access.'))),
			kind: 'refused',
			title: 'Account unavailable'
		} satisfies MessageOptions
	}
	return {kind: 'sign-in', title: 'Sign in to Gateway'} satisfies MessageOptions
}

export function accessProblem(screen: AccessScreen) {
	const texts = Array.map(screen.entries, Struct.get('text'))
	const stopped = screen.state === 'refused'
	return {
		...accessMessage(screen, texts),
		...(screen.state === 'sign-in' && {signIn: {app: 'Gateway', press: screen.signIn, running: screen.startingSignIn}}),
		...pipe(
			screen.error,
			Option.orElse(() => Array.get(texts, stopped ? 1 : 0)),
			Option.match({onNone: Function.constant({}), onSome: signOutProblem => ({signOutProblem})})
		)
	} satisfies AccessProblemOptions
}

// The home with one page open and no row open; only an admin opens People. The spend's span stays as chosen.
export function pickStep(model: Model, section: GatewaySection) {
	const route = model.route
	if (!isHome(route)) return Option.none()
	return Option.map(section === 'people' ? adminOf(model.account) : memberOf(model.account), () =>
		navigation.issue(
			'select',
			route,
			GatewayRoute.Home({
				search: {
					...route.search,
					person: Option.none<UserId>(),
					provider: Option.none(),
					section: Option.liftPredicate(section, found => found !== HOME),
					session: Option.none<SessionId>()
				}
			})
		)
	)
}

// Shut a person or session open in place once the live reads no longer list it, as a second press does.
export function leaveGone(
	route: GatewayRoute,
	reads: {readonly people?: PeopleRead; readonly sessions?: SessionsRead},
	options: {readonly admin: boolean}
) {
	if (!isHome(route)) return []
	return pipe(
		foldOfRoute(route),
		Option.filter(fold =>
			Fold.match(fold, {
				Key: Function.constFalse,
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
		),
		Option.match({
			onNone: () => [],
			onSome: fold => [Command.asNoop(Router.Replace.make({route: toggleRoute(route, fold, options)}))]
		})
	)
}

// What failed on an item, shown as a notice/alert.
export function failureOf(model: Model) {
	return pipe(
		model.endFailed,
		Option.map(failure => ({
			cause: failure.error,
			id: foldId(Fold.cases.Session.make({id: failure.id})),
			text: failure.error,
			title: 'Session update'
		})),
		Option.orElse(() =>
			Option.flatMap(model.admission, found =>
				Option.map(found.error, text => ({
					cause: text,
					id: foldId(Fold.cases.Person.make({id: found.id})),
					text,
					title: 'Access update'
				}))
			)
		)
	)
}

// Once sign-out settles, a sealed host cannot read its own account to show the sign-in screen.
export const sealedSignOut = Subscription.make(
	'sealed-sign-out',
	Stream.unwrap(
		GatewayReads.useSync(reads =>
			observe(reads.signedOut, Function.identity).pipe(
				Stream.filter(Function.identity),
				Stream.map(() => Message.Account({result: AsyncResult.success(Option.none())}))
			)
		)
	)
)

// What an address with nothing behind it says, on the web and the iPhone.
export const MISSING_PAGE = {cause: 'Nothing is at this link.', title: NOT_FOUND} as const
