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

import {confirmTitle} from '@deslop/components/components'
import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {Range} from '@deslop/components/range'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {Refresh, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import type {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {AskedAct} from '@deslop/runtime/shared/identity'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	type GatewayWriteFailure,
	GatewayReads,
	GatewayRoute,
	GatewaySection,
	EndSession,
	Revoke,
	RemoveKey,
	ReplaceKey,
	StartSignIn,
	isHome,
	navigation,
	rangeOf,
	readValue
} from './reads.ts'

import {AiProvider} from '#ai-proxy/contract.ts'
import {PASTED_LENGTH, keysOf, replaceOutcome} from '#ai-proxy/screen.ts'
import type {KeyEntryDraft} from '#ai-proxy/screen.ts'
import {Fold, activitySession, foldOfRoute, homeOf, accessTree, shutFold, toggleRoute} from '#home/screen.ts'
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
	frameOf,
	peopleRows,
	personNames,
	shownAnswers,
	peopleGroups,
	peopleOf,
	problem,
	questionOf
} from '#people/screen.ts'
import type {PersonRow} from '#people/screen.ts'
import {endable, endingOf, isListed} from '#sessions/screen.ts'
import {SPEND_RANGE} from '#usage/contract.ts'
import {usageShown} from '#usage/screen.ts'
import {flowOf} from '#usage/shared.ts'

function readKeyEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: KeyEntryDraft) => Message) {
	return (payload: unknown) => Option.getOrUndefined(Option.map(text(payload), value => message(Redacted.make(value))))
}

export type KeyToolbarChoice = typeof KeyToolbarChoice.Type
export const KeyToolbarChoice = Schema.Union([Answer, Schema.Literals(['submit-key', 'revoke-key'])])

function keyResult(viewer: UserId) {
	return {
		onFailure: (error: GatewayWriteFailure) => Message.KeySaveFailed({error: error.message, viewer}),
		onSuccess: () => Message.KeySaved({viewer})
	}
}

// A write and its fresh directory read may arrive in either order. Release
// answered rows as soon as both have arrived, even without leaving Gateway.
function reconcile(answers: readonly AdmissionTarget[], people: Model['people']) {
	const answered = Array.filter(
		answers,
		found => !Option.exists(readValue(people), rows => Admission.shown(found, rows))
	)
	return {answered, ...(Array.isReadonlyArrayEmpty(answered) && {frame: []})}
}

function canReplace(model: Model) {
	return (
		AsyncResult.isSuccess(model.account) && Option.isSome(memberOf(model.account)) && AsyncResult.isSuccess(model.keys)
	)
}

function otherSession(model: Model, id: SessionId) {
	if (
		!AsyncResult.isSuccess(model.account) ||
		Option.isNone(adminOf(model.account)) ||
		!AsyncResult.isSuccess(model.others) ||
		HashSet.has(model.endPending, id)
	) {
		return Option.none()
	}
	return Array.findFirst(model.others.value, row => row.id === id)
}

