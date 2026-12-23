import {
	Array,
	Effect,
	Function,
	Layer,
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

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {
	NO_DELETIONS,
	OPEN_SETTLES,
	deleteAnswered,
	deleteRow,
	isDeleting,
	offeredUndo,
	openSettled,
	undoAnswered,
	undoDelete,
	undoExpired
} from '@deslop/components/undo'
import type {UndoOptions} from '@deslop/components/undo'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {undoEnding} from '@deslop/runtime/client/deletes'
import {observeRead} from '@deslop/runtime/client/shell'
import type {SessionId} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {GatewayReads, GatewayRoute, ReplaceKey, Revoke, isHome, rangeOf} from './reads.ts'

import {AiProvider, fixedKeyRows} from '#ai-proxy/contract.ts'
import {PASTED_LENGTH, replaceOutcome} from '#ai-proxy/screen.ts'
import type {KeyEntryDraft} from '#ai-proxy/screen.ts'
import {Message, Model, Writes, browsersOf, failureOf, homeOf} from '#home/screen.ts'
import {
	canRevoke,
	listed,
	refusedTitle,
	replaced,
	replacedKey,
	revokedText,
	settled,
	shown,
	withoutFailed
} from '#revokes/screen.ts'
import {SignOut} from '#revokes/shared.ts'
import type {Revocable} from '#revokes/shared.ts'
import {SPEND_RANGE, SpendRange} from '#usage/contract.ts'
import {usageShown} from '#usage/screen.ts'
import {flowOf} from '#usage/shared.ts'

function readKeyEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: KeyEntryDraft) => Message) {
	return (payload: unknown) => Option.getOrUndefined(Option.map(text(payload), value => message(Redacted.make(value))))
}

// Another page in place of this one, never a step back.
function inPlace(route: GatewayRoute) {
	return Command.asNoop(Router.Replace.make({route}))
}

type Step = Component.Step<Model, Message, never>

function send(asked: {readonly attempt: number; readonly row: Revocable; readonly undo: boolean}) {
	return Command.map(Revoke.make(asked), failure =>
		asked.undo
			? Message.Restored({attempt: asked.attempt, failure})
			: Message.Revoked({attempt: asked.attempt, failure, row: asked.row})
	)
}

