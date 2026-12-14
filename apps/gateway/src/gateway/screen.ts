import {
	Number,
	Array,
	Equivalence,
	Function,
	Order,
	Option,
	Predicate,
	Record,
	Redacted,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'
import {Action, Entry, Execute, GatewayRoute, completeConnect, periodOf, selectedProvider} from '#reads'

import {AiUsageRead} from '#ai-metering/screen.ts'
import {AiKeySecret, AiProvider} from '#ai-proxy/contract.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import {aiProxyFields, aiProxyMessages} from '#ai-proxy/screen.ts'
import {ServerId} from '#connections/contract.ts'
import type {ServerRow} from '#connections/screen.ts'
import {connectionsFields, connectionsMessages, reasonOf} from '#connections/screen.ts'
import {AddChoice, EntrySheet, PASTED_LENGTH, entryOutcome} from '#entry/screen.ts'
import {ConnectReturn} from '#grants/contract.ts'
import {callsOf, spendOf} from '#usage/screen.ts'

const ACTION_NAMES = ['AddServer', 'Connect', 'SaveKey'] as const

export type DirectoryPane = typeof DirectoryPane.Type
export const DirectoryPane = Schema.TaggedUnion({Key: {provider: AiProvider}, Server: {id: ServerId}})

export function directoryOf(screen: GatewayScreen) {
	const keys = Option.getOrElse(screen.keys.rows, Array.empty<KeyRow>)
	const servers = Option.getOrElse(screen.servers.rows, Array.empty<ServerRow>)
	return {
		keys: Array.map(keys, key => ({
			...key,
			spend: Option.map(screen.aiUsage.value, usage => spendOf(usage, Option.some(key.provider)))
		})),
		servers: Array.map(servers, server => ({
			...server,
			calls: Option.map(screen.mcpUsage.value, usage => callsOf(usage, server.id))
		})),
		spend: Option.map(screen.aiUsage.value, usage => spendOf(usage))
	}
}

export type DirectoryData = ReturnType<typeof directoryOf>

// A deliberate selection survives updates. Otherwise show a repair first, then the busiest key.
export function shownPane(chosen: Option.Option<DirectoryPane>, directory: DirectoryData) {
	if (Option.isSome(chosen)) return chosen
	const server = Option.getOrUndefined(Array.findFirst(directory.servers, row => Option.isSome(row.problem)))
	if (Predicate.isNotUndefined(server)) return Option.some(DirectoryPane.cases.Server.make({id: server.id}))
	const issue = Option.getOrUndefined(Array.findFirst(directory.keys, row => Option.isSome(row.problem)))
	if (Predicate.isNotUndefined(issue)) return Option.some(DirectoryPane.cases.Key.make({provider: issue.provider}))
	if (!Array.isReadonlyArrayNonEmpty(directory.keys)) {
		return Option.map(Array.last(directory.servers), row => DirectoryPane.cases.Server.make({id: row.id}))
	}
	const busiest = Array.max(
		directory.keys,
		Order.mapInput(Order.Number, (key: DirectoryData['keys'][number]) =>
			Option.match(key.spend, {onNone: Function.constant(0), onSome: spent => spent.total.cost})
		)
	)
	return Option.some(DirectoryPane.cases.Key.make({provider: busiest.provider}))
}

export type GatewayChoice = typeof GatewayChoice.Type
export const GatewayChoice = Schema.Union([AddChoice, TimeFrame, Schema.Literal('submit-entry')])

const directoryFields = {
	entryDraft: Schema.OptionFromUndefinedOr(Entry),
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

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- effect/ui's evolve rebuilds the model as a plain record.
export const Model = Schema.Struct({
	...aiProxyFields,
	...connectionsFields,
	...directoryFields,
	account: AccountRead,
	aiUsage: AiUsageRead,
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
	usagePeriod: TimeFrame,
	// Each write that ended, counted, and how the last one did: the iPhone plays one haptic per count.
	writes: Schema.Struct({count: Schema.Int, feedback: Schema.Literals(['success', 'error'])})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...aiProxyMessages,
	...connectionsMessages,
	...directoryMessages,
	Account: {result: AccountRead},
	ActionFailed: {action: Schema.Literals(ACTION_NAMES), error: Schema.String},
	ActionFinished: {action: Schema.Literals(ACTION_NAMES), result: Schema.OptionFromUndefinedOr(ConnectReturn)},
	AiUsage: {period: TimeFrame, result: AiUsageRead},
	Back: {},
	Chosen: {id: Schema.Union([AddChoice, TimeFrame])},
	ConsumeConnectReturn: {},
	ReplaceKey: {provider: AiProvider},
	Route: {route: GatewayRoute},
	SavedSignOut: {value: Schema.Boolean},
	SubmitField: {entry: Entry}
})

function runAction(action: Action) {
	return Command.match(Execute.make({action}), {
		onFailure: error => Message.ActionFailed({action: action._tag, error: error.message}),
		onSuccess: result => Message.ActionFinished({action: action._tag, result})
	})
}

function serverReason(read: Model['servers'], id: ServerId) {
	return pipe(
		AsyncResult.value(read),
		Option.flatMap(Array.findFirst(server => server.id === id)),
		Option.map(reasonOf)
	)
}

export function connectionFeedback(model: Model) {
	return pipe(
		model.connectFeedback,
		Option.flatMap(feedback => {
			// A failed connect leaves the server's own reason beside it, or the error it never got past.
			if (feedback.outcome === 'connected') return Option.none()
			if (feedback.outcome === 'failed') {
				if (
					Record.has(model.connectErrors, feedback.id) ||
					Option.isSome(Option.flatten(serverReason(model.servers, feedback.id)))
				) {
					return Option.none()
				}
				return Option.some({id: feedback.id, text: 'Sign-in did not finish'})
			}
			return Option.some({
				id: feedback.id,
				text: {cancelled: 'Connect cancelled', connecting: 'Connecting…'}[feedback.outcome]
			})
		}),
		Option.match({
			onNone: () => model.connectErrors,
			onSome: found => Record.set(model.connectErrors, found.id, found.text)
		})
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

// A write needs live access: an admitted account and lists read now, never a saved view.
export function writable(model: Model) {
	return AsyncResult.isSuccess(model.account) && !isSavedRead(model.keys) && !isSavedRead(model.servers)
}

function ended(model: Model, feedback: Model['writes']['feedback']) {
	return {count: Number.increment(model.writes.count), feedback}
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
				connectFeedback: Option.map($.model.connectFeedback, feedback => ({...feedback, outcome: 'failed' as const})),
				writes: ended($.model, 'error')
			})
		}
		return $.evolve({busy: false, fieldError: Option.some(message.error), writes: ended($.model, 'error')})
	},
	ActionFinished: ($, message) => {
		if (message.action === 'SaveKey') {
			return $.evolve({
				busy: false,
				entryDraft: Option.none(),
				entrySheet: Option.none(),
				fieldVersion: Number.increment($.model.fieldVersion),
				writes: ended($.model, 'success')
			})
		}
		const completion = completeConnect(message.result)
		const added = message.action === 'AddServer'
		const done = $.evolve({
			...completion.state,
			entryDraft: added ? Option.none() : $.model.entryDraft,
			...(added && {entrySheet: Option.none()}),
			fieldVersion: added ? Number.increment($.model.fieldVersion) : $.model.fieldVersion,
			// A server added already connected is done here; one that went on to its authorization page ends when that returns.
			...(added && Option.isNone(message.result) && {writes: ended($.model, 'success')})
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
		if (message.id === 'add-key' || message.id === 'add-server') {
			if (!writable($.model)) return $.model
			return $.evolve({
				entryDraft: Option.none(),
				entrySheet: Option.some(
					message.id === 'add-key' ? EntrySheet.cases.Key.make({}) : EntrySheet.cases.Server.make({})
				),
				fieldError: Option.none(),
				fieldVersion: Number.increment($.model.fieldVersion)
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
					if (feedback.outcome !== 'failed') {
						return $.evolve({
							connectFeedback: Option.some(feedback),
							...(feedback.outcome === 'connected' && {writes: ended($.model, 'success')})
						}).run(clear)
					}
					return $.evolve({connectFeedback: Option.some(feedback), writes: ended($.model, 'error')}).run(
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
		const sheet = Option.getOrUndefined($.model.entrySheet)
		const edited = $.evolve({entryDraft: Option.some(message.entry), fieldError: Option.none()})
		const value = String.trim(Redacted.value(message.entry))
		const grown =
			value.length -
			Option.match($.model.entryDraft, {onNone: Function.constant(0), onSome: draft => Redacted.value(draft).length})
		// In a sheet, a key pasted whole is saved as it lands: the paste is the submit.
		if (Predicate.isUndefined(sheet) || grown < PASTED_LENGTH || !Schema.is(AiKeySecret)(value) || !writable($.model)) {
			return edited
		}
		return Result.match(entryOutcome({period: periodOf($.model.route), sheet}, value), {
			// A pasted key for another provider can never be submitted here. Leave the field ready for the next paste.
			onFailure: error =>
				$.evolve({
					entryDraft: Option.none(),
					fieldError: Option.some(error),
					fieldVersion: Number.increment($.model.fieldVersion)
				}),
			onSuccess: action =>
				$.evolve({busy: true, entryDraft: Option.some(message.entry), fieldError: Option.none()}).run(runAction(action))
		})
	},
	EntrySheet: ($, message) =>
		$.evolve({entryDraft: Option.none(), entrySheet: message.sheet, fieldError: Option.none()}),
	Keys: ($, message) => $.evolve({keys: message.result}),
	McpUsage: ($, message) => {
		if (!usageArrives($.model, message)) return $.model
		if ($.model.usagePeriod === message.period) return $.evolve({mcpUsage: message.result})
		return $.evolve({aiUsage: AsyncResult.initial(), mcpUsage: message.result, usagePeriod: message.period})
	},
	Perform: ($, message) => {
		if ($.model.busy || !writable($.model)) return $.model
		return $.evolve({
			busy: true,
			connectErrors: Record.remove($.model.connectErrors, message.id),
			connectFeedback: Option.some({id: message.id, outcome: 'connecting' as const}),
			fieldError: Option.none()
		}).run(runAction(Action.cases.Connect.make({id: message.id, period: periodOf($.model.route)})))
	},
	ReplaceKey: ($, message) => {
		if (!writable($.model)) return $.model
		return $.evolve({
			entryDraft: Option.none(),
			entrySheet: Option.some(EntrySheet.cases.Replace.make({provider: message.provider})),
			fieldError: Option.none(),
			fieldVersion: Number.increment($.model.fieldVersion)
		})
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
			connectFeedback: Option.filter(
				$.model.connectFeedback,
				feedback =>
					feedback.outcome !== 'failed' ||
					Option.isNone(Option.flatten(serverReason($.model.servers, feedback.id))) ||
					Option.isSome(Option.flatten(serverReason(message.result, feedback.id)))
			),
			servers: message.result
		}),
	SubmitField: ($, message) => {
		const sheet = Option.getOrUndefined($.model.entrySheet)
		if ($.model.busy || !writable($.model) || Predicate.isUndefined(sheet)) return $.model
		const value = String.trim(Redacted.value(message.entry))
		if (String.isEmpty(value)) return $.model
		return Result.match(entryOutcome({period: periodOf($.model.route), sheet}, value), {
			onFailure: error => $.evolve({fieldError: Option.some(error)}),
			onSuccess: action => $.evolve({busy: true, fieldError: Option.none()}).run(runAction(action))
		})
	}
})
