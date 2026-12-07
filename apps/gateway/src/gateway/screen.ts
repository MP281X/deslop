import {Dismiss} from '@effect/ui-native/kit/Keyboard'

import {Array, Equal, Option, Predicate, Redacted, Result, Schema, String, pipe} from 'effect'

import {Url} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {Destination} from '@deslop/components/model'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {
	Action,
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

const ACTION_NAMES = ['AddServer', 'Connect', 'SaveKey'] as const

export const ADD_LABEL = 'MCP server URL or provider key'
export const ADD_PLACEHOLDER = 'Key or server URL'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}

export type DirectoryPane = typeof DirectoryPane.Type
export const DirectoryPane = Schema.TaggedUnion({Key: {provider: AiProvider}, Server: {id: ServerId}})

const KeyUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiKeyUsageWindow})

const directoryFields = {
	entryDraft: Schema.OptionFromUndefinedOr(Entry),
	entryFocused: Schema.Boolean,
	keyUsage: KeyUsageRead
}

const directoryMessages = {
	DirectoryBack: {},
	DirectoryOpened: {pane: DirectoryPane},
	EntryEdited: {entry: Entry},
	EntryFocused: {focused: Schema.Boolean},
	KeyUsage: {...AiKeyUsageRequest.fields, result: KeyUsageRead}
}

export function paneId(pane: DirectoryPane) {
	return DirectoryPane.match(pane, {Key: item => `key:${item.provider}`, Server: item => `server:${item.id}`})
}

// The keys and servers as the places the directory opens, each with its row: the list's rows are drawn from them.
export function entriesOf<
	Key extends {readonly item: {readonly title: string}; readonly provider: AiProvider},
	Server extends {readonly id: ServerId; readonly item: {readonly title: string}}
>(
	rows: {readonly keys: Option.Option<readonly Key[]>; readonly servers: Option.Option<readonly Server[]>},
	open: View.Part<string, [event: string, pane: DirectoryPane]>
) {
	function location(pane: DirectoryPane, label: string) {
		return {id: paneId(pane), label, press: (el, event) => open(el, event, pane)} satisfies Destination
	}
	return {
		keys: pipe(
			rows.keys,
			Option.getOrElse(Array.empty<Key>),
			Array.map(row => ({entry: location(DirectoryPane.cases.Key.make({provider: row.provider}), row.item.title), row}))
		),
		servers: pipe(
			rows.servers,
			Option.getOrElse(Array.empty<Server>),
			Array.map(row => ({entry: location(DirectoryPane.cases.Server.make({id: row.id}), row.item.title), row}))
		)
	}
}

// The pane a row id names, the inverse of `paneId`.
export function paneFromId(id: string) {
	const [kind, value] = String.split(id, ':')
	if (kind === 'key' && Schema.is(AiProvider)(value)) {
		return Option.some(DirectoryPane.cases.Key.make({provider: value}))
	}
	if (kind === 'server' && Schema.is(ServerId)(value)) return Option.some(DirectoryPane.cases.Server.make({id: value}))
	return Option.none<DirectoryPane>()
}

export function paneOf(route: GatewayRoute) {
	if (!GatewayRoute.isAnyOf(['Home'])(route)) return Option.none<DirectoryPane>()
	return pipe(
		route.search.server,
		Option.map(id => DirectoryPane.cases.Server.make({id})),
		Option.orElse(() => Option.map(selectedProvider(route), provider => DirectoryPane.cases.Key.make({provider})))
	)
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
	connectFeedback: Schema.OptionFromUndefinedOr(
		Schema.Struct({id: ServerId, outcome: Schema.Literals(['cancelled', 'connected', 'connecting', 'failed'])})
	),
	fieldError: Schema.OptionFromUndefinedOr(Schema.String),
	fieldVersion: Schema.Int,
	route: GatewayRoute,
	savedSignOut: Schema.Boolean,
	// The range the usage held was read for: a new range keeps the last one's until its first read arrives.
	usagePeriod: TimeFrame
})

