import {
	Array,
	Effect,
	Function,
	Number,
	Option,
	Predicate,
	Redacted,
	Result,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {
	NO_DELETIONS,
	OPEN_SETTLES,
	UNDO_SHOWN,
	deleteAnswered,
	deleteRow,
	isDeleting,
	offeredUndo,
	undoAnswered,
	undoDelete,
	undoEnds,
	undoExpired
} from '@deslop/components/undo'
import type {UndoOptions} from '@deslop/components/undo'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {Refresh, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'
import type {AskedAct} from '@deslop/runtime/shared/identity'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	GatewayReads,
	GatewayRoute,
	ReplaceKey,
	Revoke,
	StartSignIn,
	UsageAsked,
	isHome,
	navigation,
	rangeOf,
	readValue
} from './reads.ts'
import type {RevokeFailure} from './reads.ts'

import {AiProvider, fixedKeyRows} from '#ai-proxy/contract.ts'
import {PASTED_LENGTH, replaceOutcome} from '#ai-proxy/screen.ts'
import type {KeyEntryDraft} from '#ai-proxy/screen.ts'
import {EVERYONE, chosenPerson, homeOf, leaveGone, linkedRequest, personRoute, seatsOf} from '#home/screen.ts'
import {
	Message,
	Model,
	Writes,
	accessState,
	actOn,
	adminOf,
	answerOf,
	answeringAdmin,
	failureOf,
	isMember,
	isViewer,
	memberOf,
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
	shownAnswers,
	peopleGroups,
	peopleOf,
	problem,
	hasStood,
	questionOf,
	requestsOf
} from '#people/screen.ts'
import type {Actable, PersonRow} from '#people/screen.ts'
import {
	asListed,
	canRevoke,
	forgotten,
	listed,
	refusedTitle,
	replaced,
	replacedKey,
	revokedText,
	settled,
	shown
} from '#revokes/screen.ts'
import {Revocable, SignOut} from '#revokes/shared.ts'
import {SPEND_RANGE, SpendRange} from '#usage/contract.ts'
import {SpendScope, isSameScope, usageShown} from '#usage/screen.ts'
import {flowOf} from '#usage/shared.ts'

function readKeyEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: KeyEntryDraft) => Message) {
	return (payload: unknown) => Option.getOrUndefined(Option.map(text(payload), value => message(Redacted.make(value))))
}

export type KeyToolbarChoice = typeof KeyToolbarChoice.Type
export const KeyToolbarChoice = Schema.Union([Answer, Schema.Literal('submit-key')])

// What a row offers, by its id: an answer to a request, or signing a browser out.
export type RowChoice = typeof RowChoice.Type
export const RowChoice = Schema.Union([Answer, SignOut])

// A write and its fresh directory read may arrive in either order. Release
// answered rows as soon as both have arrived, even without leaving Gateway.
function reconcile(answers: readonly AdmissionTarget[], people: Model['people']) {
	const answered = Array.filter(
		answers,
		found => !Option.exists(readValue(people), rows => Admission.shown(found, rows))
	)
	return {answered, ...(Array.isReadonlyArrayEmpty(answered) && {frame: []})}
}

// Another page in place of this one, never a step back.
function inPlace(route: GatewayRoute) {
	return Command.asNoop(Router.Replace.make({route}))
}

// The same page with some of its choices changed.
function searched($: Step, changes: Partial<Extract<GatewayRoute, {_tag: 'Home'}>['search']>) {
	if (!isHome($.model.route)) return $.model
	return $.run(inPlace(GatewayRoute.Home({search: {...$.model.route.search, ...changes}})))
}

function canReplace(model: Model) {
	return (
		AsyncResult.isSuccess(model.account) && Option.isSome(memberOf(model.account)) && AsyncResult.isSuccess(model.keys)
	)
}

type Step = Component.Step<Model, Message, never>

