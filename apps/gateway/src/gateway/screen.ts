import {Dismiss} from '@effect/ui-native/kit/Keyboard'

import {Array, Boolean, Effect, Function, Option, Predicate, Redacted, Result, Schema, String, pipe} from 'effect'

import {Url} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {Absent, PaletteAction} from '@deslop/components/model'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {
	Action,
	Copy,
	Entry,
	Execute,
	GatewayReadFailure,
	GatewayRoute,
	completeConnect,
	homeRoute,
	navigation,
	periodOf,
	selectedProvider
} from '#reads'

import {AiKeyUsageRequest, AiKeyUsageWindow} from '#ai-metering/contract.ts'
import {aiMeteringFields, aiMeteringMessages} from '#ai-metering/screen.ts'
import {AiKeySecret, AiProvider} from '#ai-proxy/contract.ts'
import {aiProxyFields, aiProxyMessages} from '#ai-proxy/screen.ts'
import {ServerId} from '#connections/contract.ts'
import {connectionsFields, connectionsMessages} from '#connections/screen.ts'
import {ConnectReturn} from '#grants/contract.ts'

const ACTION_NAMES = ['AddServer', 'Connect', 'SaveBudget', 'SaveKey'] as const

export const ADD_LABEL = 'MCP server URL or provider key'
export const ADD_PLACEHOLDER = 'Key or server URL'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return payload.value
	return undefined
}

export type DirectoryPane = typeof DirectoryPane.Type
export const DirectoryPane = Schema.TaggedUnion({Key: {provider: AiProvider}, Server: {id: ServerId}})

const KeyUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiKeyUsageWindow})

const directoryFields = {
	entryDraft: Schema.UndefinedOr(Entry),
	entryFocused: Schema.Boolean,
	keyUsage: KeyUsageRead,
	ledgerOpen: Schema.Boolean
}

const directoryMessages = {
	DirectoryBack: {},
	DirectoryOpened: {pane: DirectoryPane},
	EntryEdited: {entry: Entry},
	EntryFocused: {focused: Schema.Boolean},
	KeyUsage: {...AiKeyUsageRequest.fields, result: KeyUsageRead},
	LedgerClosed: {}
}

export function paneId(pane: DirectoryPane) {
	return DirectoryPane.match(pane, {Key: item => `key:${item.provider}`, Server: item => `server:${item.id}`})
}

// The keys and servers as the places the directory opens, each with its row: the list's rows and its command palette are drawn from them.
export function entriesOf<
	Key extends {readonly item: {readonly title: string}; readonly provider: AiProvider},
	Server extends {readonly id: ServerId; readonly item: {readonly title: string}}
>(
	rows: {readonly keys: readonly Key[] | Absent; readonly servers: readonly Server[] | Absent},
	open: View.Part<string, [event: string, pane: DirectoryPane]>
) {
	function location(pane: DirectoryPane, label: string) {
		return {id: paneId(pane), label, press: (el, event) => open(el, event, pane)} satisfies PaletteAction
	}
	return {
		keys: Array.map(rows.keys ?? [], row => ({
			entry: location(DirectoryPane.cases.Key.make({provider: row.provider}), row.item.title),
			row
		})),
		servers: Array.map(rows.servers ?? [], row => ({
			entry: location(DirectoryPane.cases.Server.make({id: row.id}), row.item.title),
			row
		}))
	}
}

export function paneOf(route: GatewayRoute) {
	if (!GatewayRoute.isAnyOf(['Home'])(route)) return undefined
	if (route.search.server !== undefined) return DirectoryPane.cases.Server.make({id: route.search.server})
	const provider = selectedProvider(route)
	if (provider !== undefined) return DirectoryPane.cases.Key.make({provider})
	return undefined
}

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

