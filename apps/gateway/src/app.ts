import {Array, Function, Layer, Number, Option, Predicate, Redacted, Result, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observeRead} from '@deslop/runtime/client/shell'
import type {SessionId} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {GatewayReads, GatewayRoute, ReplaceKey, Revoke, isHome, rangeOf, readValue} from './reads.ts'

import {AiProvider, fixedKeyRows} from '#ai-proxy/contract.ts'
import {PASTED_LENGTH, replaceOutcome} from '#ai-proxy/screen.ts'
import type {KeyEntryDraft} from '#ai-proxy/screen.ts'
import {Message, Model, Writes, browsersOf, failureOf, homeOf} from '#home/screen.ts'
import {asked, canRevoke, listed, refusedTitle, replacedKey, revokeQuestion} from '#revokes/screen.ts'
import {SignOut} from '#revokes/shared.ts'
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

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'GatewayScreen',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: GatewayRoute}),
	restore: false
}).make({
	init: $ => ({
		account: AsyncResult.initial(),
		asking: Option.none(),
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
		const rows = fixedKeyRows(Option.getOrElse(readValue(model.keys), Array.empty))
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
						onSome: row => el.on(event, Message.AskRevoke({id: row.id}))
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
			question: Option.map(asked(model), row =>
				revokeQuestion(row, {
					confirm: p.part((el, event: string) => el.on(event, Message.Revoke())),
					dismiss: p.part((el, event: string) => el.on(event, Message.DismissQuestion()))
				})
			),
			range: model.usageRange,
			reads: [model.account, model.keys, model.sessions, model.usage],
			// Asks to sign a browser out, from its own button.
			revoke: p.part((el, event: string, id: SessionId) => el.on(event, Message.AskRevoke({id}))),
			routeMissing: !isHome(model.route),
			rowChoice: p.part(chooseToolbar(SignOut, choice => Message.AskRevoke({id: choice.id}))),
			selection: {back: p.part((el, event: string) => el.on(event, Message.Back()))},
			signInError: isHome(model.route) ? model.route.search.error : Option.none<string>(),
			usage,
			writes: model.writes
		} as const
	},
	subscriptions: $ => {
		const home = isHome($.model.route)
		return [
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
		// The key's dialog closes for the question, so one never stands over the other.
		AskRevoke: ($, message) =>
			pipe(
				listed($.model),
				Array.findFirst(row => row.id === message.id && canRevoke($.model, row)),
				Option.match({
					onNone: () => $.model,
					onSome: row =>
						$.evolve({
							asking: Option.some(row),
							keyDraft: Option.none(),
							keyError: Option.none(),
							replacing: Option.none()
						})
				})
			),
		Back: $ => $.run(inPlace(GatewayRoute.Home({search: {}}))),
		DismissFailure: ($, message) => $.evolve({refused: Array.drop($.model.refused, message.refused)}),
		DismissQuestion: $ => $.evolve({asking: Option.none()}),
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
				keyBusy: false,
				keyDraft: Option.none(),
				keyError: Option.none(),
				keyVersion: Number.increment($.model.keyVersion),
				replacing: Option.none(),
				writes: Writes.next($.model.writes, 'success')
			}),
		Keys: ($, message) => $.evolve({keys: message.result}),
		OpenReplaceKey: ($, message) => {
			if ($.model.keyBusy || !AsyncResult.isSuccess($.model.keys)) return $.model
			return $.evolve({
				keyDraft: Option.none(),
				keyError: Option.none(),
				keyVersion: Number.increment($.model.keyVersion),
				replacing: Option.some(message.provider)
			})
		},
		// Another span for the spend: the same page, read again over it.
		PickRange: ($, message) => {
			if (!isHome($.model.route)) return $.model
			const range = Option.liftPredicate(message.range, found => found !== SPEND_RANGE)
			return $.run(inPlace(GatewayRoute.Home({search: {range}})))
		},
		// The row stays until the live list drops it.
		Revoke: $ =>
			Option.match(asked($.model), {
				onNone: () => $.evolve({asking: Option.none()}),
				onSome: row =>
					$.evolve({asking: Option.none()}).run(
						Command.match(Revoke.make({row}), {
							onFailure: error => Message.RevokeFailed({row, text: error.message}),
							onSuccess: () => Message.Revoked()
						})
					)
			}),
		RevokeFailed: ($, message) =>
			$.evolve({
				refused: Array.append($.model.refused, {text: message.text, title: refusedTitle(message.row)}),
				writes: Writes.next($.model.writes, 'error')
			}),
		Revoked: $ => $.evolve({writes: Writes.next($.model.writes, 'success')}),
		Route: ($, message) => {
			const next = $.evolve({
				highlight: rangeOf($.model.route) === rangeOf(message.route) ? $.model.highlight : '',
				route: message.route
			})
			return isHome($.model.route) === isHome(message.route) ? next : next.viewTransition(['design-layout'])
		},
		Sessions: ($, message) => $.evolve({sessions: message.result}),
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
