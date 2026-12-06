import {Option, Schema, pipe, Array, Boolean, Function} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {Absent, Press, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import type {UserId} from '@deslop/runtime/shared/auth'
import {AuthError} from '@deslop/runtime/shared/auth'

import type {AuthScreen, ShellScreen} from '#app'
import {Admit, AuthReadFailure, AuthRoute, ReturnTo, isHome, readValue} from '#reads'

import {SignedAccount} from '#identity/contract.ts'
import {admissionError, group, notice, peopleFields, peopleMessages, personDetail, personRow} from '#people/screen.ts'
import type {Notice, RetryTarget} from '#people/screen.ts'
import {sessionEntries, sessionsFields, sessionsMessages} from '#sessions/screen.ts'

const SIGN_OUT_ACTION = {
	id: 'sign-out',
	label: 'Sign out',
	symbol: 'rectangle.portrait.and.arrow.right'
} satisfies ToolbarAction

const AccountRead = AsyncResult.Schema({error: AuthReadFailure, success: Schema.Option(SignedAccount)})
export type AccountRead = typeof AccountRead.Type

// The signed-in account and Auth’s own sign-in, with the messages that fill them.
const identityFields = {account: AccountRead, signInError: Schema.optional(Schema.String)}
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
	Route: {route: AuthRoute}
})

// The screens that list people, or one person's browser sessions to end.
export type DirectoryScreen = Extract<AuthScreen, {kind: 'directory'}>
export type ListedScreen = DirectoryScreen | Extract<AuthScreen, {kind: 'sessions'}>
export type AccessScreen = Extract<AuthScreen, {kind: 'access'}>

export function signed(result: AccountRead) {
	return pipe(readValue(result), Option.flatten, Option.getOrUndefined)
}

// Once someone is in, the app that sent them to sign in gets them back.
export function returnAfter(route: AuthRoute, result: AccountRead) {
	const next = signed(result)
	if (
		isSavedRead(result) ||
		!isHome(route) ||
		route.search.next === undefined ||
		next === undefined ||
		next.role === 'Waiting'
	) {
		return []
	}
	return [Command.asNoop(ReturnTo.make({next: route.search.next}))]
}

// A person who is still themselves, and in, keeps what was read for their sessions.
export function sameSessionOwner(previous?: SignedAccount, next?: SignedAccount) {
	return (
		previous !== undefined &&
		next !== undefined &&
		previous.id === next.id &&
		previous.role !== 'Waiting' &&
		next.role !== 'Waiting'
	)
}

export function admit(viewer: UserId, answer: {allow: boolean; id: UserId}) {
	return pipe(
		Admit.make(answer),
		Command.match({
			onFailure: error => Message.Admission({error: admissionError(error), id: answer.id, viewer}),
			onSuccess: () => Message.Admission({id: answer.id, viewer})
		})
	)
}

export function showSignOut(viewer?: SignedAccount) {
	if (viewer?.signOut !== true) return []
	return [SIGN_OUT_ACTION]
}

export function accessState(account: AccountRead, viewer?: SignedAccount) {
	if (viewer?.role === 'Waiting') return 'waiting'
	// Auth shows its own sign-in for a refused account, rather than a shell gate.
	if (AsyncResult.isFailure(account) && isDeniedCause(account.cause)) return 'sign-in'
	if (Option.exists(readValue(account), Option.isNone)) return 'sign-in'
	return 'refused'
}