// The screen's model and messages: each feature's part, and the page's own. The shell owns the clock and the redirect to sign in.
export type Model = typeof Model.Type
const Model = Schema.Struct({
	...aiMeteringFields,
	...aiProxyFields,
	...connectionsFields,
	...directoryFields,
	account: AccountRead,
	busy: Schema.Boolean,
	connectFeedback: Schema.UndefinedOr(
		Schema.Struct({id: ServerId, outcome: Schema.Literals(['cancelled', 'connected', 'connecting', 'failed'])})
	),
	copyFeedback: Schema.UndefinedOr(Schema.String),
	copyVersion: Schema.Int,
	fieldError: Schema.UndefinedOr(Schema.String),
	fieldVersion: Schema.Int,
	route: GatewayRoute,
	savedSignOut: Schema.optionalKey(Schema.Boolean)
})

export const Message = UiSchema.TaggedEnum({
	...aiMeteringMessages,
	...aiProxyMessages,
	...connectionsMessages,
	...directoryMessages,
	Account: {result: AccountRead},
	ActionFailed: {action: Schema.Literals(ACTION_NAMES), error: Schema.String},
	ActionFinished: {action: Schema.Literals(ACTION_NAMES), result: Schema.UndefinedOr(ConnectReturn)},
	Back: {},
	Chosen: {id: Schema.String},
	ConsumeConnectReturn: {},
	CopyFeedback: {text: Schema.String},
	CopyFeedbackExpired: {version: Schema.Int},
	Route: {route: GatewayRoute},
	SavedSignOut: {value: Schema.Boolean},
	SubmitField: {entry: Entry}
})
export type Message = typeof Message.Type

function runAction(action: Action) {
	return Command.match(Execute.make({action}), {
		onFailure: error => Message.ActionFailed({action: action._tag, error: error.message}),
		onSuccess: result => Message.ActionFinished({action: action._tag, result})
	})
}

export function connectionFeedback(model: Model) {
	return Option.getOrUndefined(
		Option.flatMap(Option.fromUndefinedOr(model.connectFeedback), feedback => {
			if (feedback.outcome !== 'connected') {
				return Option.some({
					id: feedback.id,
					text: {cancelled: 'Connect cancelled', connecting: 'Connecting…', failed: 'Couldn’t connect'}[
						feedback.outcome
					]
				})
			}
			if (!AsyncResult.isSuccess(model.servers) || model.servers.waiting) return Option.none()
			if (
				Array.some(
					model.servers.value,
					server => server.id === feedback.id && server.status === 'Connected' && Option.isNone(server.error)
				)
			) {
				return Option.some({id: feedback.id, text: 'Connected'})
			}
			return Option.none()
		})
	)
}

const ExpireCopyFeedback = Command.make('Gateway/ExpireCopyFeedback', {args: {version: Schema.Int}}, request =>
	Effect.as(Effect.sleep('3 seconds'), Message.CopyFeedbackExpired(request))
)