const resetSessions = {
	endFailed: Option.none(),
	endPending: HashSet.empty<SessionId>(),
	ending: Option.none<SessionId>()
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
		devices: AsyncResult.initial(),
		...resetSessions,
		frame: [],
		highlight: '',
		keyBusy: false,
		keyDraft: Option.none(),
		keyError: Option.none(),
		keyVersion: 0,
		keys: AsyncResult.initial(),
		others: AsyncResult.initial(),
		people: AsyncResult.initial(),
		replacing: Option.none(),
		requests: AsyncResult.initial(),
		revoking: false,
		route: $.props.route,
		sessions: AsyncResult.initial(),
		signInError: Option.none(),
		usage: AsyncResult.initial(),
		writes: Writes.make({count: 0, feedback: 'success'})
	}),
	parts: (p, model) => {
		const viewer = signed(model.account)

		const choose = p.part(
			chooseToolbar(KeyToolbarChoice, choice => {
				if (choice.id === 'revoke-key') return Message.RevokeKey()
				if (choice.id === 'submit-key') {
					return Option.getOrUndefined(Option.map(model.keyDraft, entry => Message.KeyEdited({entry, submit: true})))
				}
				return Message.Answer({answer: choice.id})
			})
		)
		const other = Option.flatMap(model.ending, id => otherSession(model, id))
		const ending = Option.orElse(endingOf(model.ending, model.sessions, p.props.now), () =>
			Option.map(other, row => ({
				description: personNames(model.people, viewer)(row.userId),
				id: row.id,
				title: confirmTitle('End', `${row.browser} session`)
			}))
		)
		const range = rangeOf(model.route)
		const keyRows = keysOf(model.keys)
		const answered = {
			answering: pipe(model.admission, Option.filter(Struct.get('pending')), Option.map(Struct.get('id'))),
			askEndSession: p.part((el, event: string, id: SessionId) => el.on(event, Message.AskEndSession({id}))),
			canEndSession: AsyncResult.isSuccess(model.account) && AsyncResult.isSuccess(model.sessions),
			choose,
			directory: {
				// A page chosen in the web's sidebar, and in the iPhone's section menu by its id.
				open: p.part((el, event: string, section: GatewaySection) => el.on(event, Message.Pick({section}))),
				tab: p.part(chooseToolbar(GatewaySection, choice => Message.Pick({section: choice.id})))
			},
			endSession: p.part((el, event: string, id: SessionId) => el.on(event, Message.EndSession({id}))),
			endingCancel: p.part((el, event: string) => el.on(event, Message.CancelEndSession())),
			failure: failureOf(model),
			failureDismiss: p.part((el, event: string) => el.on(event, Message.DismissFailure())),
			// The row open in place, and the address a press on a row goes to: the same page with that row open, or shut again.
			fold: foldOfRoute(model.route),
			foldHref: (fold: Fold) => (isHome(model.route) ? GatewayRoute.print(toggleRoute(model.route, fold)) : '/'),
			highlight: p.part(chooseToolbar(Schema.String, choice => Message.Highlight({model: choice.id}))),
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
				replacing: model.replacing,
				revoke: p.part((el, event: string) => el.on(event, Message.RevokeKey())),
				revoking: model.revoking,
				rows: keyRows,
				submit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readKeyEntry(text, entry => Message.KeyEdited({entry, submit: true}))
					)
				),
				version: String.String(model.keyVersion),
				writable: canReplace(model)
			},
			manage: p.part(chooseToolbar(AiProvider, choice => Message.OpenReplaceKey({provider: choice.id}))),
			pickRange: p.part(chooseToolbar(Range, choice => Message.PickRange({range: choice.id}))),
			pickSpan: p.part((el, event: string, span: Range) => el.on(event, Message.PickRange({range: span}))),

			range,
			reads: [],
			routeMissing: false,

			signedIn: signedIn({account: viewer, saved: false}),
			toggle: p.part((el, event: string, fold: Fold) => el.on(event, Message.Toggle({fold}))),
			usage: usageShown(model.usage, range, personNames(model.people, viewer)),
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
			return {
				...answered,
				ending,
				home,
				tree: accessTree(home, groups, viewer),
				...groups,
				flow: flowOf(answered.usage, keyRows, range, model.highlight),

				people,
				// Keep the row under the finger while a decision is in flight. Move it once the directory confirms the change.
				requests: Array.filter(
					groups.waiting,
					person => Option.isNone(person.answered) || Option.contains(answered.answering, person.id)
				)
			}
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
				return {
					...listedWith(
						answeredRows(
							peopleOf(model.people, p.props.now, Option.some(member.id)),
							shownAnswers(model.answered, model.admission),
							peopleRows(
								Array.filter(model.frame, person => person.id !== member.id),
								p.props.now
							)
						)
					),
					ask: Option.map(answeringAdmin(model), () => ask),
					kind: 'directory'
				} as const
			}
		})
	},
	subscriptions: $ => {
		const home = isHome($.model.route)
		const member = memberOf($.model.account)
		return [
			home &&
				!isSavedRead($.model.account) &&
				pipe(
					adminOf($.model.account),
					Option.map(admin =>
						Subscription.make('others', admin.id, id =>
							observeRead(
								GatewayReads.useSync(reads => reads.others(id)),
								result => Message.Others({result, viewer: id})
							)
						)
					),
					Option.getOrUndefined
				),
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
			home &&
				!isSavedRead($.model.account) &&
				pipe(
					adminOf($.model.account),
					Option.map(admin =>
						Subscription.make('devices', admin.id, id =>
							observeRead(
								GatewayReads.useSync(reads => reads.devices(id)),
								result => Message.Devices({result, viewer: id})
							)
						)
					),
					Option.getOrUndefined
				),
			home &&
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
			// The Overview tab shows the total on every page.
			home &&
				pipe(
					member,
					Option.map(found =>
						Subscription.make('usage', `${found.id} ${found.role} ${rangeOf($.model.route)}`, () =>
							observeRead(
								GatewayReads.useSync(reads => reads.usage(rangeOf($.model.route))(`${found.id}:${found.role}`)),
								result =>
									Message.Usage({
										admin: found.role === 'Admin',
										range: rangeOf($.model.route),
										result,
										viewer: found.id
									})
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
				devices: AsyncResult.initial(),
				...resetSessions,
				frame: [],
				highlight: '',
				keyBusy: false,
				keyDraft: Option.none(),
				keyError: Option.none(),
				keys: sameSessionOwner(previous, next) ? $.model.keys : AsyncResult.initial(),
				others: AsyncResult.initial(),
				people: AsyncResult.initial(),
				replacing: Option.none(),
				requests: AsyncResult.initial(),
				revoking: false,
				sessions: sameSessionOwner(previous, next) ? $.model.sessions : AsyncResult.initial(),
				signInError: Option.none(),
				usage: AsyncResult.initial()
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
			// An accepted write joins the page's others, so answering the next request keeps this one done.
			return $.evolve({
				admission: Option.none(),
				...reconcile(
					Array.appendAll(
						$.model.answered,
						Array.map(Option.toArray($.model.admission), found => AdmissionTarget.make({act: found.act, id: found.id}))
					),
					$.model.people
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
					// Keep the row under the finger while the answer is being saved.
					return $.evolve({
						admission: Option.some(Admission.sent(AdmissionTarget.make({act: found.answer.act, id: found.answer.id}))),
						frame: frameOf($.model)
					}).run(actOn(found.admin.id, found.answer))
				}
			}),
		AskEndSession: ($, message) =>
			$.evolve({
				ending: Option.liftPredicate(
					message.id,
					id =>
						Option.isSome(endable($.model.sessions, $.model.endPending, id)) || Option.isSome(otherSession($.model, id))
				)
			}),
		Back: $ => $.run(Command.asNoop(Router.Replace.make({route: GatewayRoute.Home({search: {}})}))),
		CancelAsk: $ => $.evolve({asking: Option.none()}),
		CancelEndSession: $ => $.evolve({ending: Option.none()}),
		Confirm: ($, message) =>
			Option.match(confirmable($.model, message), {
				onNone: () => $.evolve({asking: Option.none()}),
				onSome: found =>
					$.evolve({
						admission: Option.some(Admission.sent(AdmissionTarget.make({act: found.target.act, id: found.target.id}))),
						asking: Option.none(),
						frame: frameOf($.model)
					}).run(
						actOn(found.admin.id, found.target),
						...shutFold($.model.route, Fold.cases.Person.make({id: found.target.id}))
					)
			}),
		Devices: ($, message) =>
			Option.exists(adminOf($.model.account), admin => admin.id === message.viewer)
				? $.evolve({devices: message.result})
				: $.model,
		DismissFailure: $ =>
			$.evolve({admission: Option.filter($.model.admission, Struct.get('pending')), endFailed: Option.none()}),
		DismissReplaceKey: $ =>
			$.model.keyBusy
				? $.model
				: $.evolve({keyDraft: Option.none(), keyError: Option.none(), replacing: Option.none(), revoking: false}),
		EndSession: ($, message) => {
			const other = Option.getOrUndefined(otherSession($.model, message.id))
			const admin = Option.getOrUndefined(adminOf($.model.account))
			if (
				Predicate.isNotUndefined(other) &&
				Predicate.isNotUndefined(admin) &&
				Option.contains($.model.ending, message.id)
			) {
				return $.evolve({
					endFailed: Option.none(),
					endPending: HashSet.add($.model.endPending, message.id),
					ending: Option.none()
				}).run(
					Command.match(Revoke.make({id: message.id, person: other.userId}), {
						onFailure: error => Message.SessionEndFailed({error: error.message, id: message.id, viewer: admin.id}),
						onSuccess: () => Message.SessionEnded({viewer: admin.id})
					})
				)
			}
			return pipe(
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
							...shutFold($.model.route, Fold.cases.Session.make({id: message.id}))
						)
				})
			)
		},
		Highlight: ($, message) => $.evolve({highlight: $.model.highlight === message.model ? '' : message.model}),
		KeyEdited: ($, message) => {
			if ($.model.keyBusy || $.model.revoking) return $.model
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
						Command.match(ReplaceKey.make({secret: input.secret}), keyResult(viewer.id))
					)
			})
		},
		KeySaveFailed: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			return $.evolve({
				keyBusy: false,
				keyError: Option.some(message.error),
				revoking: false,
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
				revoking: false,
				writes: Writes.next($.model.writes, 'success')
			})
		},
		Keys: ($, message) => {
			if (!isMember($.model.account, message.viewer)) return $.model
			return $.evolve({keys: message.result})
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
		Others: ($, message) => {
			if (!Option.exists(adminOf($.model.account), admin => admin.id === message.viewer)) return $.model
			return $.evolve({
				endPending: HashSet.filter(
					$.model.endPending,
					id =>
						isListed($.model.sessions, id) ||
						Option.exists(readValue(message.result), rows => Array.some(rows, row => row.id === id))
				),
				others: message.result
			})
		},
		People: ($, message) => {
			if (!Option.exists(adminOf($.model.account), found => found.id === message.viewer)) return $.model
			return $.evolve({
				asking: Option.filter(target =>
					Option.isSome(
						questionOf(message.result, Option.some(target), shownAnswers($.model.answered, $.model.admission))
					)
				),
				...(Option.isNone($.model.admission) && reconcile($.model.answered, message.result)),
				people: message.result
			}).run(...leaveGone($.model.route, {people: message.result}))
		},
		Pick: $ => Option.match(pickStep($.model), {onNone: () => $.model, onSome: step => $.run(step)}),
		// Another span for the spend: the same page, read again over it.
		PickRange: ($, message) => {
			if (!isHome($.model.route)) return $.model
			return $.run(
				Command.asNoop(
					Router.Replace.make({
						route: GatewayRoute.Home({
							search: {
								...$.model.route.search,
								range: Option.liftPredicate(message.range, found => found !== SPEND_RANGE)
							}
						})
					})
				)
			)
		},
		Requests: ($, message) => {
			if (!isMember($.model.account, message.viewer) || Option.isNone(activitySession($.model))) return $.model
			return $.evolve({requests: message.result})
		},
		RevokeKey: $ => {
			const provider = Option.getOrUndefined($.model.replacing)
			const viewer = Option.getOrUndefined(memberOf($.model.account))
			if (
				$.model.keyBusy ||
				!canReplace($.model) ||
				Predicate.isUndefined(viewer) ||
				Predicate.isUndefined(provider) ||
				!Array.some(keysOf($.model.keys), key => key.provider === provider && key.saved)
			) {
				return $.model
			}
			if (!$.model.revoking) return $.evolve({keyDraft: Option.none(), keyError: Option.none(), revoking: true})
			return $.evolve({keyBusy: true}).run(Command.match(RemoveKey.make({provider}), keyResult(viewer.id)))
		},
		Route: ($, message) => {
			const moved = isHome($.model.route) !== isHome(message.route)
			const next = $.evolve({
				admission: moved ? Option.filter($.model.admission, Struct.get('pending')) : $.model.admission,
				// Answered rows keep their places only on the page they were answered on.
				// The next page reads its rows afresh, but an answer the read has yet to show stays done there too, so it is never offered again.
				...(moved && {
					answered: Array.filter(
						$.model.answered,
						found => !Option.exists(readValue($.model.people), people => Admission.shown(found, people))
					),
					frame: []
				}),
				// A removal asked on one page is not asked over the next.
				asking: moved ? Option.none() : $.model.asking,
				endFailed: moved ? Option.none() : $.model.endFailed,
				...(moved && {ending: Option.none<SessionId>(), requests: AsyncResult.initial()}),
				// Another span reads its spend afresh: the last span's figures never stand under the new one's name.
				highlight: rangeOf($.model.route) === rangeOf(message.route) ? $.model.highlight : '',
				route: message.route,
				usage: rangeOf($.model.route) === rangeOf(message.route) ? $.model.usage : AsyncResult.initial()
			})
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
			return $.evolve({
				endPending: HashSet.filter(
					$.model.endPending,
					id =>
						isListed(message.result, id) ||
						Option.exists(readValue($.model.others), rows => Array.some(rows, row => row.id === id))
				),
				ending: Option.filter(
					id =>
						Option.isSome(endable(message.result, $.model.endPending, id)) || Option.isSome(otherSession($.model, id))
				),
				sessions: message.result
			}).run(...leaveGone($.model.route, {sessions: message.result}))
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
		// A row opens in place, or shuts on a second press: the same page, its address naming the open row.
		Toggle: ($, message) => {
			if (!isHome($.model.route)) return $.model

			return $.run(Command.asNoop(Router.Replace.make({route: toggleRoute($.model.route, message.fold)})))
		},
		Usage: ($, message) => {
			// A figure read over the last span never lands under the new one's name.
			if (
				message.admin !== Option.isSome(adminOf($.model.account)) ||
				!isMember($.model.account, message.viewer) ||
				rangeOf($.model.route) !== message.range
			) {
				return $.model
			}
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