export function withSignOut(screen: ShellScreen, retryUnconfirmedSignOut: boolean) {
	if (screen.kind === 'not-found') return screen
	const signOut = screen.accountSignOut
	const baseToolbar = screen.toolbar
	function actions(items: readonly ToolbarAction[]) {
		return Array.map(items, item => {
			if (item.id === 'sign-out') return {...item, disabled: signOut.pending}
			return item
		})
	}
	const runs = {
		choose: (el, event, identify) =>
			signOut.press(
				baseToolbar.choose(el, event, payload => {
					const id = identify(payload)
					if (id === 'sign-out') return undefined
					return id
				}),
				event,
				payload => identify(payload) === 'sign-out'
			),
		reload: (el, event, target) => {
			if (target === 'sign-out') return signOut.press(el, event)
			return screen.retry(el, event)
		}
	} satisfies {choose: ToolbarOptions['choose']; reload: View.Part<string, [event: string, target: RetryTarget]>}
	const toolbar = {actions: actions(baseToolbar.actions), choose: runs.choose}
	const notices = Option.toArray(
		// Auth draws its own access screen. With no other shell reads or missing route, a shell gate is a sign-out notice.
		Option.map(Option.fromUndefinedOr(signOut.problem ?? screen.problem?.text), text =>
			notice(
				text,
				Boolean.match(retryUnconfirmedSignOut, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant('sign-out')
				})
			)
		)
	)
	if (screen.kind === 'access') {
		const accessToolbar = Boolean.match(signOut.canEndRefusedSession && Array.isReadonlyArrayEmpty(toolbar.actions), {
			onFalse: () => toolbar,
			onTrue: () => ({actions: actions([SIGN_OUT_ACTION]), choose: runs.choose})
		})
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
		detail: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.detail), detail => ({...detail, notes: [...notices, ...detail.notes]}))
		),
		detailToolbar: actions(screen.detailToolbar),
		reload: runs.reload,
		toolbar
	}
}

export function selectedDetail(
	model: Model,
	viewer: SignedAccount,
	selected: UserId | Absent,
	account: readonly Notice[],
	now: DateTime.Utc
) {
	return pipe(
		Option.fromUndefinedOr(selected),
		Option.filter(id => id !== viewer.id && viewer.role === 'Admin'),
		Option.match({
			onNone: () => ({
				// Signing out is the account menu's, never an answer to a request.
				actions: [],
				detail: {
					groups: Boolean.match(isSavedRead(model.account), {
						onFalse: () => [group('Sessions', sessionEntries(model.sessions, now, model.ended))],
						onTrue: Array.empty
					}),
					notes: [
						...account,
						...Array.fromOption(
							Option.map(Option.fromUndefinedOr(model.sessionError), text => ({kind: 'notice' as const, text}))
						)
					],
					person: personRow(viewer)
				}
			}),
			onSome: id =>
				personDetail(
					model.people,
					id,
					{
						account: Boolean.match(isSavedRead(model.account), {onFalse: () => account, onTrue: Array.empty}),
						signOut: []
					},
					model.admission
				)
		})
	)
}

// What the screen for someone not in yet says and offers, the same on both hosts: sign in, wait for an admin, or read why they were refused.
export function accessProblem(screen: AccessScreen) {
	const [first, second] = screen.entries
	const stopped = screen.state === 'refused'
	return {
		text: Boolean.match(screen.state === 'waiting', {
			onFalse: () =>
				Boolean.match(stopped, {
					onFalse: Function.constant('Sign in with GitHub'),
					onTrue: () => first?.text ?? 'Access denied'
				}),
			onTrue: Function.constant('Waiting for an admin')
		}),
		...pipe(
			screen.entries,
			Array.findFirst(entry => entry.retry !== undefined),
			Option.match({
				onNone: Function.constant({}),
				onSome: entry => ({retry: (el, event) => screen.reload(el, event, entry.retry ?? 'account')})
			})
		),
		...(screen.state === 'sign-in' && {signIn: {press: screen.signIn, running: screen.startingSignIn}}),
		...Option.match(
			Option.fromUndefinedOr(
				screen.error ?? Boolean.match(stopped, {onFalse: () => first?.text, onTrue: () => second?.text})
			),
			{onNone: Function.constant({}), onSome: signOutProblem => ({signOutProblem})}
		)
	} satisfies {retry?: Press; signIn?: {press: Press; running: boolean}; signOutProblem?: string; text: string}
}