function send(viewer: UserId, asked: {readonly attempt: number; readonly row: Revocable; readonly undo: boolean}) {
	const own = Revocable.isAnyOf(['Key'])(asked.row) || asked.row.session.person === viewer
	return Command.map(Revoke.make({attempt: asked.attempt, own, row: asked.row, undo: asked.undo}), failure =>
		(asked.undo ? Message.Restored : Message.Revoked)({attempt: asked.attempt, failure, viewer})
	)
}

// Takes a key or a browser away at the tap and offers Undo. The server ends it at once and keeps it only a moment.
function revoke($: Step, id: string) {
	const rows = shown($.model).rows
	return Option.match(
		Option.all({
			gone: deleteRow($.model.deletions, {id, open: Option.none(), rows}),
			row: Array.findFirst(rows, row => row.id === id && canRevoke($.model, row)),
			viewer: memberOf($.model.account)
		}),
		{
			onNone: () => $.model,
			onSome: found =>
				$.evolve({deletions: found.gone.deletions, refused: Option.none()}).run(
					send(found.viewer.id, {attempt: found.gone.attempt, row: found.row, undo: false})
				)
		}
	)
}

// How a revoke or its Undo ended: its haptic, and why when the server refused.
function ended(
	model: Model,
	title: string,
	answer: Pick<Model, 'deletions'> & {readonly failed: boolean},
	failure: Option.Option<RevokeFailure>
) {
	return {
		deletions: answer.deletions,
		refused: pipe(
			failure,
			// Once the list shows it landed, a lost answer tells nothing new.
			Option.filter(() => answer.failed),
			Option.map(found => ({text: found.text, title})),
			Option.orElse(() => model.refused)
		),
		writes: Writes.next(model.writes, answer.failed ? 'error' : 'success')
	}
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
		deletions: NO_DELETIONS,
		devices: AsyncResult.initial(),
		frame: [],
		highlight: '',
		keyBusy: false,
		keyDraft: Option.none(),
		keyError: Option.none(),
		keyVersion: 0,
		keys: AsyncResult.initial(),
		others: AsyncResult.initial(),
		people: AsyncResult.initial(),
		refused: Option.none(),
		replacing: Option.none(),
		route: $.props.route,
		sessions: AsyncResult.initial(),
		signInError: Option.none(),
		standing: [],
		usage: AsyncResult.initial(),
		usageScope: SpendScope.make({person: Option.none(), range: rangeOf($.props.route)}),
		writes: Writes.make({count: 0, feedback: 'success'})
	}),
	parts: (p, model) => {
		const viewer = signed(model.account)

		const choose = p.part(
			chooseToolbar(KeyToolbarChoice, choice => {
				if (choice.id === 'submit-key') {
					return Option.getOrUndefined(Option.map(model.keyDraft, entry => Message.KeyEdited({entry, submit: true})))
				}
				return Message.Answer({answer: choice.id})
			})
		)
		const picked = SpendScope.make({person: chosenPerson(model), range: rangeOf(model.route)})
		const range = model.usageScope.range
		const keyRows = fixedKeyRows(shown(model).keys)
		const answered = {
			answering: pipe(model.admission, Option.filter(Struct.get('pending')), Option.map(Struct.get('id'))),
			choose,
			failure: failureOf(model),
			failureDismiss: p.part((el, event: string) => el.on(event, Message.DismissFailure())),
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
				revocable: !model.keyBusy && Option.isSome(replacedKey(model)),
				revoke: p.part((el, event: string) =>
					Option.match(replacedKey(model), {
						onNone: () => el,
						onSome: row => el.on(event, Message.RevokeKey({id: row.id}))
					})
				),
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
			openPerson: p.part((el, event: string, id: UserId) => el.on(event, Message.Pick({person: Option.some(id)}))),
			openRequest: p.part((el, event: string, person: Actable) =>
				el.on(event, Message.OpenRequest(Struct.pick(person, ['id', 'requestedAt'])))
			),
			// Another span's or person's spend is on its way; the last one's stays until it lands.
			pending: !isSameScope(model.usageScope, picked),
			pick: p.part(
				chooseRow<Message>({
					open: id =>
						Option.map(Schema.decodeOption(UserId)(id), person =>
							Message.Pick({person: Option.liftPredicate(person, found => found !== EVERYONE)})
						)
				})
			),
			pickRange: p.part(chooseToolbar(SpendRange, choice => Message.PickRange({range: choice.id}))),
			pickSpan: p.part((el, event: string, span: SpendRange) => el.on(event, Message.PickRange({range: span}))),

			picked,
			range,
			reads: [],
			routeMissing: false,
			rowChoice: p.part(
				chooseToolbar(RowChoice, choice =>
					choice.id.act === 'sign-out' ? Message.Revoke({id: choice.id.id}) : Message.Answer({answer: choice.id})
				)
			),
			showEveryone: p.part((el, event: string) => el.on(event, Message.Pick({person: Option.none()}))),
			signedIn: signedIn({account: viewer, saved: false}),
			usage: usageShown(model.usage, range),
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
		const home = homeOf(model, viewer)
		function listedWith(people: readonly PersonRow[]) {
			const groups = peopleGroups(people)
			const ownId = Option.map(viewer, Struct.get('id'))
			const seated = seatsOf(model, groups.members, viewer, p.props.now)
			function nameOf(id: UserId) {
				return pipe(
					seated,
					Array.findFirst(person => person.id === id),
					Option.map(Struct.get('name'))
				)
			}
			return {
				...answered,
				flow: flowOf(
					answered.usage,
					Option.match(model.usageScope.person, {
						onNone: () => Option.some(keyRows),
						onSome: id => (Option.contains(ownId, id) ? Option.some(keyRows) : Option.none())
					}),
					range,
					model.highlight
				),
				home,
				linked: linkedRequest(model),
				// Everyone with access, each with what they are signed in on.
				people: seated,
				// The person opened; everyone, or a member's own page, when none.
				person: Option.flatMap(picked.person, id => Array.findFirst(seated, person => person.id === id)),
				// Keep the row under the finger while a decision is in flight. Move it once the directory confirms the change.
				requests: Array.filter(
					groups.waiting,
					person => Option.isNone(person.answered) || Option.contains(answered.answering, person.id)
				),
				// A revoke or its Undo still on its way, which signing out waits for.
				revoking: isDeleting(model.deletions),
				// Whom the figures on screen are of.
				spender: pipe(
					model.usageScope.person,
					Option.flatMap(nameOf),
					Option.orElse(() =>
						pipe(
							viewer,
							Option.filter(found => found.role !== 'Admin'),
							Option.map(Struct.get('name'))
						)
					),
					Option.getOrElse(Function.constant(EVERYONE))
				),
				undo: Option.map(
					offeredUndo(model.deletions),
					item =>
						({
							attempt: item.attempt,
							text: revokedText(item.row, person => (Option.contains(ownId, person) ? Option.none() : nameOf(person))),
							undo: p.part((el, event: string) => el.on(event, Message.Undo({attempt: item.attempt})))
						}) satisfies UndoOptions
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
				if (member.role !== 'Admin') return {...listedWith([]), kind: 'own'} as const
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
		const requests = requestsOf($.model)
		const home = isHome($.model.route)
		const member = memberOf($.model.account)
		const person = chosenPerson($.model)
		const range = rangeOf($.model.route)
		return [
			...Array.map(Option.toArray(undoEnds($.model.deletions)), ends =>
				Subscription.make('undo', ends, attempt =>
					Stream.fromEffect(Effect.delay(Effect.succeed(Message.UndoExpired({attempt})), UNDO_SHOWN))
				)
			),
			!Array.makeEquivalence((one: UserId, other: UserId) => one === other)(requests, $.model.standing) &&
				Subscription.make('standing', requests, stood =>
					Stream.fromEffect(Effect.delay(Effect.succeed(Message.Stood({requests: stood})), OPEN_SETTLES))
				),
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
			home &&
				pipe(
					member,
					Option.map(found =>
						Subscription.make(
							'usage',
							`${found.id} ${found.role} ${range} ${Option.getOrElse(person, Function.constant(''))}`,
							() =>
								observeRead(
									GatewayReads.useSync(reads =>
										reads.usage(UsageAsked.make({person, range, role: found.role, viewer: found.id}))
									),
									result =>
										Message.Usage({
											admin: found.role === 'Admin',
											result,
											scope: SpendScope.make({person, range}),
											viewer: found.id
										})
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
				deletions: forgotten($.model),
				devices: AsyncResult.initial(),
				frame: [],
				highlight: '',
				keyBusy: false,
				keyDraft: Option.none(),
				keyError: Option.none(),
				keys: sameSessionOwner(previous, next) ? $.model.keys : AsyncResult.initial(),
				others: AsyncResult.initial(),
				people: AsyncResult.initial(),
				refused: Option.none(),
				replacing: Option.none(),
				sessions: sameSessionOwner(previous, next) ? $.model.sessions : AsyncResult.initial(),
				signInError: Option.none(),
				standing: [],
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
						Array.map(Option.toArray($.model.admission), found =>
							AdmissionTarget.make(Struct.pick(found, ['act', 'at', 'id']))
						)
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
					if (found.target.act === 'remove') {
						return $.evolve({
							asking: Option.some(Asking.make({act: 'remove', at: found.target.at, id: found.target.id}))
						})
					}
					// Another took this place a moment ago: the tap was meant for that one.
					if (!hasStood($.model, found.target.id)) return $.model
					// Keep the row under the finger while the answer is being saved.
					const answered = $.evolve({
						admission: Option.some(Admission.sent(found.target)),
						frame: frameOf($.model)
					}).run(actOn(found.admin.id, found.target))
					// Answered here, the link's request is done with, so nothing then says that somebody else answered it.
					if (!isHome($.model.route) || !Option.contains($.model.route.search.request, found.target.id)) return answered
					return answered.run(inPlace(personRoute($.model.route, $.model.route.search.person)))
				}
			}),
		Back: $ => $.run(inPlace(GatewayRoute.Home({search: {}}))),
		CancelAsk: $ => $.evolve({asking: Option.none()}),
		Confirm: ($, message) =>
			Option.match(
				// Only the question still on screen, about the very membership it was asked for.
				pipe(
					$.model.asking,
					Option.filter(asked => asked.id === message.id && asked.act === message.act),
					Option.flatMap(asked => answerOf($.model, asked))
				),
				{
					onNone: () => $.evolve({asking: Option.none()}),
					onSome: found =>
						$.evolve({
							admission: Option.some(Admission.sent(found.target)),
							asking: Option.none(),
							frame: frameOf($.model)
						}).run(actOn(found.admin.id, found.target), ...leaveGone($.model, Option.some(found.target.id)))
				}
			),
		Devices: ($, message) =>
			Option.exists(adminOf($.model.account), admin => admin.id === message.viewer)
				? $.evolve({devices: message.result}).run(...leaveGone({...$.model, devices: message.result}))
				: $.model,
		DismissFailure: $ =>
			$.evolve({admission: Option.filter($.model.admission, Struct.get('pending')), refused: Option.none()}),
		DismissReplaceKey: $ =>
			$.model.keyBusy
				? $.model
				: $.evolve({keyDraft: Option.none(), keyError: Option.none(), replacing: Option.none()}),
		Highlight: ($, message) => $.evolve({highlight: $.model.highlight === message.model ? '' : message.model}),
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
				deletions: Option.match($.model.replacing, {
					onNone: () => $.model.deletions,
					onSome: provider => replaced($.model, provider)
				}),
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
			return $.set(settled({...$.model, keys: message.result}))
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
		OpenRequest: ($, message) => searched($, {request: Option.some(message.id), requested: message.requestedAt}),
		Others: ($, message) => {
			if (!Option.exists(adminOf($.model.account), admin => admin.id === message.viewer)) return $.model
			return $.set(settled({...$.model, others: message.result}))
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
			}).run(...leaveGone({...$.model, people: message.result}))
		},
		Pick: ($, message) => {
			if (!isHome($.model.route)) return $.model
			return $.run(inPlace(personRoute($.model.route, message.person)))
		},
		// Another span for the spend: the same page, read again over it.
		PickRange: ($, message) =>
			searched($, {range: Option.liftPredicate(message.range, found => found !== SPEND_RANGE)}),
		Restored: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			const answer = undoAnswered($.model.deletions, {
				attempt: message.attempt,
				// Offered again only once the list has shown the revoke landed; until then the list alone says what is left of it.
				failure: Option.map(message.failure, failure =>
					Array.some($.model.deletions.items, item => item.attempt === message.attempt && item.missing)
						? failure.kind
						: 'refused'
				),
				listed: listed($.model)
			})
			return $.evolve(ended($.model, 'Couldn’t undo', answer, message.failure))
		},
		Revoke: ($, message) => revoke($, message.id),
		RevokeKey: ($, message) =>
			pipe(
				replacedKey($.model),
				Option.filter(row => row.id === message.id && !$.model.keyBusy),
				Option.match({
					onNone: () => $.model,
					onSome: row =>
						revoke($.evolve({keyDraft: Option.none(), keyError: Option.none(), replacing: Option.none()}), row.id)
				})
			),
		Revoked: ($, message) => {
			if (!isViewer($.model.account, message.viewer)) return $.model
			// A failed revoke puts its row back and always says so: a list that lacks the row may be telling of an earlier one.
			const answer = deleteAnswered(
				Option.isSome(message.failure) ? asListed($.model.deletions, message.attempt) : $.model.deletions,
				{attempt: message.attempt, failure: Option.map(message.failure, Struct.get('kind'))}
			)
			const title = pipe(
				$.model.deletions.items,
				Array.findFirst(item => item.attempt === message.attempt),
				Option.match({onNone: Function.constant('Couldn’t revoke'), onSome: item => refusedTitle(item.row)})
			)
			return $.evolve(ended($.model, title, answer, message.failure))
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
				highlight: rangeOf($.model.route) === rangeOf(message.route) ? $.model.highlight : '',
				route: message.route
			})
			if (moved) return next.viewTransition(['design-layout'])
			return next
		},
		Sessions: ($, message) => {
			if (!isMember($.model.account, message.viewer)) return $.model
			return $.set(settled({...$.model, sessions: message.result}))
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
		Stood: ($, message) => $.evolve({standing: message.requests}),
		Undo: ($, message) =>
			Option.match(
				Option.all({undone: undoDelete($.model.deletions, message.attempt), viewer: memberOf($.model.account)}),
				{
					onNone: () => $.model,
					onSome: found =>
						$.evolve({deletions: found.undone.deletions}).run(
							send(found.viewer.id, {attempt: found.undone.attempt, row: found.undone.row, undo: true})
						)
				}
			),
		UndoExpired: ($, message) =>
			$.set(settled({...$.model, deletions: undoExpired($.model.deletions, message.attempt)})),
		Usage: ($, message) => {
			if (
				message.admin !== Option.isSome(adminOf($.model.account)) ||
				!isMember($.model.account, message.viewer) ||
				!isSameScope(message.scope, SpendScope.make({person: chosenPerson($.model), range: rangeOf($.model.route)})) ||
				// The last figures stay, under their own name and span, until the ones picked arrive or fail.
				(AsyncResult.isInitial(message.result) && !AsyncResult.isInitial($.model.usage))
			) {
				return $.model
			}
			return $.evolve({usage: message.result, usageScope: message.scope})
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
