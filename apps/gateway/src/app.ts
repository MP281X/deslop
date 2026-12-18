import {
	Array,
	Function,
	HashSet,
	Number,
	Option,
	Predicate,
	Redacted,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {Refresh, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {slide} from '@deslop/runtime/client/workspace'
import type {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {AskedAct} from '@deslop/runtime/shared/identity'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	GatewayReads,
	GatewayRoute,
	GatewaySection,
	EndSession,
	ReplaceKey,
	StartSignIn,
	isDetail,
	isHome,
	isOpen,
	navigation,
	readValue
} from './reads.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'
import {PASTED_LENGTH, keysOf, replaceOutcome} from '#ai-proxy/screen.ts'
import type {KeyEntryDraft} from '#ai-proxy/screen.ts'
import {
	Pane,
	activitySession,
	closeOpened,
	closeRoute,
	homeOf,
	openRoute,
	openPane,
	sectionOfRoute
} from '#home/screen.ts'
import {
	Message,
	Model,
	Writes,
	accessState,
	actOn,
	adminOf,
	answerOf,
	answeringAdmin,
	confirmable,
	failureOf,
	isMember,
	isViewer,
	leaveGone,
	memberOf,
	pickStep,
	returnAfter,
	sameAccount,
	sameSessionOwner,
	sealedSignOut,
	signed,
	type withSignOut
} from '#identity/screen.ts'
import {
	Admission,
	AdmissionTarget,
	Answer,
	Asking,
	answeredRows,
	shownAnswers,
	peopleGroups,
	peopleOf,
	problem,
	questionOf
} from '#people/screen.ts'
import type {PersonRow} from '#people/screen.ts'
import {endable, endingOf, isListed} from '#sessions/screen.ts'
import {usageShown} from '#usage/screen.ts'

function readKeyEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: KeyEntryDraft) => Message) {
	return (payload: unknown) => Option.getOrUndefined(Option.map(text(payload), value => message(Redacted.make(value))))
}

export type KeyToolbarChoice = typeof KeyToolbarChoice.Type
export const KeyToolbarChoice = Schema.Union([Answer, Schema.Literal('submit-key')])

function canReplace(model: Model) {
	return (
		AsyncResult.isSuccess(model.account) && Option.isSome(memberOf(model.account)) && AsyncResult.isSuccess(model.keys)
	)
}