// Takes a key or a browser away at the tap and offers Undo. The server ends it at once and keeps it only a moment. The row that moves up counts as opened in its place, so a double press takes one, never two, while any other row can go at once; none moves up when the last one goes.
function revoke($: Step, id: string) {
	const rows = shown($.model).rows
	return Option.match(
		Option.all({
			gone: deleteRow($.model.deletions, {
				id,
				open: Option.liftPredicate(id, () => !Option.exists(Array.last(rows), last => last.id === id)),
				rows
			}),
			row: Array.findFirst(rows, row => row.id === id && canRevoke($.model, row))
		}),
		{
			onNone: () => $.model,
			onSome: found =>
				$.evolve({deletions: found.gone.deletions}).run(
					send({attempt: found.gone.attempt, row: found.row, undo: false})
				)
		}
	)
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
		deletions: NO_DELETIONS,
		highlight: '',
		keyBusy: false,
		keyDraft: Option.none(),
		keyError: Option.none(),
		keyVersion: 0,
		keys: AsyncResult.initial(),
		refused: [],
		replacing: Option.none(),
		route: $.props.route,
		sessions: AsyncResult.initial(),
		usage: AsyncResult.initial(),
		usageRange: rangeOf($.props.route),
		writes: Writes.make({count: 0, feedback: 'success'})
	}),
	parts: (p, model) => {
		const picked = rangeOf(model.route)
		const rows = fixedKeyRows(shown(model).keys)
		const usage = usageShown(model.usage, model.usageRange)
		return {
			browsers: browsersOf(model, p.props.now),
			choose: p.part(
				chooseToolbar(Schema.Literal('submit-key'), () =>
					Option.getOrUndefined(Option.map(model.keyDraft, entry => Message.KeyEdited({entry, submit: true})))
				)
			),
			failure: failureOf(model.refused),
			failureDismiss: p.part((el, event: string) =>
				el.on(event, Message.DismissFailure({refused: model.refused.length}))
			),
			flow: flowOf(usage, rows, model.usageRange, model.highlight),
			highlight: p.part(chooseToolbar(Schema.String, choice => Message.Highlight({model: choice.id}))),
			home: homeOf(model),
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
				rows,
				submit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readKeyEntry(text, entry => Message.KeyEdited({entry, submit: true}))
					)
				),
				version: String.String(model.keyVersion),
				writable: AsyncResult.isSuccess(model.keys)
			},
			manage: p.part(chooseToolbar(AiProvider, choice => Message.OpenReplaceKey({provider: choice.id}))),
			// The iPhone's rows and sidebar lead nowhere.
			openNothing: p.part((el, _event: string) => el),
			// Another span's spend is on its way; the last one's stays until it lands.
			pending: model.usageRange !== picked,
			pickRange: p.part(chooseToolbar(SpendRange, choice => Message.PickRange({range: choice.id}))),
			pickSpan: p.part((el, event: string, span: SpendRange) => el.on(event, Message.PickRange({range: span}))),
			picked,
			range: model.usageRange,
			reads: [model.account, model.keys, model.sessions, model.usage],
			// Signs a browser out, from its own button.
			revoke: p.part((el, event: string, id: SessionId) => el.on(event, Message.Revoke({id}))),
			// A revoke or its Undo still on its way, which signing out waits for.
			revoking: isDeleting(model.deletions),
			routeMissing: !isHome(model.route),
			rowChoice: p.part(chooseToolbar(SignOut, choice => Message.Revoke({id: choice.id}))),
			selection: {back: p.part((el, event: string) => el.on(event, Message.Back()))},
			signInError: isHome(model.route) ? model.route.search.error : Option.none<string>(),
			undo: Option.map(
				offeredUndo(model.deletions),
				offer =>
					({
						attempt: offer.attempt,
						text: revokedText(Array.map(offer.items, Struct.get('row'))),
						undo: p.part((el, event: string) => el.on(event, Message.Undo({attempt: offer.attempt})))
					}) satisfies UndoOptions
			),
			usage,
			writes: model.writes
		} as const
	},
	subscriptions: $ => {
		const home = isHome($.model.route)
		return [
			...undoEnding($.model.deletions, attempt => Message.UndoExpired({attempt})),
			...Array.map(Option.toArray($.model.deletions.settling), moved =>
				Subscription.make('settled', moved, () =>
					Stream.fromEffect(Effect.delay(Effect.succeed(Message.OpenSettled()), OPEN_SETTLES))
				)
			),
			Router.subscription(GatewayRoute, $.model.route, route => Message.Route({route})),
			home &&
				Subscription.make(
					'account',
					observeRead(
						GatewayReads.useSync(reads => reads.account),
						result => Message.Account({result})
					)
				),
			home &&
				Subscription.make(
					'keys',
					observeRead(
						GatewayReads.useSync(reads => reads.keys),
						result => Message.Keys({result})
					)
				),
			home &&
				Subscription.make(
					'sessions',
					observeRead(
						GatewayReads.useSync(reads => reads.sessions),
						result => Message.Sessions({result})
					)
				),
			home &&
				Subscription.make('usage', rangeOf($.model.route), range =>
					observeRead(
						GatewayReads.useSync(reads => reads.usage(range)),
						result => Message.Usage({range, result})
					)
				)
		]
	},
	update: {
		Account: ($, message) => $.evolve({account: message.result}),
		Back: $ => $.run(inPlace(GatewayRoute.Home({search: {}}))),
		DismissFailure: ($, message) => $.evolve({refused: Array.drop($.model.refused, message.refused)}),
		DismissReplaceKey: $ =>
			$.model.keyBusy
				? $.model
				: $.evolve({keyDraft: Option.none(), keyError: Option.none(), replacing: Option.none()}),
		Highlight: ($, message) => $.evolve({highlight: $.model.highlight === message.model ? '' : message.model}),
		KeyEdited: ($, message) => {
			const provider = Option.getOrUndefined($.model.replacing)
			if ($.model.keyBusy || Predicate.isUndefined(provider) || !AsyncResult.isSuccess($.model.keys)) return $.model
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
							onFailure: error => Message.KeySaveFailed({error: error.message}),
							onSuccess: () => Message.KeySaved()
						})
					)
			})
		},
		KeySaveFailed: ($, message) =>
			$.evolve({keyBusy: false, keyError: Option.some(message.error), writes: Writes.next($.model.writes, 'error')}),
		KeySaved: $ =>
			$.evolve({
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
			}),
		Keys: ($, message) => $.set(settled($.model, {...$.model, keys: message.result})),
		OpenReplaceKey: ($, message) => {
			if ($.model.keyBusy || !AsyncResult.isSuccess($.model.keys)) return $.model
			return $.evolve({
				keyDraft: Option.none(),
				keyError: Option.none(),
				keyVersion: Number.increment($.model.keyVersion),
				replacing: Option.some(message.provider)
			})
		},
		OpenSettled: $ => $.evolve({deletions: openSettled($.model.deletions)}),
		// Another span for the spend: the same page, read again over it.
		PickRange: ($, message) => {
			if (!isHome($.model.route)) return $.model
			const range = Option.liftPredicate(message.range, found => found !== SPEND_RANGE)
			return $.run(inPlace(GatewayRoute.Home({search: {range}})))
		},
		Restored: ($, message) => {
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
			return $.evolve({
				deletions: answer.deletions,
				refused: [
					...$.model.refused,
					...pipe(
						message.failure,
						// Once the list shows it back, a lost answer tells nothing new.
						Option.filter(() => answer.failed),
						Option.map(failure => ({text: failure.text, title: 'Couldn’t undo'})),
						Option.toArray
					)
				],
				writes: Writes.next($.model.writes, answer.failed ? 'error' : 'success')
			})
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
			const failure = Option.getOrUndefined(message.failure)
			// Once the list says it is gone, a lost answer tells nothing new.
			const landed = Array.some(
				$.model.deletions.items,
				item => item.attempt === message.attempt && item.stage === 'deleting' && item.missing
			)
			if (Predicate.isUndefined(failure) || landed) {
				return $.evolve({
					deletions: deleteAnswered($.model.deletions, {attempt: message.attempt, failure: Option.none()}).deletions,
					writes: Writes.next($.model.writes, 'success')
				})
			}
			// Its Undo is next in turn, and says itself how that ends.
			if (Array.some($.model.deletions.items, item => item.attempt === message.attempt && item.stage === 'restoring')) {
				return $.model
			}
			return $.evolve({
				deletions: withoutFailed($.model.deletions, message.attempt),
				refused: Array.append($.model.refused, {text: failure.text, title: refusedTitle(message.row)}),
				writes: Writes.next($.model.writes, 'error')
			})
		},
		Route: ($, message) => {
			const next = $.evolve({
				highlight: rangeOf($.model.route) === rangeOf(message.route) ? $.model.highlight : '',
				route: message.route
			})
			return isHome($.model.route) === isHome(message.route) ? next : next.viewTransition(['design-layout'])
		},
		Sessions: ($, message) => $.set(settled($.model, {...$.model, sessions: message.result})),
		Undo: ($, message) =>
			pipe(
				undoDelete($.model.deletions, message.attempt),
				Option.map(undone =>
					$.evolve({deletions: undone.deletions}).run(...Array.map(undone.undone, item => send({...item, undo: true})))
				),
				Option.getOrElse(() => $.model)
			),
		UndoExpired: ($, message) => $.evolve({deletions: undoExpired($.model.deletions, message.attempt)}),
		Usage: ($, message) => {
			if (
				message.range !== rangeOf($.model.route) ||
				// The last figures stay, under their own span, until the ones picked arrive or fail.
				(AsyncResult.isInitial(message.result) && !AsyncResult.isInitial($.model.usage))
			) {
				return $.model
			}
			return $.evolve({usage: message.result, usageRange: message.range})
		}
	}
})

export type ShellScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const App = shellApp({
	every: '1 minute',
	name: 'Gateway',
	props: Schema.Struct({route: GatewayRoute}),
	screen: Screen,
	workspace: Layer.empty
})
