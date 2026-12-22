import {Number, Option, Schema, Stream, Struct, pipe, Array, Function} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Subscription, UiSchema} from 'effect/ui'

import type {MessageOptions} from '@deslop/components/components'
import {NOT_FOUND} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError, UserId} from '@deslop/runtime/shared/auth'
import {ListedPerson, SignedAccount} from '@deslop/runtime/shared/identity'

import type {GatewayScreen, ShellScreen} from '#app'
import {Admit, GatewayReadFailure, GatewayReads, GatewayRoute, Remove, ReturnTo, isHome, readValue} from '#reads'

import {WAITING_TITLE} from './shared.ts'

import {keysFields, keysMessages} from '#ai-proxy/screen.ts'
import {
	AdmissionTarget,
	fits,
	isDrawnFor,
	isPending,
	peopleFields,
	peopleMessages,
	shownAnswers
} from '#people/screen.ts'
import type {Answer} from '#people/screen.ts'
import {revokeFields, revokeMessages} from '#revokes/screen.ts'
import {sessionsFields, sessionsMessages} from '#sessions/screen.ts'
import {OnlineDevice} from '#tailnet/contract.ts'
import {usageFields, usageMessages} from '#usage/screen.ts'

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Option(SignedAccount)})

// How many answers, key saves and revokes have finished, and how the last one ended: the iPhone plays one haptic for each.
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

	devices: DevicesRead,
	signInError: Schema.OptionFromOptional(Schema.String),
	writes: Writes
}
const identityMessages = {
	Account: {result: AccountRead},

	Devices: {result: DevicesRead, viewer: UserId},
	// How many failed revokes its alert told of; none when it was a failed answer.
	DismissFailure: {refused: Schema.Int},
	SignIn: {},
	SignInFailed: {error: AuthError}
}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- effect/ui's evolve rebuilds the model as a plain record.
export const Model = Schema.Struct({
	...identityFields,
	...keysFields,
	...peopleFields,
	...revokeFields,
	...sessionsFields,
	...usageFields,
	route: GatewayRoute
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...identityMessages,
	...keysMessages,
	...peopleMessages,
	...revokeMessages,
	...sessionsMessages,
	...usageMessages,
	Back: {},
	// The bar's query, edited.
	Highlight: {model: Schema.String},
	// A person an admin opens, or everyone.
	OpenRequest: {id: UserId, requestedAt: ListedPerson.fields.requestedAt},
	Pick: {person: Schema.OptionFromOptional(UserId)},
	Route: {route: GatewayRoute}
})

// The screens that show the authenticated workspace.
export type DirectoryScreen = Extract<GatewayScreen, {kind: 'directory'}>
export type ListedScreen = DirectoryScreen | Extract<GatewayScreen, {kind: 'own'}>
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

// The act a choice gives an admin, on the request or membership it was drawn for, while no other write is on its way and the act still fits the person.
export function answerOf(model: Model, answer: Answer) {
	return Option.all({
		admin: answeringAdmin(model),
		target: pipe(
			readValue(model.people),
			Option.filter(() => !isPending(model.admission)),
			Option.flatMap(
				Array.findFirst(
					person =>
						person.id === answer.id &&
						fits(person, answer.act, shownAnswers(model.answered, model.admission)) &&
						isDrawnFor(person, answer)
				)
			),
			Option.map(() => AdmissionTarget.make(answer))
		)
	})
}

// The write an act sends: approving or denying answers a request, removing takes a member out.
export function actOn(viewer: UserId, answer: AdmissionTarget) {
	const settle = {
		onFailure: (error: {readonly message: string}) =>
			Message.Admission({error: Option.some(error.message), id: answer.id, viewer}),
		onSuccess: () => Message.Admission({error: Option.none(), id: answer.id, viewer})
	}
	if (answer.act === 'remove') return pipe(Remove.make({id: answer.id, since: answer.at}), Command.match(settle))
	return pipe(
		Admit.make({allow: answer.act === 'approve', id: answer.id, requestedAt: answer.at}),
		Command.match(settle)
	)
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
	// Signing out waits for a revoke or its Undo still on its way, so none is cut off unanswered.
	return {
		...screen,
		accountSignOut: {...screen.accountSignOut, pending: screen.revoking || screen.accountSignOut.pending}
	}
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

// The writes that failed and are not dismissed yet, in one alert; `count` tells one with more in it apart.
export function failureOf(model: Model) {
	if (!Array.isReadonlyArrayNonEmpty(model.refused)) {
		return Option.flatMap(model.admission, found =>
			Option.map(found.error, text => ({count: 0, text, title: 'Access update'}))
		)
	}
	if (model.refused.length === 1) return Option.some({...Array.headNonEmpty(model.refused), count: 1})
	return Option.some({
		count: model.refused.length,
		text: pipe(
			model.refused,
			Array.map(found => `${found.title}. ${found.text}`),
			Array.join('\n')
		),
		title: 'Some changes failed'
	})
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