export const Message = UiSchema.TaggedEnum({
	...aiMeteringMessages,
	...aiProxyMessages,
	...connectionsMessages,
	...directoryMessages,
	Account: {result: AccountRead},
	ActionFailed: {action: Schema.Literals(ACTION_NAMES), error: Schema.String},
	ActionFinished: {action: Schema.Literals(ACTION_NAMES), result: Schema.OptionFromUndefinedOr(ConnectReturn)},
	Back: {},
	Chosen: {id: Schema.String},
	ConsumeConnectReturn: {},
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
	return Option.flatMap(model.connectFeedback, feedback => {
		if (feedback.outcome !== 'connected') {
			return Option.some({
				failed: feedback.outcome === 'failed',
				id: feedback.id,
				text: {cancelled: 'Connect cancelled', connecting: 'Connecting…', failed: 'Couldn’t connect'}[feedback.outcome]
			})
		}
		if (!AsyncResult.isSuccess(model.servers) || model.servers.waiting) return Option.none()
		if (
			Array.some(
				model.servers.value,
				server => server.id === feedback.id && server.status === 'Connected' && Option.isNone(server.error)
			)
		) {
			return Option.some({failed: false, id: feedback.id, text: 'Connected'})
		}
		return Option.none()
	})
}

// A read of the range shown replaces its usage. Until a new range's first answer, the last range's usage stays drawn; that answer replaces both reads, the other waiting for its own.
function usageArrives(
	model: Model,
	message: {readonly period: TimeFrame; readonly result: AsyncResult.AsyncResult<unknown, unknown>}
) {
	return (
		message.period === periodOf(model.route) &&
		(model.usagePeriod === message.period || !AsyncResult.isInitial(message.result))
	)
}

export const definition = Component.define({
	message: Message,
	model: Model,
	name: 'Gateway',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: GatewayRoute})
})
export const update = definition.update({
	Account: ($, message) => $.evolve({account: message.result}),
	ActionFailed: ($, message) => {
		if (message.action === 'Connect' && Option.isSome($.model.connectFeedback)) {
			return $.evolve({
				busy: false,
				connectFeedback: Option.map($.model.connectFeedback, feedback => ({...feedback, outcome: 'failed' as const}))
			})
		}
		return $.evolve({busy: false, fieldError: Option.some(message.error)})
	},
	ActionFinished: ($, message) => {
		if (message.action === 'SaveKey') {
			return $.evolve({
				busy: false,
				entryDraft: Option.none(),
				entryFocused: false,
				fieldVersion: $.model.fieldVersion + 1
			})
		}
		const completion = completeConnect(message.result)
		const done = $.evolve({
			...completion.state,
			entryDraft: message.action === 'AddServer' ? Option.none() : $.model.entryDraft,
			entryFocused: message.action !== 'AddServer' && $.model.entryFocused,
			fieldVersion: message.action === 'AddServer' ? $.model.fieldVersion + 1 : $.model.fieldVersion
		})
		return Option.match(completion.route, {
			onNone: () => done,
			onSome: route => done.run(Command.asNoop(Router.replace(GatewayRoute, route)))
		})
	},
	AiUsage: ($, message) => {
		if (!usageArrives($.model, message)) return $.model
		if ($.model.usagePeriod === message.period) return $.evolve({aiUsage: message.result})
		return $.evolve({aiUsage: message.result, mcpUsage: AsyncResult.initial(), usagePeriod: message.period})
	},
	Back: $ => $.run(Command.asNoop(Router.replace(GatewayRoute, GatewayRoute.Home({search: {}})))),
	Chosen: ($, message) => {
		if (message.id === 'board' && GatewayRoute.isAnyOf(['Home'])($.model.route)) {
			return $.run(navigation.issue('back', $.model.route, homeRoute($.model.route)))
		}
		if (message.id === 'all' && GatewayRoute.isAnyOf(['Home'])($.model.route)) {
			return $.run(
				Command.asNoop(
					Router.patchSearch(
						GatewayRoute,
						$.model.route,
						{key: undefined, list: Option.some('all' as const), server: undefined},
						{history: 'push'}
					)
				)
			)
		}
		if (message.id === 'dismiss-entry') return $.run(Command.asNoop(Dismiss.make()))
		if (
			!Schema.is(TimeFrame)(message.id) ||
			!GatewayRoute.isAnyOf(['Home'])($.model.route) ||
			message.id === periodOf($.model.route)
		) {
			return $.model
		}
		return $.run(
			Command.asNoop(
				Router.patchSearch(GatewayRoute, $.model.route, {period: Option.some(message.id)}, {history: 'push'})
			)
		)
	},
	ConsumeConnectReturn: $ => {
		if (!GatewayRoute.isAnyOf(['Home'])($.model.route)) return $.model
		const search = $.model.route.search
		if (Option.isNone(search.connection) && Option.isNone(search.outcome)) return $.model
		const clear = Command.asNoop(
			Router.patchSearch(GatewayRoute, $.model.route, {connection: undefined, outcome: undefined})
		)
		return pipe(
			search.connection,
			Option.flatMap(id =>
				pipe(
					search.outcome,
					Option.filter(outcome => outcome !== 'superseded'),
					Option.map(outcome => ({id, outcome}))
				)
			),
			Option.match({
				onNone: () => $.run(clear),
				onSome: feedback => {
					// A failed connect stays on the server it was for, which says so.
					if (feedback.outcome !== 'failed') return $.evolve({connectFeedback: Option.some(feedback)}).run(clear)
					return $.evolve({connectFeedback: Option.some(feedback)}).run(
						Command.asNoop(
							Router.patchSearch(GatewayRoute, $.model.route, {
								connection: undefined,
								outcome: undefined,
								server: Option.some(feedback.id)
							})
						)
					)
				}
			})
		)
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
						Key: pane => ({key: Option.some(pane.provider), server: undefined}),
						Server: pane => ({key: undefined, server: Option.some(pane.id)})
					}),
					{history: 'push'}
				)
			)
		),
	EntryEdited: ($, message) => {
		if ($.model.busy) return $.model
		return $.evolve({entryDraft: Option.some(message.entry), fieldError: Option.none()})
	},
	EntryFocused: ($, message) => $.evolve({entryFocused: message.focused}),
	KeyUsage: ($, message) => {
		if (
			!Option.contains(selectedProvider($.model.route), message.provider) ||
			message.period !== periodOf($.model.route)
		) {
			return $.model
		}
		return $.evolve({keyUsage: message.result})
	},
	Keys: ($, message) => $.evolve({keys: message.result}),
	McpUsage: ($, message) => {
		if (!usageArrives($.model, message)) return $.model
		if ($.model.usagePeriod === message.period) return $.evolve({mcpUsage: message.result})
		return $.evolve({aiUsage: AsyncResult.initial(), mcpUsage: message.result, usagePeriod: message.period})
	},
	Perform: ($, message) => {
		if ($.model.busy) return $.model
		return $.evolve({
			busy: true,
			connectFeedback: Option.some({id: message.id, outcome: 'connecting' as const}),
			fieldError: Option.none()
		}).run(runAction(Action.cases.Connect.make({id: message.id, period: periodOf($.model.route)})))
	},
	Route: ($, message) => {
		const periodChanged = periodOf(message.route) !== periodOf($.model.route)
		return $.evolve({
			...(periodChanged && {
				aiUsage: AsyncResult.waiting($.model.aiUsage),
				mcpUsage: AsyncResult.waiting($.model.mcpUsage)
			}),
			...((periodChanged || !Equal.equals(selectedProvider(message.route), selectedProvider($.model.route))) && {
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
			return $.evolve({busy: true, fieldError: Option.none()}).run(
				runAction(Action.cases.SaveKey.make({input: {secret: entry}}))
			)
		}
		if (Result.isFailure(Url.fromString(value))) {
			return $.evolve({
				fieldError: Option.some(
					'Enter a full HTTPS MCP URL, an OpenCode key (oc_sk_), an Anthropic key (sk-ant-), or an OpenAI key (sk-).'
				)
			})
		}
		return $.evolve({busy: true, fieldError: Option.none()}).run(
			runAction(Action.cases.AddServer.make({period: periodOf($.model.route), url: entry}))
		)
	}
})
