import {Array, Boolean, Function, Option, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {goBack, listBehind, observeRead, openItem, selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	AuthReads,
	AuthRoute,
	EndSession,
	StartSignIn,
	homeStep,
	navigation,
	isBoard,
	isDetail,
	isHome,
	rangeOf,
	readValue,
	selectedOf
} from './reads.ts'

import {homeOf} from '#home/screen.ts'
import {
	Message,
	accessState,
	admit,
	returnAfter,
	sameSessionOwner,
	selectedDetail,
	showSignOut,
	signed,
	Model,
	type withSignOut
} from '#identity/screen.ts'
import {admissionOf, denialOf, filterAction, peopleGroups, personHidden, problem} from '#people/screen.ts'
import {endingOf} from '#sessions/screen.ts'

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
		requests: AsyncResult.initial(),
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
		// A session row's menu and swipe name the session to end.
		const chooseSession = p.part(
			chooseToolbar<Message>(chosen => Message.AskEndSession({id: String.slice(chosen.id, 'end:'.length)}))
		)
		const ending = endingOf(model.ending, model.sessions, now)
		const deny = {
			cancel: p.part((el, event: string) => el.on(event, Message.CancelDeny())),
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmDeny())),
			prompt: denialOf(model.people, model.denying)
		}
		// Auth draws its own refusals and its own missing page, so the shell has none to put in their place.
		const answered = {
			chooseSession,
			endSession: p.part((el, event: string, id: string) => el.on(event, Message.EndSession({id}))),
			endingAsk: p.part((el, event: string, id: string) => el.on(event, Message.AskEndSession({id}))),
			endingCancel: p.part((el, event: string) => el.on(event, Message.CancelEndSession())),
			reads: [],
			routeMissing: false,
			stale: Array.some(
				[model.account, model.people, model.sessions],
				(read: AsyncResult.AsyncResult<unknown, unknown>) =>
					AsyncResult.isFailure(read) && Option.isSome(AsyncResult.value(read))
			)
		} as const
		if (!isHome(model.route)) return {...answered, back: open.back, kind: 'not-found'} as const
		if (AsyncResult.isInitial(model.account)) {
			return {
				...answered,
				accountNotes: [],
				chooseRow,
				deny: undefined,
				detail: undefined,
				detailToolbar: [],
				ending: undefined,
				groups: [],
				home: homeOf(model, now, viewer),
				id: undefined,
				kind: 'directory',
				loading: true,
				selection: open,
				toolbar: {actions: [], choose},
				waitingOnly: false
			} as const
		}
		if (viewer === undefined || viewer.role === 'Waiting') {
			const state = accessState(model.account, viewer)
			return {
				...answered,
				entries: Boolean.match(state === 'sign-in', {
					onFalse: () => problem(model.account, 'account'),
					onTrue: () => []
				}),
				error: model.signInError ?? model.route.search.error,
				kind: 'access',
				signIn: p.part((el, event: string) => el.on(event, Message.SignIn())),
				startingSignIn: p.isRunning(StartSignIn),
				state,
				toolbar: {actions: showSignOut(viewer), choose}
			} as const
		}
		const account = problem(model.account, 'account')
		const selectedPerson = selectedDetail(model, viewer, selected, account, now)
		if (viewer.role !== 'Admin') {
			return {
				...answered,
				detail: selectedPerson.detail,
				ending,
				home: homeOf(model, now, viewer),
				kind: 'sessions',
				selection: {...open, id: undefined},
				toolbar: {actions: showSignOut(viewer), choose}
			} as const
		}
		const peopleNotes = Boolean.match(selected !== undefined && selected !== viewer.id, {
			onFalse: () => problem(model.people, 'people'),
			onTrue: () => []
		})
		const hidden = personHidden(model.people, model.waitingOnly, selected ?? viewer.id)
		return {
			...answered,
			accountNotes: Boolean.match(isSavedRead(model.account), {
				onFalse: () => problem(model.account, 'account'),
				onTrue: Array.empty
			}),
			chooseRow,
			deny,
			detail: Boolean.match(hidden, {onFalse: () => selectedPerson.detail, onTrue: Function.constUndefined}),
			detailToolbar: selectedPerson.actions,
			ending,
			groups: Boolean.match(AsyncResult.isInitial(model.people), {
				onFalse: () => peopleGroups(model.people, model.waitingOnly, viewer, now, peopleNotes, model.admission),
				onTrue: () => []
			}),
			home: homeOf(model, now, viewer),
			id: viewer.id,
			kind: 'directory',
			loading: AsyncResult.isInitial(model.people),
			selection: {...open, id: Boolean.match(hidden, {onFalse: () => open.id, onTrue: Function.constUndefined})},
			toolbar: {actions: [filterAction(model.waitingOnly), ...showSignOut(viewer)], choose},
			waitingOnly: model.waitingOnly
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
					observeRead(
						AuthReads.useSync(reads => reads.account),
						result => Message.Account({result: AsyncResult.map(result, Option.some)})
					)
				),
			home &&
				Subscription.make(
					'sealed-sign-out',
					Stream.unwrap(
						AuthReads.useSync(reads =>
							pipe(
								observe(reads.signedOut, Function.identity),
								Stream.filter(Function.identity),
								Stream.map(() => Message.Account({result: AsyncResult.success(Option.none())}))
							)
						)
					)
				),
			home &&
				viewer?.role === 'Admin' &&
				Subscription.make('people', viewer.id, id =>
					observeRead(
						AuthReads.useSync(reads => reads.people(id)),
						result => Message.People({result, viewer: id})
					)
				),
			isBoard($.model.route) &&
				viewer !== undefined &&
				viewer.role !== 'Waiting' &&
				!isSavedRead($.model.account) &&
				Subscription.make('requests', [viewer.id, rangeOf($.model.route)] as const, deps =>
					observeRead(
						AuthReads.useSync(reads => reads.requests(deps[1])),
						result => Message.Requests({range: deps[1], result, viewer: deps[0]})
					)
				),
			home &&
				viewer !== undefined &&
				viewer.role !== 'Waiting' &&
				!isSavedRead($.model.account) &&
				Subscription.make('sessions', viewer.id, id =>
					observeRead(
						AuthReads.useSync(reads => reads.sessions(id)),
						result => Message.Sessions({result, viewer: id})
					)
				)
		]
	},
	update: {
		Account: ($, message) => {
			const previous = signed($.model.account)
			const next = signed(message.result)
			const returning = returnAfter($.model.route, message.result)
			if (previous?.id === next?.id && previous?.role === next?.role) {
				return $.evolve({account: message.result}).run(...returning)
			}
			return $.evolve({
				account: message.result,
				admission: undefined,
				denying: undefined,
				ended: undefined,
				ending: undefined,
				people: AsyncResult.initial(),
				requests: AsyncResult.initial(),
				sessionError: undefined,
				sessions: Boolean.match(sameSessionOwner(previous, next), {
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
		AskEndSession: ($, message) => $.evolve({ending: {id: message.id}}),
		Back: $ => $.run(goBack($.model, AuthRoute.Home({search: {}}), {pane: 'list', person: undefined})),
		CancelDeny: $ => $.evolve({denying: undefined}),
		CancelEndSession: $ => $.evolve({ending: undefined}),
		Choose: ($, message) => {
			const viewer = signed($.model.account)
			const home = homeStep($.model.route, message.id)
			if (home !== undefined && viewer !== undefined && viewer.role !== 'Waiting') return $.run(home)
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
		EndSession: ($, message) => {
			const viewer = signed($.model.account)
			if (
				viewer === undefined ||
				!Option.exists(readValue($.model.sessions), rows => Array.some(rows, row => row.id === message.id))
			) {
				return $.model
			}
			return $.evolve({ended: message.id, ending: undefined, sessionError: undefined}).run(
				Command.match(EndSession.make({id: message.id}), {
					onFailure: () => Message.SessionEnded({failed: true, viewer: viewer.id}),
					onSuccess: () => Message.SessionEnded({failed: false, viewer: viewer.id})
				})
			)
		},
		People: ($, message) => {
			const account = signed($.model.account)
			if (account?.id !== message.viewer || account.role !== 'Admin') return $.model
			if (denialOf(message.result, $.model.denying) === undefined) {
				return $.evolve({denying: undefined, people: message.result})
			}
			return $.evolve({people: message.result})
		},
		Requests: ($, message) => {
			const account = signed($.model.account)
			if (account?.id !== message.viewer || account.role === 'Waiting' || message.range !== rangeOf($.model.route)) {
				return $.model
			}
			return $.evolve({requests: message.result})
		},
		Route: ($, message) => {
			const next = $.evolve({
				requests: Boolean.match(rangeOf(message.route) === rangeOf($.model.route), {
					onFalse: () => AsyncResult.initial(),
					onTrue: () => $.model.requests
				}),
				route: message.route
			})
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
		SessionEnded: ($, message) => {
			if (!message.failed || signed($.model.account)?.id !== message.viewer) return $.model
			return $.evolve({ended: undefined, sessionError: 'Couldn’t end session'})
		},
		Sessions: ($, message) => {
			const account = signed($.model.account)
			if (account?.id !== message.viewer || account.role === 'Waiting') return $.model
			// The session whose end is under way stays on its row until a read no longer lists it.
			const listed = Option.exists(readValue(message.result), rows => Array.some(rows, row => row.id === $.model.ended))
			return $.evolve({
				ended: Boolean.match(listed, {onFalse: Function.constUndefined, onTrue: () => $.model.ended}),
				sessions: message.result
			})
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

export type ShellScreen = AppScreen<Component.Headless.Parts<typeof Screen>>
export type AuthScreen = ReturnType<typeof withSignOut>

export const App = shellApp({
	every: '1 minute',
	missing: 'Page not found',
	name: 'Auth',
	props: Schema.Struct({route: AuthRoute}),
	screen: Screen,
	workspace: navigation.layer
})