export const definition = Component.define({
	message: Message,
	model: Model,
	name: 'Gateway',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: GatewayRoute})
})
export const update = definition.update({
	Account: ($, message) => $.evolve({account: message.result}),
	ActionFailed: ($, message) => {
		if (message.action === 'SaveBudget' && $.model.budget !== undefined) {
			return $.evolve({budget: {...$.model.budget, error: message.error}, busy: false})
		}
		if (message.action === 'Connect' && $.model.connectFeedback !== undefined) {
			return $.evolve({busy: false, connectFeedback: {...$.model.connectFeedback, outcome: 'failed'}})
		}
		return $.evolve({busy: false, fieldError: message.error})
	},
	ActionFinished: ($, message) => {
		if (message.action === 'SaveBudget') return $.evolve({budget: undefined, busy: false, choosingBudget: false})
		if (message.action === 'SaveKey') {
			return $.evolve({busy: false, entryDraft: undefined, entryFocused: false, fieldVersion: $.model.fieldVersion + 1})
		}
		const completion = completeConnect(message.result)
		const done = $.evolve({
			...completion.state,
			entryDraft: Boolean.match(message.action === 'AddServer', {
				onFalse: () => $.model.entryDraft,
				onTrue: Function.constUndefined
			}),
			entryFocused: message.action !== 'AddServer' && $.model.entryFocused,
			fieldVersion: Boolean.match(message.action === 'AddServer', {
				onFalse: () => $.model.fieldVersion,
				onTrue: () => $.model.fieldVersion + 1
			})
		})
		if (completion.route === undefined) return done
		return done.run(Command.asNoop(Router.replace(GatewayRoute, completion.route)))
	},
	AiUsage: ($, message) => {
		if (message.period !== periodOf($.model.route)) return $.model
		return $.evolve({aiUsage: message.result})
	},
	Back: $ => $.run(Command.asNoop(Router.replace(GatewayRoute, GatewayRoute.Home({search: {}})))),
	BudgetCancelled: $ => {
		if ($.model.busy) return $.model
		return $.evolve({budget: undefined})
	},
	BudgetChoosing: $ => $.evolve({choosingBudget: !$.model.choosingBudget}),
	BudgetEdited: ($, msg) => {
		if ($.model.budget === undefined || $.model.busy) return $.model
		return $.evolve({budget: {...$.model.budget, amount: msg.amount, error: undefined}})
	},
	BudgetOpened: ($, msg) => {
		const report = Option.getOrUndefined(AsyncResult.value($.model.aiUsage))?.report
		if (report === undefined || $.model.busy || isSavedRead($.model.aiUsage)) return $.model
		const amount = pipe(
			report.budgets,
			Array.findFirst(row => row.spendSource === msg.spendSource),
			Option.flatMap(row => row.amount),
			Option.map(value => `${value}`),
			Option.getOrElse(Function.constant(''))
		)
		return $.evolve({budget: {amount, month: report.month, spendSource: msg.spendSource}})
	},
	BudgetSaved: $ => {
		if ($.model.budget === undefined || $.model.busy) return $.model
		// The decimal keypad's separator is the locale's: a comma where it has one.
		const typed = String.replace($.model.budget.amount, ',', '.')
		const amount = Option.getOrUndefined(Schema.decodeOption(Schema.FiniteFromString)(typed))
		// Up to twelve whole digits and cents, so the saved amount reopens as the same digits.
		if (amount === undefined || Option.isNone(String.match(typed, /^\d{1,12}(?:\.\d{1,2})?$/u))) {
			return $.evolve({budget: {...$.model.budget, error: 'Enter a monthly amount in USD.'}})
		}
		return $.evolve({busy: true}).run(
			runAction(
				Action.cases.SaveBudget.make({
					input: {amount, month: $.model.budget.month, spendSource: $.model.budget.spendSource}
				})
			)
		)
	},
	Chosen: ($, message) => {
		if (message.id === 'ledger') return $.evolve({ledgerOpen: true})
		if (message.id === 'board' && GatewayRoute.isAnyOf(['Home'])($.model.route)) {
			return $.run(navigation.issue('back', $.model.route, homeRoute($.model.route)))
		}
		if (message.id === 'all' && GatewayRoute.isAnyOf(['Home'])($.model.route)) {
			return $.run(
				Command.asNoop(
					Router.patchSearch(
						GatewayRoute,
						$.model.route,
						{key: undefined, list: 'all', server: undefined},
						{history: 'push'}
					)
				)
			)
		}
		if (message.id === 'dismiss-entry') return $.run(Command.asNoop(Dismiss.make()))
		if (message.id === 'copy') {
			return $.run(
				Command.match(Copy.make({}), {
					onFailure: () => Message.CopyFeedback({text: 'Couldn’t copy MCP URL'}),
					onSuccess: () => Message.CopyFeedback({text: 'MCP URL copied'})
				})
			)
		}
		if (
			!Schema.is(TimeFrame)(message.id) ||
			!GatewayRoute.isAnyOf(['Home'])($.model.route) ||
			message.id === periodOf($.model.route)
		) {
			return $.model
		}
		return $.run(
			Command.asNoop(Router.patchSearch(GatewayRoute, $.model.route, {period: message.id}, {history: 'push'}))
		)
	},
	ConsumeConnectReturn: $ => {
		if (!GatewayRoute.isAnyOf(['Home'])($.model.route)) return $.model
		if ($.model.route.search.connection === undefined && $.model.route.search.outcome === undefined) return $.model
		const clear = Command.asNoop(
			Router.patchSearch(GatewayRoute, $.model.route, {connection: undefined, outcome: undefined})
		)
		if (
			$.model.route.search.connection === undefined ||
			$.model.route.search.outcome === undefined ||
			$.model.route.search.outcome === 'superseded'
		) {
			return $.run(clear)
		}
		return $.evolve({
			connectFeedback: {id: $.model.route.search.connection, outcome: $.model.route.search.outcome}
		}).run(clear)
	},
	CopyFeedback: ($, message) => {
		const version = $.model.copyVersion + 1
		return $.evolve({copyFeedback: message.text, copyVersion: version}).run(ExpireCopyFeedback.make({version}))
	},
	CopyFeedbackExpired: ($, message) => {
		if (message.version !== $.model.copyVersion) return $.model
		return $.evolve({copyFeedback: undefined})
	},
	DirectoryBack: $ =>
		$.run(Command.asNoop(Router.patchSearch(GatewayRoute, $.model.route, {key: undefined, server: undefined}))),
	DirectoryOpened: ($, message) =>
		$.run(
			Command.asNoop(
				Router.patchSearch(
					GatewayRoute,
					$.model.route,
					DirectoryPane.match(message.pane, {
						Key: pane => ({key: pane.provider, server: undefined}),
						Server: pane => ({key: undefined, server: pane.id})
					}),
					{history: 'push'}
				)
			)
		),
	EntryEdited: ($, message) => {
		if ($.model.busy) return $.model
		return $.evolve({entryDraft: message.entry, fieldError: undefined})
	},
	EntryFocused: ($, message) => $.evolve({entryFocused: message.focused}),
	KeyUsage: ($, message) => {
		if (selectedProvider($.model.route) !== message.provider || message.period !== periodOf($.model.route)) {
			return $.model
		}
		return $.evolve({keyUsage: message.result})
	},
	Keys: ($, message) => $.evolve({keys: message.result}),
	LedgerClosed: $ => $.evolve({budget: undefined, choosingBudget: false, ledgerOpen: false}),
	McpUsage: ($, message) => {
		if (message.period !== periodOf($.model.route)) return $.model
		return $.evolve({mcpUsage: message.result})
	},
	Perform: ($, message) => {
		if ($.model.busy) return $.model
		return $.evolve({busy: true, connectFeedback: {id: message.id, outcome: 'connecting'}, fieldError: undefined}).run(
			runAction(Action.cases.Connect.make({id: message.id, period: periodOf($.model.route)}))
		)
	},
	Route: ($, message) => {
		const periodChanged = periodOf(message.route) !== periodOf($.model.route)
		return $.evolve({
			...(periodChanged && {aiUsage: AsyncResult.initial(), mcpUsage: AsyncResult.initial()}),
			...((periodChanged || selectedProvider(message.route) !== selectedProvider($.model.route)) && {
				keyUsage: AsyncResult.initial()
			}),
			route: message.route
		})
	},
	SavedSignOut: ($, message) => $.evolve({savedSignOut: message.value}),
	Servers: ($, message) => $.evolve({servers: message.result}),
	SubmitField: ($, message) => {
		if ($.model.busy) return $.model
		const value = String.trim(Redacted.value(message.entry))
		if (value === '') return $.model
		const entry = Redacted.make(value)
		if (Schema.is(AiKeySecret)(value)) {
			return $.evolve({busy: true, fieldError: undefined}).run(
				runAction(Action.cases.SaveKey.make({input: {secret: entry}}))
			)
		}
		if (Result.isFailure(Url.fromString(value))) {
			return $.evolve({
				fieldError:
					'Enter a full HTTPS MCP URL, an OpenCode key (oc_sk_), an Anthropic key (sk-ant-), or an OpenAI key (sk-).'
			})
		}
		return $.evolve({busy: true, fieldError: undefined}).run(
			runAction(Action.cases.AddServer.make({period: periodOf($.model.route), url: entry}))
		)
	}
})
