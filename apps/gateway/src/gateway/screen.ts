import {Array, DateTime, Equivalence, Option, Record, Redacted, Result, Schema, String, pipe} from 'effect'

import {Url} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {Action, Entry, Execute, GatewayRoute, completeConnect, periodOf, selectedProvider} from '#reads'

import {aiMeteringFields, aiMeteringMessages} from '#ai-metering/screen.ts'
import {AiKeySecret, AiProvider} from '#ai-proxy/contract.ts'
import {aiProxyFields, aiProxyMessages} from '#ai-proxy/screen.ts'
import {ServerId} from '#connections/contract.ts'
import {connectionsFields, connectionsMessages, reasonOf} from '#connections/screen.ts'
import {ConnectReturn} from '#grants/contract.ts'

const ACTION_NAMES = ['AddServer', 'Connect', 'SaveKey'] as const

export type DirectoryPane = typeof DirectoryPane.Type
export const DirectoryPane = Schema.TaggedUnion({Key: {provider: AiProvider}, Server: {id: ServerId}})

// The key or server the detail shows: the one chosen, else the one saved last.
export function shownPane(
	chosen: Option.Option<DirectoryPane>,
	directory: {
		readonly keys: readonly {readonly addedAt: DateTime.Utc; readonly provider: AiProvider}[]
		readonly servers: readonly {readonly addedAt: DateTime.Utc; readonly id: ServerId}[]
	}
) {
	return Option.orElse(chosen, () =>
		pipe(
			[
				...Array.map(directory.keys, key => ({
					addedAt: key.addedAt,
					pane: DirectoryPane.cases.Key.make({provider: key.provider})
				})),
				...Array.map(directory.servers, server => ({
					addedAt: server.addedAt,
					pane: DirectoryPane.cases.Server.make({id: server.id})
				}))
			],
			Array.reduce(Option.none<{readonly addedAt: DateTime.Utc; readonly pane: DirectoryPane}>(), (best, next) =>
				Option.match(best, {
					onNone: () => Option.some(next),
					onSome: found => (DateTime.isLessThan(next.addedAt, found.addedAt) ? best : Option.some(next))
				})
			),
			Option.map(found => found.pane)
		)
	)
}

// The sheet a key or a server is pasted into: the list's Add, or a key's Replace.
export type EntrySheet = typeof EntrySheet.Type
const EntrySheet = Schema.Literals(['add', 'replace'])

// What Gateway's toolbar names: a sheet to open, a range, or the open sheet's submit.
export type GatewayChoice = typeof GatewayChoice.Type
export const GatewayChoice = Schema.Union([EntrySheet, TimeFrame, Schema.Literal('submit-entry')])

const directoryFields = {
	entryDraft: Schema.OptionFromUndefinedOr(Entry),
	// The sheet open over the page, if any.
	entrySheet: Schema.OptionFromUndefinedOr(EntrySheet)
}

const directoryMessages = {
	DirectoryBack: {},
	DirectoryOpened: {pane: DirectoryPane},
	EntryEdited: {entry: Entry},
	EntrySheet: {sheet: Schema.OptionFromUndefinedOr(EntrySheet)}
}

export function paneId(pane: DirectoryPane) {
	return DirectoryPane.match(pane, {Key: item => `key:${item.provider}`, Server: item => `server:${item.id}`})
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
	// Why each server's last connect failed before it reached the server, until the server's read says something newer.
	connectErrors: Schema.Record(ServerId, Schema.String),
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
	Chosen: {id: Schema.Union([EntrySheet, TimeFrame])},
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

// What each server's row says over its reason: the connect on its way or just done, else the error of one that never reached it.
export function connectionFeedback(model: Model) {
	return pipe(
		model.connectFeedback,
		Option.flatMap(feedback => {
			// A failed connect leaves the server's own reason beside it, or the error it never got past.
			if (feedback.outcome === 'failed') return Option.none()
			if (feedback.outcome !== 'connected') {
				return Option.some({
					id: feedback.id,
					text: {cancelled: 'Connect cancelled', connecting: 'Connecting…'}[feedback.outcome]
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
		}),
		Option.match({
			onNone: () => model.connectErrors,
			onSome: found => Record.set(model.connectErrors, found.id, found.text)
		})
	)
}

// What a servers read says about one server, to tell when it has a newer reason than the one a connect failed beside.
function serverReason(read: Model['servers'], id: ServerId) {
	return pipe(
		AsyncResult.value(read),
		Option.flatMap(Array.findFirst(server => server.id === id)),
		Option.map(reasonOf)
	)
}

const sameReason = Option.makeEquivalence(Option.makeEquivalence(Equivalence.String))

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
		if (message.action === 'Connect') {
			return $.evolve({
				busy: false,
				connectErrors: Option.match($.model.connectFeedback, {
					onNone: () => $.model.connectErrors,
					onSome: feedback => Record.set($.model.connectErrors, feedback.id, message.error)
				}),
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
				entrySheet: Option.none(),
				fieldVersion: $.model.fieldVersion + 1
			})
		}
		const completion = completeConnect(message.result)
		const done = $.evolve({
			...completion.state,
			entryDraft: message.action === 'AddServer' ? Option.none() : $.model.entryDraft,
			...(message.action === 'AddServer' && {entrySheet: Option.none()}),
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
		if (Schema.is(EntrySheet)(message.id)) {
			return $.evolve({
				entryDraft: Option.none(),
				entrySheet: Option.some(message.id),
				fieldError: Option.none(),
				fieldVersion: $.model.fieldVersion + 1
			})
		}
		if (!GatewayRoute.isAnyOf(['Home'])($.model.route) || message.id === periodOf($.model.route)) return $.model
		return $.run(
			Command.asNoop(
				Router.patchSearch(GatewayRoute, $.model.route, {period: Option.some(message.id)}, {history: 'replace'})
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
	// Opening from the list pushes a page; from another key or server it replaces the page, so Back leads to the list.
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
					{history: Option.isSome(paneOf($.model.route)) ? 'replace' : 'push'}
				)
			)
		),
	EntryEdited: ($, message) => {
		if ($.model.busy) return $.model
		return $.evolve({entryDraft: Option.some(message.entry), fieldError: Option.none()})
	},
	EntrySheet: ($, message) => $.evolve({entrySheet: message.sheet}),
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
			connectErrors: Record.remove($.model.connectErrors, message.id),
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
			route: message.route
		})
	},
	SavedSignOut: ($, message) => $.evolve({savedSignOut: message.value}),
	Servers: ($, message) =>
		$.evolve({
			connectErrors: Record.filter($.model.connectErrors, (_error, id) =>
				sameReason(serverReason($.model.servers, id), serverReason(message.result, id))
			),
			servers: message.result
		}),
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