const resetSessions = {
	endFailed: Option.none(),
	endPending: HashSet.empty<SessionId>(),
	ending: Option.none<SessionId>(),
	expanded: Option.none<SessionId>()
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'GatewayScreen',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: GatewayRoute}),
	restore: false
}).make({
	init: $ => ({
		account: AsyncResult.initial(),
		admission: Option.none(),
		answered: [],
		asking: Option.none(),
		...resetSessions,
		keyBusy: false,
		keyDraft: Option.none(),
		keyError: Option.none(),
		keyVersion: 0,
		keys: AsyncResult.initial(),
		people: AsyncResult.initial(),
		replacing: Option.none(),
		requests: AsyncResult.initial(),
		route: $.props.route,
		sessions: AsyncResult.initial(),
		signInError: Option.none(),
		usage: AsyncResult.initial(),
		writes: Writes.make({count: 0, feedback: 'success'})
	}),
	parts: (p, model) => {
		const viewer = signed(model.account)
		const isAdmin = Option.exists(viewer, found => found.role === 'Admin')
		const choose = p.part(
			chooseToolbar(KeyToolbarChoice, choice => {
				if (choice.id === 'submit-key') {
					return Option.getOrUndefined(Option.map(model.keyDraft, entry => Message.KeyEdited({entry, submit: true})))
				}
				return Message.Answer({answer: choice.id})
			})
		)
		const ending = endingOf(model.ending, model.sessions, p.props.now)
		const activeSection = sectionOfRoute(model.route, {admin: isAdmin})
		const answered = {
			answering: pipe(model.admission, Option.filter(Struct.get('pending')), Option.map(Struct.get('id'))),
			askEndSession: p.part((el, event: string, id: SessionId) => el.on(event, Message.AskEndSession({id}))),
			canEndSession: AsyncResult.isSuccess(model.account) && AsyncResult.isSuccess(model.sessions),
			choose,
			close: p.part((el, event: string) => el.on(event, Message.Close())),
			directory: {
				// A page chosen in the web's sidebar, and in the iPhone's section menu by its id.
				open: p.part((el, event: string, section: GatewaySection) => el.on(event, Message.Pick({section}))),
				tab: p.part(chooseToolbar(GatewaySection, choice => Message.Pick({section: choice.id})))
			},
			endSession: p.part((el, event: string, id: SessionId) => el.on(event, Message.EndSession({id}))),
			endingCancel: p.part((el, event: string) => el.on(event, Message.CancelEndSession())),
			expanded: model.expanded,
			failure: failureOf(model),
			failureDismiss: p.part((el, event: string) => el.on(event, Message.DismissFailure())),
			keys: {
				busy: model.keyBusy,
				dismiss: p.part((el, event: string) => el.on(event, Message.DismissReplaceKey())),
				draft: Option.match(model.keyDraft, {onNone: Function.constant(''), onSome: Redacted.value}),
				edit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readKeyEntry(text, entry => Message.KeyEdited({entry, submit: false}))
					)
				),
				error: model.keyError,
				openReplace: p.part((el, event: string, provider: AiProvider) =>
					el.on(event, Message.OpenReplaceKey({provider}))
				),
				replacing: model.replacing,
				rows: keysOf(model.keys),
				submit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readKeyEntry(text, entry => Message.KeyEdited({entry, submit: true}))
					)
				),
				version: String.String(model.keyVersion),
				writable: canReplace(model)
			},
			open: p.part((el, event: string, pane: Pane) => el.on(event, Message.Open({pane}))),
			// The row's item open beside the list, and the list alone again, as addresses a modified click keeps.
			pane: openPane(model),
			paneBack: isHome(model.route) ? GatewayRoute.print(closeRoute(model.route, {admin: isAdmin})) : '/',
			paneHref: (pane: Pane) =>
				isHome(model.route) ? GatewayRoute.print(openRoute(model.route, pane, {admin: isAdmin})) : '/',
			reads: [],
			routeMissing: false,
			section: activeSection,
			signedIn: signedIn({account: viewer, saved: false}),
			toggleActivity: p.part((el, event: string, id: SessionId) => el.on(event, Message.ToggleActivity({id}))),
			// The iPhone's session list selects the session whose activity it shows under it.
			toggleChosen: p.part(
				chooseRow<Message>({
					open: id =>
						pipe(
							readValue(model.sessions),
							Option.flatMap(rows => Array.findFirst(rows, session => session.id === id)),
							Option.map(session => Message.ToggleActivity({id: session.id}))
						)
				})
			),
			usage: usageShown(model.usage),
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
		const ask = {
			cancel: p.part((el, event: string) => el.on(event, Message.CancelAsk())),
			confirm: p.part((el, event: string, asked: {readonly act: AskedAct; readonly id: UserId}) =>
				el.on(event, Message.Confirm({act: asked.act, id: asked.id}))
			),
			prompt: questionOf(model.people, model.asking, shownAnswers(model.answered, model.admission))
		}
		const home = homeOf(model, p.props.now, viewer)
		function listedWith(people: readonly PersonRow[]) {
			const groups = peopleGroups(people)
			return {...answered, ending, home, ...groups, people}
		}
		if (AsyncResult.isInitial(model.account)) {
			return {...listedWith([]), ask: Option.none<typeof ask>(), kind: 'directory'} as const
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
					state
				} as const
			},
			onSome: member => {
				if (member.role !== 'Admin') return {...listedWith([]), kind: 'sessions'} as const
				const listed = listedWith(
					answeredRows(peopleOf(model.people, p.props.now), shownAnswers(model.answered, model.admission), p.props.now)
				)
				const admin = answeringAdmin(model)
				return {...listed, ask: Option.map(admin, () => ask), kind: 'directory'} as const
			}
		})
	},
	subscriptions: $ => {
		const home = isHome($.model.route)
		const member = memberOf($.model.account)
		return [
			Router.subscription(GatewayRoute, $.model.route, route => Message.Route({route})),
			home &&
				Subscription.make(
					'account',
					observeRead(
						GatewayReads.useSync(reads => reads.account),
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
								GatewayReads.useSync(reads => reads.people(id)),
								result => Message.People({result, viewer: id})
							)
						)
					),
					Option.getOrUndefined
				),
			sectionOfRoute($.model.route, {admin: false}) === 'keys' &&
				pipe(
					member,
					Option.map(found =>
						Subscription.make('keys', found.id, id =>
							observeRead(
								GatewayReads.useSync(reads => reads.keys(id)),
								result => Message.Keys({result, viewer: id})
							)
						)
					),
					Option.getOrUndefined
				),
			sectionOfRoute($.model.route, {admin: false}) === 'usage' &&
				pipe(
					member,
					Option.map(found =>
						Subscription.make('usage', found.id, id =>
							observeRead(
								GatewayReads.useSync(reads => reads.usage(id)),
								result => Message.Usage({result, viewer: id})
							)
						)
					),
					Option.getOrUndefined
				),
			home &&
				Option.isSome(activitySession($.model)) &&
				!isSavedRead($.model.account) &&
				pipe(
					member,
					Option.map(found =>
						Subscription.make('requests', found.id, id =>
							observeRead(
								GatewayReads.useSync(reads => reads.requests(id)),
								result => Message.Requests({result, viewer: id})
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
								GatewayReads.useSync(reads => reads.sessions(id)),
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
			// A waiting session can become a member without a new cookie or app launch.
			const refresh =
				Option.exists(previous, viewer => viewer.role === 'Waiting') &&
				Option.exists(next, viewer => viewer.role !== 'Waiting') &&
				AsyncResult.isSuccess(message.result)
					? [Command.asNoop(Refresh.make({}))]
					: []
			if (sameAccount(previous, next)) return $.evolve({account: message.result}).run(...returning)
			return $.evolve({
				account: message.result,
				admission: Option.none(),
				answered: [],
				asking: Option.none(),
				...resetSessions,
				keyBusy: false,
				keyDraft: Option.none(),
				keyError: Option.none(),
				keys: sameSessionOwner(previous, next) ? $.model.keys : AsyncResult.initial(),
				people: AsyncResult.initial(),
				replacing: Option.none(),
				requests: AsyncResult.initial(),
				sessions: sameSessionOwner(previous, next) ? $.model.sessions : AsyncResult.initial(),
				signInError: Option.none(),
				usage: sameSessionOwner(previous, next) ? $.model.usage : AsyncResult.initial()
			}).run(...returning, ...refresh)
		},
		Admission: ($, message) => {
			if (
				!isViewer($.model.account, message.viewer) ||
				!Option.exists($.model.admission, found => found.id === message.id)
			) {
				return $.model
			}
			const writes = Writes.next($.model.writes, Option.isSome(message.error) ? 'error' : 'success')
			if (Option.isSome(message.error)) {
				return $.evolve({admission: Option.map(found => Admission.settled(found, message.error)), writes})
			}
			// An accepted write joins the others the read has yet to show, so answering the next request keeps this one done.
			return $.evolve({
				admission: Option.none(),
				answered: Array.appendAll(
					$.model.answered,
					pipe(
						Option.toArray($.model.admission),
						Array.map(found => AdmissionTarget.make({act: found.act, id: found.id})),
						Array.filter(target => !Option.exists(readValue($.model.people), people => Admission.shown(target, people)))
					)
				),
				writes
			})
		},
		Answer: ($, message) =>
			Option.match(answerOf($.model, message.answer), {
				onNone: () => $.model,
				onSome: found => {
					// Approving and denying a waiting request act directly; only removing an existing member asks first.
					if (found.answer.act === 'remove') {
						return $.evolve({asking: Option.some(Asking.make({act: 'remove', id: found.answer.id}))})
					}
					// A denied request leaves the list; an approved one stays, as a member.
					return $.evolve({
						admission: Option.some(Admission.sent(AdmissionTarget.make({act: found.answer.act, id: found.answer.id})))
					}).run(
						actOn(found.admin.id, found.answer),
						...(found.answer.act === 'deny'
							? closeOpened($.model.route, Pane.cases.Person.make({id: found.answer.id}), {admin: true})
							: [])
					)
				}
			}),
		AskEndSession: ($, message) =>
			$.evolve({ending: Option.map(endable($.model.sessions, $.model.endPending, message.id), Struct.get('id'))}),
		Back: $ => $.run(Command.asNoop(Router.Replace.make({route: GatewayRoute.Home({search: {}})}))),
		CancelAsk: $ => $.evolve({asking: Option.none()}),
		CancelEndSession: $ => $.evolve({ending: Option.none()}),
		Close: $ => {
			if (!isHome($.model.route) || !isOpen($.model.route)) return $.model
			return $.run(
				navigation.issue(
					'back',
					$.model.route,
					closeRoute($.model.route, {admin: Option.isSome(adminOf($.model.account))})
				)
			)
		},
		Confirm: ($, message) =>
			Option.match(confirmable($.model, message), {
				onNone: () => $.evolve({asking: Option.none()}),
				onSome: found =>
					$.evolve({
						admission: Option.some(Admission.sent(AdmissionTarget.make({act: found.target.act, id: found.target.id}))),
						asking: Option.none()
					}).run(
						actOn(found.admin.id, found.target),
						...closeOpened($.model.route, Pane.cases.Person.make({id: found.target.id}), {admin: true})
					)
			}),
		DismissFailure: $ =>
			$.evolve({admission: Option.filter($.model.admission, Struct.get('pending')), endFailed: Option.none()}),
		DismissReplaceKey: $ =>
			$.model.keyBusy
				? $.model
				: $.evolve({keyDraft: Option.none(), keyError: Option.none(), replacing: Option.none()}),
		EndSession: ($, message) =>
			pipe(
				memberOf($.model.account),
				Option.filter(
					() =>
						AsyncResult.isSuccess($.model.account) &&
						Option.contains($.model.ending, message.id) &&
						Option.isSome(endable($.model.sessions, $.model.endPending, message.id))
				),
				Option.match({
					onNone: () => $.evolve({ending: Option.none()}),
					onSome: viewer =>
						$.evolve({
							endFailed: Option.none(),
							endPending: HashSet.add($.model.endPending, message.id),
							ending: Option.none()
						}).run(
							Command.match(EndSession.make({id: message.id}), {
								onFailure: error => Message.SessionEndFailed({error: error.message, id: message.id, viewer: viewer.id}),
								onSuccess: () => Message.SessionEnded({viewer: viewer.id})
							}),
							...closeOpened($.model.route, Pane.cases.Session.make({id: message.id}), {
								admin: Option.isSome(adminOf($.model.account))
							})
						)
				})
			),
		KeyEdited: ($, message) => {
			if ($.model.keyBusy) return $.model
			const provider = Option.getOrUndefined($.model.replacing)
			const viewer = Option.getOrUndefined(memberOf($.model.account))
			if (Predicate.isUndefined(provider) || Predicate.isUndefined(viewer) || !canReplace($.model)) return $.model
			const value = String.trim(Redacted.value(message.entry))
			const previous = Option.match($.model.keyDraft, {
				onNone: Function.constant(0),
				onSome: draft => Redacted.value(draft).length
			})
			if (!message.submit && value.length - previous < PASTED_LENGTH) {
				return $.evolve({keyDraft: Option.some(message.entry), keyError: Option.none()})
			}
			return Result.match(replaceOutcome(provider, value), {
				onFailure: error =>
					$.evolve({
						keyDraft: Option.none(),
						keyError: Option.some(error),
						keyVersion: Number.increment($.model.keyVersion)
					}),
				onSuccess: input =>
					$.evolve({keyBusy: true, keyDraft: Option.some(message.entry), keyError: Option.none()}).run(
						Command.match(ReplaceKey.make({secret: input.secret}), {
							onFailure: error => Message.KeySaveFailed({error: error.message, viewer: viewer.id}),
							onSuccess: () => Message.KeySaved({viewer: viewer.id})
						})
					)
			})
		},
		KeySaveFailed: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			return $.evolve({
				keyBusy: false,
				keyError: Option.some(message.error),
				writes: Writes.next($.model.writes, 'error')
			})
		},
		KeySaved: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			return $.evolve({
				keyBusy: false,
				keyDraft: Option.none(),
				keyError: Option.none(),
				keyVersion: Number.increment($.model.keyVersion),
				replacing: Option.none(),
				writes: Writes.next($.model.writes, 'success')
			})
		},
		Keys: ($, message) => {
			if (!isMember($.model.account, message.viewer)) return $.model
			return $.evolve({keys: message.result})
		},
		Open: ($, message) => {
			if (!isHome($.model.route)) return $.model
			const admin = Option.isSome(adminOf($.model.account))
			return $.run(navigation.issue('select', $.model.route, openRoute($.model.route, message.pane, {admin})))
		},
		OpenReplaceKey: ($, message) => {
			if ($.model.keyBusy || !canReplace($.model)) return $.model
			return $.evolve({
				keyDraft: Option.none(),
				keyError: Option.none(),
				keyVersion: Number.increment($.model.keyVersion),
				replacing: Option.some(message.provider)
			})
		},
		People: ($, message) => {
			if (!Option.exists(adminOf($.model.account), found => found.id === message.viewer)) return $.model
			return $.evolve({
				// An accepted answer leaves once the read shows it.
				answered: Array.filter(
					$.model.answered,
					found => !Option.exists(readValue(message.result), people => Admission.shown(found, people))
				),
				asking: Option.filter(target =>
					Option.isSome(
						questionOf(message.result, Option.some(target), shownAnswers($.model.answered, $.model.admission))
					)
				),
				people: message.result
			}).run(...leaveGone($.model.route, {people: message.result}, {admin: Option.isSome(adminOf($.model.account))}))
		},
		Pick: ($, message) =>
			Option.match(pickStep($.model, message.section), {onNone: () => $.model, onSome: step => $.run(step)}),
		Requests: ($, message) => {
			if (!isMember($.model.account, message.viewer) || Option.isNone(activitySession($.model))) return $.model
			return $.evolve({requests: message.result})
		},
		Route: ($, message) => {
			const admin = {admin: Option.isSome(adminOf($.model.account))}
			const moved =
				sectionOfRoute($.model.route, admin) !== sectionOfRoute(message.route, admin) ||
				isHome($.model.route) !== isHome(message.route)
			const next = $.evolve({
				admission: moved ? Option.filter($.model.admission, Struct.get('pending')) : $.model.admission,
				endFailed: moved ? Option.none() : $.model.endFailed,
				...(moved && {
					ending: Option.none<SessionId>(),
					expanded: Option.none<SessionId>(),
					requests: AsyncResult.initial()
				}),
				route: message.route
			})
			if (isOpen($.model.route) !== isOpen(message.route)) return slide(next, isOpen, $.model.route, message.route)
			if (isDetail($.model.route) !== isDetail(message.route)) {
				return slide(next, isDetail, $.model.route, message.route)
			}
			if (moved) return next.viewTransition(['design-layout'])
			return next
		},
		SessionEndFailed: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			return $.evolve({
				endFailed: Option.some({error: message.error, id: message.id}),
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
			const expanded = Option.filter($.model.expanded, id => isListed(message.result, id))
			return $.evolve({
				endPending: HashSet.filter($.model.endPending, id => isListed(message.result, id)),
				ending: Option.filter(id => Option.isSome(endable(message.result, $.model.endPending, id))),
				expanded,
				requests: Option.isSome(activitySession({...$.model, expanded})) ? $.model.requests : AsyncResult.initial(),
				sessions: message.result
			}).run(...leaveGone($.model.route, {sessions: message.result}, {admin: Option.isSome(adminOf($.model.account))}))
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
		SignInFailed: ($, message) => $.evolve({signInError: Option.some(message.error.message)}),
		ToggleActivity: ($, message) => {
			if (!isListed($.model.sessions, message.id)) return $.model
			if (!Option.contains($.model.expanded, message.id)) return $.evolve({expanded: Option.some(message.id)})
			const collapsed = {...$.model, expanded: Option.none<SessionId>()}
			return $.evolve({
				expanded: Option.none(),
				requests: Option.isSome(activitySession(collapsed)) ? $.model.requests : AsyncResult.initial()
			})
		},
		Usage: ($, message) => {
			if (!isMember($.model.account, message.viewer)) return $.model
			return $.evolve({usage: message.result})
		}
	}
})

export type ShellScreen = AppScreen<Component.Headless.Parts<typeof Screen>>
export type GatewayScreen = ReturnType<typeof withSignOut>

export const App = shellApp({
	every: '1 minute',
	name: 'Gateway',
	props: Schema.Struct({route: GatewayRoute}),
	screen: Screen,
	workspace: navigation.layer
})
