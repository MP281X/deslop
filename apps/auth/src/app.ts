import {Equal, Function, HashSet, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observeRead} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {slide} from '@deslop/runtime/client/workspace'
import type {SessionId, UserId} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	AuthReads,
	AuthRoute,
	EndSession,
	StartSignIn,
	navigation,
	isDetail,
	isHome,
	isPeoplePage,
	rangeOf
} from './reads.ts'

import {Pane, homeOf, openId, paneFromId, shownPane} from '#home/screen.ts'
import {
	Message,
	accessState,
	admit,
	failureOf,
	leaveGone,
	returnAfter,
	sameSessionOwner,
	showSignOut,
	signed,
	Model,
	adminOf,
	answerOf,
	denialToConfirm,
	answeringAdmin,
	isMember,
	isViewer,
	memberOf,
	pickStep,
	sealedSignOut,
	sameAccount,
	Writes,
	type withSignOut
} from '#identity/screen.ts'
import {Admission, AdmissionTarget, Choice, answersTo, denialOf, othersOf, problem} from '#people/screen.ts'
import type {AuthRow} from '#people/screen.ts'
import {EndAsk, Ending, endingOf, isListed} from '#sessions/screen.ts'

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
		endFailed: Option.none(),
		endPending: HashSet.empty(),
		ending: Option.none(),
		people: AsyncResult.initial(),
		requests: AsyncResult.initial(),
		route: $.props.route,
		sessions: AsyncResult.initial(),
		signInError: Option.none(),
		writes: Writes.make({count: 0, feedback: 'success'})
	}),
	parts: (p, model) => {
		const viewer = signed(model.account)
		const choose = p.part(
			chooseToolbar(Choice, choice =>
				Predicate.isString(choice.id) ? Message.Choose({id: choice.id}) : Message.Answer({answer: choice.id})
			)
		)
		// A session's swipe, menu and page name the session to end and where they asked from.
		const chooseSession = p.part(
			chooseToolbar(EndAsk, chosen => Message.AskEndSession({from: chosen.id[1], id: chosen.id[3]}))
		)
		const ending = endingOf(model.ending, model.sessions, p.props.now)
		// Auth draws its own refusals and its own missing page, so the shell has none to put in their place.
		const answered = {
			// The person whose answer is on its way, and the session whose end is: their rows wait in place.
			answering: pipe(model.admission, Option.filter(Struct.get('pending')), Option.map(Struct.get('id'))),
			chooseSession,
			// The row a native list's selection opens, or none after Back.
			directory: {
				// The web's Back to the list, in place.
				back: p.part((el, event: string) => el.on(event, Message.Pick({pane: Option.none()}))),
				chosen: p.part(
					chooseRow<Message>({
						back: Message.Pick({pane: Option.none()}),
						open: id => Option.some(Message.Pick({pane: paneFromId(id)}))
					})
				),
				// The web's row link opens its person or session in place.
				open: p.part((el, event: string, pane: Pane) => el.on(event, Message.Pick({pane: Option.some(pane)}))),
				selected: openId(model.route)
			},
			endPending: model.endPending,
			endSession: p.part((el, event: string, id: SessionId) => el.on(event, Message.EndSession({id}))),
			endingCancel: p.part((el, event: string) => el.on(event, Message.CancelEndSession())),
			failure: failureOf(model),
			failureDismiss: p.part((el, event: string) => el.on(event, Message.DismissFailure())),
			// The web sidebar's link to the People page, or back to the sessions, in place.
			page: p.part((el, event: string, people: boolean) => el.on(event, Message.ShowPage({people}))),
			reads: [],
			routeMissing: false,
			writes: model.writes
		} as const
		const route = model.route
		if (!isHome(route)) {
			return {
				...answered,
				back: p.part((el, event: string) => el.on(event, Message.Back())),
				kind: 'not-found'
			} as const
		}
		const deny = {
			cancel: p.part((el, event: string) => el.on(event, Message.CancelDeny())),
			confirm: p.part((el, event: string, id: UserId) => el.on(event, Message.ConfirmDeny({id}))),
			prompt: denialOf(model.people, model.denying)
		}
		const home = homeOf(model, p.props.now, viewer)
		// While a live account's sessions are on their way the detail waits for them, rather than open on a person and then move. A saved view opens on its people at once.
		const sessionsFirst = PaneRead.is('Loading')(home.paneReads.Session) && !isSavedRead(model.account)
		// The list's rows beside the viewer's own sessions, and the item the detail shows.
		function listedWith(people: readonly AuthRow[]) {
			const defaults = sessionsFirst ? [] : people
			return {
				...answered,
				ending,
				home,
				people,
				shown: isPeoplePage(route)
					? shownPane(answered.directory.selected, Option.none(), people)
					: shownPane(answered.directory.selected, home.board, defaults),
				toolbar: {actions: showSignOut(viewer), choose}
			}
		}
		if (AsyncResult.isInitial(model.account)) {
			return {...listedWith([]), deny: Option.none<typeof deny>(), detailToolbar: [], kind: 'directory'} as const
		}
		return Option.match(memberOf(model.account), {
			onNone: () => {
				const state = accessState(model.account, viewer)
				return {
					...answered,
					entries: state === 'sign-in' ? [] : problem(model.account, 'account'),
					error: Option.orElse(model.signInError, () => route.search.error),
					kind: 'access',
					signIn: p.part((el, event: string) => el.on(event, Message.SignIn())),
					startingSignIn: p.isRunning(StartSignIn),
					state,
					toolbar: {actions: showSignOut(viewer), choose}
				} as const
			},
			onSome: signedIn => {
				if (signedIn.role !== 'Admin') return {...listedWith([]), kind: 'sessions'} as const
				const listed = listedWith(othersOf(model.people, signedIn.id, p.props.now))
				const admin = answeringAdmin(model)
				return {
					...listed,
					deny: Option.map(admin, () => deny),
					// A person shown waiting is answered from the detail's header.
					detailToolbar: pipe(
						listed.shown,
						Option.filter(() => Option.isSome(admin)),
						Option.match({
							onNone: () => [],
							onSome: pane =>
								Pane.match(pane, {
									Person: found => answersTo(model.people, found.id, model.admission),
									Session: () => []
								})
						})
					),
					kind: 'directory'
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
				endFailed: Option.none(),
				endPending: HashSet.empty(),
				ending: Option.none(),
				people: AsyncResult.initial(),
				requests: AsyncResult.initial(),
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
				admission: Option.flatMap(found => Admission.settled(found, message.error)),
				writes: Writes.next($.model.writes, Option.isSome(message.error) ? 'error' : 'success')
			})
		},
		Answer: ($, message) =>
			Option.match(answerOf($.model, message.answer), {
				onNone: () => $.model,
				onSome: found => {
					// Approving acts at once; denying removes the request, so the admin confirms it first.
					const target = AdmissionTarget.make({id: found.answer.id})
					if (!found.answer.allow) return $.evolve({denying: Option.some(target)})
					return $.evolve({admission: Option.some(Admission.sent(target))}).run(admit(found.admin.id, found.answer))
				}
			}),
		AskEndSession: ($, message) => $.evolve({ending: Option.some(Ending.make({from: message.from, id: message.id}))}),
		// Only the missing page has a Back, which leads to the home.
		Back: $ => $.run(Command.asNoop(Router.Replace.make({route: AuthRoute.Home({search: {}})}))),
		CancelDeny: $ => $.evolve({denying: Option.none()}),
		CancelEndSession: $ => $.evolve({ending: Option.none()}),
		Choose: ($, message) => {
			if (!isHome($.model.route) || Option.isNone(memberOf($.model.account))) return $.model
			return $.run(
				Command.asNoop(
					Router.patchSearch(
						AuthRoute,
						$.model.route,
						{range: Option.some(message.id)},
						{history: 'replace', scroll: false}
					)
				)
			)
		},
		ConfirmDeny: ($, message) =>
			Option.match(denialToConfirm($.model, message.id), {
				onNone: () => $.evolve({denying: Option.none()}),
				onSome: found =>
					$.evolve({admission: Option.some(Admission.sent(found.target)), denying: Option.none()}).run(
						admit(found.admin.id, {allow: false, id: found.target.id})
					)
			}),
		DismissFailure: $ =>
			$.evolve({admission: Option.filter($.model.admission, Struct.get('pending')), endFailed: Option.none()}),
		EndSession: ($, message) =>
			pipe(
				signed($.model.account),
				Option.filter(() => isListed($.model.sessions, message.id)),
				Option.match({
					onNone: () => $.model,
					// The session's row and page stay, waiting, until the sessions read no longer lists it.
					onSome: viewer =>
						$.evolve({
							endFailed: Option.none(),
							endPending: HashSet.add($.model.endPending, message.id),
							ending: Option.none()
						}).run(
							Command.match(EndSession.make({id: message.id}), {
								onFailure: () => Message.SessionEndFailed({id: message.id, viewer: viewer.id}),
								onSuccess: () => Message.SessionEnded({viewer: viewer.id})
							})
						)
				})
			),
		People: ($, message) => {
			if (!Option.exists(adminOf($.model.account), found => found.id === message.viewer)) return $.model
			return $.evolve({
				denying: Option.filter(target => Option.isSome(denialOf(message.result, Option.some(target)))),
				people: message.result
			}).run(...leaveGone($.model.route, {people: message.result}, message.viewer))
		},
		Pick: ($, message) =>
			Option.match(pickStep($.model, message.pane), {onNone: () => $.model, onSome: step => $.run(step)}),
		Requests: ($, message) => {
			if (!isMember($.model.account, message.viewer) || message.range !== rangeOf($.model.route)) return $.model
			return $.evolve({requests: message.result})
		},
		Route: ($, message) => {
			const moved = !Equal.equals(openId($.model.route), openId(message.route))
			const next = $.evolve({
				// What failed on an item is said on its page until another opens.
				admission: moved ? Option.filter($.model.admission, Struct.get('pending')) : $.model.admission,
				endFailed: moved ? Option.none() : $.model.endFailed,
				requests: rangeOf(message.route) === rangeOf($.model.route) ? $.model.requests : AsyncResult.initial(),
				route: message.route
			})
			if (isDetail($.model.route) !== isDetail(message.route)) {
				return slide(next, isDetail, $.model.route, message.route)
			}
			if (moved) return next.viewTransition(['design-layout'])
			return next
		},
		SessionEndFailed: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			return $.evolve({
				endFailed: Option.some(message.id),
				endPending: HashSet.remove($.model.endPending, message.id),
				writes: Writes.next($.model.writes, 'error')
			})
		},
		SessionEnded: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			return $.evolve({writes: Writes.next($.model.writes, 'success')})
		},
		Sessions: ($, message) => {
			if (!isMember($.model.account, message.viewer)) return $.model
			return $.evolve({
				endPending: HashSet.filter($.model.endPending, id => isListed(message.result, id)),
				sessions: message.result
			}).run(...leaveGone($.model.route, {sessions: message.result}, message.viewer))
		},
		ShowPage: ($, message) => {
			if (!isHome($.model.route)) return $.model
			return $.run(
				Command.asNoop(
					Router.patchSearch(
						AuthRoute,
						$.model.route,
						{
							page: message.people ? Option.some('people' as const) : Option.none(),
							person: Option.none(),
							session: Option.none()
						},
						{history: 'push', scroll: false}
					)
				)
			)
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
	name: 'Auth',
	props: Schema.Struct({route: AuthRoute}),
	screen: Screen,
	workspace: navigation.layer
})
