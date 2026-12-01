import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import type {DateTime} from 'effect'
import {Array, Boolean, Function, Option, Predicate, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {needsSignInCause, blockingFailure} from '@deslop/runtime/client/live-stream'
import {goBack, listBehind, openItem, selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {UserId} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Admit,
	AuthRoute,
	Reader,
	Refresh,
	ReturnTo,
	StartSignIn,
	isDetail,
	isHome,
	readAuth,
	readOwnAccount,
	readValue,
	selectedOf
} from './reads.ts'

import type {SignedAccount} from '#identity/contract.ts'
import {identityFields, identityMessages, accessState, showSignOut, signOutAction, signed} from '#identity/screen.ts'
import {
	admissionOf,
	denialOf,
	filterAction,
	group,
	notice,
	peopleFields,
	peopleGroups,
	peopleMessages,
	personDetail,
	personRow,
	problem
} from '#people/screen.ts'
import type {RetryTarget} from '#people/screen.ts'
import {sessionEntries, sessionsFields, sessionsMessages} from '#sessions/screen.ts'

// The screen's model and messages: each feature's part, and the route's. The shell owns the clock.
type Model = typeof Model.Type
const Model = Schema.Struct({
	...identityFields,
	...peopleFields,
	...sessionsFields,
	hasListBehind: Schema.Boolean,
	route: AuthRoute
})

type Message = typeof Message.Type
const Message = UiSchema.TaggedEnum({
	...identityMessages,
	...peopleMessages,
	...sessionsMessages,
	Back: {},
	Retry: {reader: Reader},
	Route: {route: AuthRoute}
})

function recoverRead(result: AsyncResult.AsyncResult<unknown, unknown>) {
	if (Option.exists(blockingFailure(result), needsSignInCause)) {
		return [Command.asNoop(Refresh.make({reader: 'account'}))]
	}
	return []
}

// An account that signed in with somewhere to go goes there.
function returnAfter(route: AuthRoute, account?: SignedAccount) {
	if (!isHome(route) || route.search.next === undefined || account === undefined || account.role === 'Waiting') {
		return []
	}
	return [Command.asNoop(ReturnTo.make({next: route.search.next}))]
}

function admissionError(failure: unknown) {
	if (Predicate.hasProperty(failure, 'message') && String.isString(failure.message)) return failure.message
	return 'Couldn’t answer the access request'
}

function admit(viewer: UserId, answer: {allow: boolean; id: UserId}) {
	return pipe(
		Admit.make(answer),
		Command.match({
			onFailure: error => Message.Admission({error: admissionError(error), id: answer.id, viewer}),
			onSuccess: () => Message.Admission({id: answer.id, viewer})
		})
	)
}

function detailOf(model: Model, viewer: SignedAccount, now: DateTime.Utc, id?: UserId) {
	const account = problem(model.account, 'account')
	if (id === undefined || id === viewer.id || viewer.role !== 'Admin') {
		return {
			actions: showSignOut(viewer),
			detail: {
				groups: [group('Sessions', sessionEntries(model.sessions, now))],
				notes: account,
				person: personRow(viewer)
			}
		}
	}
	return personDetail(model.people, id, {account, signOut: []}, model.admission)
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'AuthScreen',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: AuthRoute}),
	restore: false
}).make({
	init: $ => ({
		account: AsyncResult.initial(),
		hasListBehind: false,
		people: AsyncResult.initial(),
		route: $.props.route,
		sessions: AsyncResult.initial(),
		waitingOnly: false
	}),
	parts: (p, model) => {
		const now = p.props.now
		const viewer = signed(model.account)
		const selected = selectedOf(model.route)
		const open = selection(p, {
			back: Message.Back(),
			id: selected ?? viewer?.id ?? 'account-loading',
			open: isDetail(model.route),
			select: id => Message.Select({id: UserId.make(id)})
		})
		const choose = p.part(chooseToolbar<Message>(choice => Message.Choose({id: choice.id, source: 'detail'})))
		const chooseRow = p.part(chooseToolbar<Message>(chosen => Message.Choose({id: chosen.id, source: 'row'})))
		const deny = {
			cancel: p.part((el, event: string) => el.on(event, Message.CancelDeny())),
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmDeny())),
			prompt: denialOf(model.people, model.denying)
		}
		const reload = p.part((el, event: string, target: RetryTarget) => {
			if (target === 'sign-out') return el
			return el.on(event, Message.Retry({reader: target}))
		})
		// Auth draws its own refusals and its own missing page, so the shell has none to put in their place.
		const answered = {reads: [], routeMissing: false} as const
		if (!isHome(model.route)) return {...answered, back: open.back, kind: 'not-found'} as const
		if (AsyncResult.isInitial(model.account)) {
			return {
				...answered,
				accountNotes: [],
				chooseRow,
				deny: undefined,
				detail: undefined,
				detailToolbar: [],
				groups: [],
				id: undefined,
				kind: 'directory',
				loading: true,
				reload,
				selection: open,
				toolbar: {actions: [], choose}
			} as const
		}
		if (viewer === undefined || viewer.role === 'Waiting') {
			return {
				...answered,
				entries: problem(model.account, 'account'),
				error: model.signInError ?? model.route.search.error,
				kind: 'access',
				reload,
				signIn: p.part((el, event: string) => el.on(event, Message.SignIn())),
				startingSignIn: p.isRunning(StartSignIn),
				state: accessState(model.account, viewer),
				toolbar: {actions: showSignOut(viewer), choose}
			} as const
		}
		const selectedPerson = detailOf(model, viewer, now, selected)
		if (viewer.role !== 'Admin') {
			return {
				...answered,
				detail: selectedPerson.detail,
				kind: 'sessions',
				reload,
				selection: {...open, id: undefined},
				toolbar: {actions: selectedPerson.actions, choose}
			} as const
		}
		return {
			...answered,
			accountNotes: problem(model.account, 'account'),
			chooseRow,
			deny,
			detail: selectedPerson.detail,
			detailToolbar: selectedPerson.actions,
			groups: Boolean.match(AsyncResult.isInitial(model.people), {
				onFalse: () => peopleGroups(model.people, model.waitingOnly, viewer, now, model.admission),
				onTrue: () => []
			}),
			id: viewer.id,
			kind: 'directory',
			loading: AsyncResult.isInitial(model.people),
			reload,
			selection: open,
			toolbar: {actions: [filterAction(model.waitingOnly)], choose}
		} as const
	},
	subscriptions: $ => {
		const viewer = signed($.model.account)
		const home = isHome($.model.route)
		return [
			Router.subscription(AuthRoute, $.model.route, route => Message.Route({route})),
			home &&
				Subscription.make(
					'account',
					readOwnAccount(result => Message.Account({result}))
				),
			home &&
				viewer?.role === 'Admin' &&
				Subscription.make('people', viewer.id, id =>
					readAuth(
						reads => reads.peopleAtoms(id),
						result => Message.People({result, viewer: id})
					)
				),
			home &&
				viewer !== undefined &&
				viewer.role !== 'Waiting' &&
				Subscription.make('sessions', viewer.id, id =>
					readAuth(
						reads => reads.sessionAtoms(id),
						result => Message.Sessions({result, viewer: id})
					)
				)
		]
	},
	update: {
		Account: ($, message) => {
			const previous = signed($.model.account)
			const next = signed(message.result)
			const returning = returnAfter($.model.route, next)
			if (previous?.id === next?.id && previous?.role === next?.role) {
				return $.evolve({account: message.result}).run(...returning)
			}
			const sameSessionOwner =
				previous !== undefined &&
				next !== undefined &&
				previous.id === next.id &&
				previous.role !== 'Waiting' &&
				next.role !== 'Waiting'
			return $.evolve({
				account: message.result,
				admission: undefined,
				denying: undefined,
				people: AsyncResult.initial(),
				sessions: Boolean.match(sameSessionOwner, {
					onFalse: () => AsyncResult.initial(),
					onTrue: () => $.model.sessions
				}),
				signInError: undefined,
				waitingOnly: false
			}).run(...returning)
		},
		Admission: ($, message) => {
			if (signed($.model.account)?.id !== message.viewer || $.model.admission?.id !== message.id) return $.model
			if (message.error === undefined) return $.evolve({admission: undefined})
			return $.evolve({admission: {...$.model.admission, error: message.error, pending: false}})
		},
		Back: $ => $.run(goBack($.model, AuthRoute.Home({search: {}}), {pane: undefined, person: undefined})),
		CancelDeny: $ => $.evolve({denying: undefined}),
		Choose: ($, message) => {
			const viewer = signed($.model.account)
			if (viewer?.role !== 'Admin') return $.model
			if (message.id === 'all' || message.id === 'waiting') return $.evolve({waitingOnly: message.id === 'waiting'})
			const answer = Option.getOrUndefined(admissionOf(message.id))
			if (
				answer === undefined ||
				$.model.admission?.pending === true ||
				!Option.exists(readValue($.model.people), rows =>
					Array.some(rows, person => person.id === answer.id && person.role === 'Waiting')
				)
			) {
				return $.model
			}
			// Approving acts at once; denying removes the request, so the admin confirms it first.
			const target = {id: answer.id, source: message.source}
			if (!answer.allow) return $.evolve({denying: target})
			return $.evolve({admission: {...target, pending: true}}).run(admit(viewer.id, answer))
		},
		ConfirmDeny: $ => {
			const viewer = signed($.model.account)
			if (
				viewer?.role !== 'Admin' ||
				$.model.denying === undefined ||
				$.model.admission?.pending === true ||
				denialOf($.model.people, $.model.denying) === undefined
			) {
				return $.evolve({denying: undefined})
			}
			return $.evolve({admission: {...$.model.denying, pending: true}, denying: undefined}).run(
				admit(viewer.id, {allow: false, id: $.model.denying.id})
			)
		},
		People: ($, message) => {
			const account = signed($.model.account)
			if (account?.id !== message.viewer || account.role !== 'Admin') return $.model
			if (denialOf(message.result, $.model.denying) === undefined) {
				return $.evolve({denying: undefined, people: message.result}).run(...recoverRead(message.result))
			}
			return $.evolve({people: message.result}).run(...recoverRead(message.result))
		},
		Retry: ($, message) =>
			$.run(Command.asNoop(Refresh.make({reader: message.reader, viewer: signed($.model.account)?.id}))),
		Route: ($, message) => {
			const next = $.evolve({route: message.route})
			if (isDetail($.model.route) !== isDetail(message.route)) {
				return slide(next, isDetail, $.model.route, message.route)
			}
			if (selectedOf($.model.route) !== selectedOf(message.route)) return next.viewTransition(['design-layout'])
			return next
		},
		Select: ($, message) => {
			if (!isHome($.model.route) || signed($.model.account)?.role !== 'Admin') return $.model
			return $.evolve({hasListBehind: listBehind($.model, isDetail)}).run(
				openItem($.model.route, isDetail, {pane: 'detail', person: message.id})
			)
		},
		Sessions: ($, message) => {
			const account = signed($.model.account)
			if (account?.id !== message.viewer || account.role === 'Waiting') return $.model
			return $.evolve({sessions: message.result}).run(...recoverRead(message.result))
		},
		SignIn: $ => {
			if (!isHome($.model.route)) return $.model
			return $.evolve({signInError: undefined}).run(
				pipe(
					StartSignIn.make({next: $.model.route.search.next}),
					Command.match({
						onFailure: error => Message.SignInFailed({error}),
						onSuccess: Function.constant(Component.noop)
					})
				)
			)
		},
		SignInFailed: ($, message) => $.evolve({signInError: message.error.message})
	}
})

type ShellScreen = AppScreen<Component.Headless.Parts<typeof Screen>>
export type AuthScreen = ReturnType<typeof withSignOut>

const App = shellApp({
	every: '1 minute',
	missing: 'Page not found',
	name: 'Auth',
	props: Schema.Struct({route: AuthRoute}),
	screen: Screen
})

function withSignOut(screen: ShellScreen, retryUnconfirmedSignOut: boolean) {
	if (screen.kind === 'not-found') return screen
	const signOut = screen.accountSignOut
	const baseToolbar = screen.toolbar
	const baseReload = screen.reload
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
			return baseReload(el, event, target)
		}
	} satisfies {choose: ToolbarOptions['choose']; reload: typeof baseReload}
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
			onTrue: () => ({actions: actions([signOutAction]), choose: runs.choose})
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

export function AuthApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: AuthScreen) => View.Content<never, R>,
	options: {readonly retryUnconfirmedSignOut?: boolean} = {}
) {
	return App(elements, (h, screen) => view(h, withSignOut(screen, options.retryUnconfirmedSignOut === true)))
}
