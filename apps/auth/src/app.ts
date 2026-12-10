import {Array, Equal, Function, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observeRead} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {goBack, listBehind, openItem, selection, slide} from '@deslop/runtime/client/workspace'
import {UserId} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	AuthReads,
	AuthRoute,
	EndSession,
	StartSignIn,
	homeStep,
	navigation,
	isDetail,
	isHome,
	rangeOf,
	selectedOf
} from './reads.ts'

import {homeOf, paneId, paneOfRoute} from '#home/screen.ts'
import type {Pane} from '#home/screen.ts'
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
	adminOf,
	answerOf,
	closeSession,
	denialToConfirm,
	isMember,
	isViewer,
	memberOf,
	pickStep,
	sealedSignOut,
	sameAccount,
	type withSignOut
} from '#identity/screen.ts'
import {denialOf, peopleGroups, problem, type Detail} from '#people/screen.ts'
import {SessionId} from '#sessions/contract.ts'
import {endingOf, isListed} from '#sessions/screen.ts'

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'AuthScreen',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: AuthRoute}),
	restore: false
}).make({
	init: $ => ({
		account: AsyncResult.initial(),
		admission: Option.none(),
		denying: Option.none(),
		ended: Option.none(),
		ending: Option.none(),
		hasListBehind: false,
		people: AsyncResult.initial(),
		requests: AsyncResult.initial(),
		route: $.props.route,
		sessionError: Option.none(),
		sessions: AsyncResult.initial(),
		signInError: Option.none()
	}),
	parts: (p, model) => {
		const viewer = signed(model.account)
		const selected = selectedOf(model.route)
		const open = selection(p, {
			back: Message.Back(),
			id: pipe(
				selected,
				Option.orElse(() => Option.map(viewer, found => found.id)),
				Option.orElse(() => Option.some('account-loading'))
			),
			open: isDetail(model.route),
			select: id => Message.Select({id: UserId.make(id)})
		})
		const choose = p.part(chooseToolbar<Message>(choice => Message.Choose({id: choice.id})))
		// A session row's menu and swipe name the session to end.
		const chooseSession = p.part(
			chooseToolbar<Message>(chosen =>
				Message.AskEndSession({id: SessionId.make(String.slice(chosen.id, 'end:'.length))})
			)
		)
		const ending = endingOf(model.ending, model.sessions, p.props.now)
		const deny = {
			cancel: p.part((el, event: string) => el.on(event, Message.CancelDeny())),
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmDeny())),
			prompt: denialOf(model.people, model.denying)
		}
		// Auth draws its own refusals and its own missing page, so the shell has none to put in their place.
		const answered = {
			chooseSession,
			// The row a native list's selection opens, or none after Back.
			directory: {
				// The web's Back to the list, in place.
				back: p.part((el, event: string) => el.on(event, Message.Pick({id: ''}))),
				chosen: p.part(chooseRow<Message>({back: Message.Pick({id: ''}), open: id => Option.some(Message.Pick({id}))})),
				// The web's row link opens its person or session in place.
				open: p.part((el, event: string, pane: Pane) => el.on(event, Message.Pick({id: paneId(pane)}))),
				selected: Option.map(paneOfRoute(model.route), paneId)
			},
			endSession: p.part((el, event: string, id: SessionId) => el.on(event, Message.EndSession({id}))),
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
				deny: Option.none<typeof deny>(),
				detail: Option.none<Detail>(),
				detailToolbar: [],
				ending: Option.none<Option.Option.Value<typeof ending>>(),
				groups: [],
				home: homeOf(model, p.props.now, viewer),
				id: Option.none<UserId>(),
				kind: 'directory',
				loading: true,
				selection: open,
				toolbar: {actions: [], choose}
			} as const
		}
		return Option.match(memberOf(model.account), {
			onNone: () => {
				const state = accessState(model.account, viewer)
				return {
					...answered,
					entries: state === 'sign-in' ? [] : problem(model.account, 'account'),
					error: Option.orElse(model.signInError, () =>
						pipe(
							model.route,
							Option.liftPredicate(isHome),
							Option.flatMap(home => home.search.error)
						)
					),
					kind: 'access',
					signIn: p.part((el, event: string) => el.on(event, Message.SignIn())),
					startingSignIn: p.isRunning(StartSignIn),
					state,
					toolbar: {actions: showSignOut(viewer), choose}
				} as const
			},
			onSome: signedIn => {
				const selectedPerson = selectedDetail(model, signedIn, selected, problem(model.account, 'account'), p.props.now)
				if (signedIn.role !== 'Admin') {
					return {
						...answered,
						detail: selectedPerson.detail,
						ending,
						home: homeOf(model, p.props.now, viewer),
						kind: 'sessions',
						selection: {...open, id: Option.none()},
						toolbar: {actions: showSignOut(viewer), choose}
					} as const
				}
				const peopleNotes = Option.exists(selected, id => id !== signedIn.id) ? [] : problem(model.people, 'people')
				return {
					...answered,
					accountNotes: isSavedRead(model.account) ? Array.empty() : problem(model.account, 'account'),
					deny: Option.some(deny),
					detail: Option.some(selectedPerson.detail),
					detailToolbar: selectedPerson.actions,
					ending,
					groups: AsyncResult.isInitial(model.people)
						? []
						: peopleGroups(model.people, signedIn, p.props.now, peopleNotes),
					home: homeOf(model, p.props.now, viewer),
					id: Option.some(signedIn.id),
					kind: 'directory',
					loading: AsyncResult.isInitial(model.people),
					selection: open,
					toolbar: {actions: showSignOut(viewer), choose}
				} as const
			}
		})
	},
	subscriptions: $ => {
		const home = isHome($.model.route)
		const member = Option.filter(memberOf($.model.account), () => !isSavedRead($.model.account))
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
			home && sealedSignOut,
			home &&
				pipe(
					adminOf($.model.account),
					Option.map(admin =>
						Subscription.make('people', admin.id, id =>
							observeRead(
								AuthReads.useSync(reads => reads.people(id)),
								result => Message.People({result, viewer: id})
							)
						)
					),
					Option.getOrUndefined
				),
			home &&
				pipe(
					member,
					Option.map(found =>
						Subscription.make('requests', [found.id, rangeOf($.model.route)] as const, deps =>
							observeRead(
								AuthReads.useSync(reads => reads.requests(deps[1])),
								result => Message.Requests({range: deps[1], result, viewer: deps[0]})
							)
						)
					),
					Option.getOrUndefined
				),
			home &&
				pipe(
					member,
					Option.map(found =>
						Subscription.make('sessions', found.id, id =>
							observeRead(
								AuthReads.useSync(reads => reads.sessions(id)),
								result => Message.Sessions({result, viewer: id})
							)
						)
					),
					Option.getOrUndefined
				)
		]
	},
	update: {
		Account: ($, message) => {
			const previous = signed($.model.account)
			const next = signed(message.result)
			const returning = returnAfter($.model.route, message.result)
			if (sameAccount(previous, next)) return $.evolve({account: message.result}).run(...returning)
			return $.evolve({
				account: message.result,
				admission: Option.none(),
				denying: Option.none(),
				ended: Option.none(),
				ending: Option.none(),
				people: AsyncResult.initial(),
				requests: AsyncResult.initial(),
				sessionError: Option.none(),
				sessions: sameSessionOwner(previous, next) ? $.model.sessions : AsyncResult.initial(),
				signInError: Option.none()
			}).run(...returning)
		},
		Admission: ($, message) => {
			if (
				!isViewer($.model.account, message.viewer) ||
				!Option.exists($.model.admission, found => found.id === message.id)
			) {
				return $.model
			}
			return $.evolve({
				admission: Option.flatMap(found =>
					Option.map(message.error, () => ({...found, error: message.error, pending: false}))
				)
			})
		},
		AskEndSession: ($, message) => $.evolve({ending: Option.some({id: message.id})}),
		Back: $ => $.run(goBack($.model, AuthRoute.Home({search: {}}), {pane: Option.some('list'), person: Option.none()})),
		CancelDeny: $ => $.evolve({denying: Option.none()}),
		CancelEndSession: $ => $.evolve({ending: Option.none()}),
		Choose: ($, message) =>
			pipe(
				Option.fromUndefinedOr(homeStep($.model.route, message.id)),
				Option.filter(() => Option.isSome(memberOf($.model.account))),
				Option.match({
					onNone: () =>
						Option.match(answerOf($.model, message.id), {
							onNone: () => $.model,
							onSome: found => {
								// Approving acts at once; denying removes the request, so the admin confirms it first.
								const target = {id: found.answer.id}
								if (!found.answer.allow) return $.evolve({denying: Option.some(target)})
								return $.evolve({admission: Option.some({...target, error: Option.none(), pending: true})}).run(
									admit(found.admin.id, found.answer)
								)
							}
						}),
					onSome: step => $.run(step)
				})
			),
		ConfirmDeny: $ =>
			Option.match(denialToConfirm($.model), {
				onNone: () => $.evolve({denying: Option.none()}),
				onSome: found =>
					$.evolve({
						admission: Option.some({...found.target, error: Option.none(), pending: true}),
						denying: Option.none()
					}).run(admit(found.admin.id, {allow: false, id: found.target.id}))
			}),
		EndSession: ($, message) =>
			pipe(
				signed($.model.account),
				Option.filter(() => isListed($.model.sessions, message.id)),
				Option.match({
					onNone: () => $.model,
					onSome: viewer =>
						$.evolve({ended: Option.some(message.id), ending: Option.none(), sessionError: Option.none()}).run(
							Command.match(EndSession.make({id: message.id}), {
								onFailure: () => Message.SessionEnded({failed: true, viewer: viewer.id}),
								onSuccess: () => Message.SessionEnded({failed: false, viewer: viewer.id})
							}),
							...closeSession($.model.route, message.id)
						)
				})
			),
		People: ($, message) => {
			if (!Option.exists(adminOf($.model.account), found => found.id === message.viewer)) return $.model
			return $.evolve({
				denying: Option.filter(target => Option.isSome(denialOf(message.result, Option.some(target)))),
				people: message.result
			})
		},
		Pick: ($, message) =>
			Option.match(pickStep($.model, message.id), {onNone: () => $.model, onSome: step => $.run(step)}),
		Requests: ($, message) => {
			if (!isMember($.model.account, message.viewer) || message.range !== rangeOf($.model.route)) return $.model
			return $.evolve({requests: message.result})
		},
		Route: ($, message) => {
			const next = $.evolve({
				requests: rangeOf(message.route) === rangeOf($.model.route) ? $.model.requests : AsyncResult.initial(),
				route: message.route
			})
			if (isDetail($.model.route) !== isDetail(message.route)) {
				return slide(next, isDetail, $.model.route, message.route)
			}
			if (!Equal.equals(selectedOf($.model.route), selectedOf(message.route))) {
				return next.viewTransition(['design-layout'])
			}
			return next
		},
		Select: ($, message) => {
			if (!isHome($.model.route) || Option.isNone(adminOf($.model.account))) return $.model
			return $.evolve({hasListBehind: listBehind($.model, isDetail)}).run(
				openItem($.model.route, isDetail, {pane: Option.some('detail'), person: Option.some(message.id)})
			)
		},
		SessionEnded: ($, message) => {
			if (!message.failed || !isViewer($.model.account, message.viewer)) return $.model
			return $.evolve({ended: Option.none(), sessionError: Option.some('Couldn’t end session')})
		},
		Sessions: ($, message) => {
			if (!isMember($.model.account, message.viewer)) return $.model
			// The session whose end is under way stays on its row until a read no longer lists it.
			return $.evolve({ended: Option.filter(id => isListed(message.result, id)), sessions: message.result})
		},
		SignIn: $ => {
			if (!isHome($.model.route)) return $.model
			return $.evolve({signInError: Option.none()}).run(
				pipe(
					StartSignIn.make({next: $.model.route.search.next}),
					Command.match({
						onFailure: error => Message.SignInFailed({error}),
						onSuccess: Function.constant(Component.noop)
					})
				)
			)
		},
		SignInFailed: ($, message) => $.evolve({signInError: Option.some(message.error.message)})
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
