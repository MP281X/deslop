import {Command, Component, Router, UiSchema} from '@effect/ui'

import {Array, Boolean, Effect, Function, Option, Redacted, Result, Schema, String, Struct, pipe} from 'effect'

import {Url} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'

import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {Action, Copy, Entry, Execute, GatewayRoute, completeConnect, openedServerOf, periodOf} from '#reads'

import {aiMeteringFields, aiMeteringMessages} from '#ai-metering/screen.ts'
import {AiKeySecret} from '#ai-proxy/contract.ts'
import {aiProxyFields, aiProxyMessages} from '#ai-proxy/screen.ts'
import {ServerId, canShowTools} from '#connections/contract.ts'
import type {ServerIdentity} from '#connections/contract.ts'
import {connectionsFields, connectionsMessages} from '#connections/screen.ts'
import {ConnectReturn} from '#grants/contract.ts'
import {readPane} from '#usage/screen.ts'

const ACTION_NAMES = ['AddServer', 'Connect', 'SaveBudget', 'SaveKey'] as const
const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

// The screen's model and messages: each feature's part, and the page's own. The shell owns the clock and the redirect to sign in.
export type Model = typeof Model.Type
const Model = Schema.Struct({
	...aiMeteringFields,
	...aiProxyFields,
	...connectionsFields,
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
	Account: {result: AccountRead},
	ActionFailed: {action: Schema.Literals(ACTION_NAMES), error: Schema.String},
	ActionFinished: {action: Schema.Literals(ACTION_NAMES), result: Schema.UndefinedOr(ConnectReturn)},
	Back: {},
	Chosen: {id: Schema.String},
	ClearFieldError: {},
	ConsumeConnectReturn: {},
	CopyFeedback: {text: Schema.String},
	CopyFeedbackExpired: {version: Schema.Int},
	Route: {route: GatewayRoute},
	SavedSignOut: {value: Schema.Boolean},
	SubmitField: {entry: Entry},
	ToggleServer: {id: ServerId}
})
export type Message = typeof Message.Type

function runAction(action: Action) {
	return Command.match(Execute.make({action}), {
		onFailure: error => Message.ActionFailed({action: action._tag, error: error.message}),
		onSuccess: result => Message.ActionFinished({action: action._tag, result})
	})
}

export function toolsTarget(route: GatewayRoute, servers: Model['servers']) {
	const opened = openedServerOf(route)
	if (opened === undefined || isSavedRead(servers)) return undefined
	return pipe(
		readPane(servers, 'MCP servers').value ?? [],
		Array.findFirst(server => server.id === opened && canShowTools(server)),
		Option.map(server => Struct.pick(server, ['id', 'generation'])),
		Option.getOrUndefined
	)
}

export function sameServer(first?: ServerIdentity, second?: ServerIdentity) {
	return first !== undefined && second !== undefined && first.id === second.id && first.generation === second.generation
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
		if (message.action === 'SaveKey' && $.model.dialog !== undefined) {
			return $.evolve({busy: false, dialog: {...$.model.dialog, error: message.error}})
		}
		if (message.action === 'Connect' && $.model.connectFeedback !== undefined) {
			return $.evolve({busy: false, connectFeedback: {...$.model.connectFeedback, outcome: 'failed'}})
		}
		return $.evolve({busy: false, fieldError: message.error})
	},
	ActionFinished: ($, message) => {
		if (message.action === 'SaveBudget') return $.evolve({budget: undefined, busy: false})
		if (message.action === 'SaveKey') return $.evolve({busy: false, dialog: undefined})
		const completion = completeConnect(message.result)
		const done = $.evolve({
			...completion.state,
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
		return $.evolve({budget: {amount, month: report.month, spendSource: msg.spendSource}, choosingBudget: false})
	},
	BudgetSaved: $ => {
		if ($.model.budget === undefined || $.model.busy) return $.model
		const amount = Option.getOrUndefined(Schema.decodeOption(Schema.FiniteFromString)($.model.budget.amount))
		// Up to twelve whole digits and cents, so the saved amount reopens as the same digits.
		if (amount === undefined || Option.isNone(String.match(/^\d{1,12}(?:\.\d{1,2})?$/u)($.model.budget.amount))) {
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
	CancelKey: $ => {
		if ($.model.busy) return $.model
		return $.evolve({dialog: undefined})
	},
	Chosen: ($, message) => {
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
	ClearFieldError: $ => $.evolve({fieldError: undefined}),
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
	EditedKey: ($, message) => {
		if ($.model.dialog === undefined || $.model.busy) return $.model
		return $.evolve({dialog: {error: undefined, secret: message.secret}})
	},
	Keys: ($, message) => $.evolve({keys: message.result}),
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
		const openedTools = Boolean.match(openedServerOf(message.route) === openedServerOf($.model.route), {
			onFalse: Function.constUndefined,
			onTrue: () => $.model.openedTools
		})
		if (periodOf(message.route) === periodOf($.model.route)) return $.evolve({openedTools, route: message.route})
		return $.evolve({
			aiUsage: AsyncResult.initial(),
			mcpUsage: AsyncResult.initial(),
			openedTools,
			route: message.route,
			spendFocus: undefined
		})
	},
	SaveKey: $ => {
		if ($.model.busy || $.model.dialog === undefined) return $.model
		const value = String.trim(Redacted.value($.model.dialog.secret))
		if (!Schema.is(AiKeySecret)(value)) return $.model
		return $.evolve({busy: true}).run(runAction(Action.cases.SaveKey.make({input: {secret: Redacted.make(value)}})))
	},
	SavedSignOut: ($, message) => $.evolve({savedSignOut: message.value}),
	Servers: ($, message) =>
		$.evolve({
			openedTools: Boolean.match(sameServer($.model.openedTools, toolsTarget($.model.route, message.result)), {
				onFalse: Function.constUndefined,
				onTrue: () => $.model.openedTools
			}),
			servers: message.result
		}),
	SpendFocused: ($, message) => $.evolve({spendFocus: message.focus}),
	SpendGrouped: ($, message) => $.evolve({spendFocus: undefined, spendGroup: message.group}),
	SpendMeasured: ($, message) => $.evolve({spendMetric: message.metric}),
	SubmitField: ($, message) => {
		if ($.model.busy) return $.model
		const value = String.trim(Redacted.value(message.entry))
		if (value === '') return $.model
		const entry = Redacted.make(value)
		if (Schema.is(AiKeySecret)(value)) {
			return $.evolve({
				dialog: {error: undefined, secret: entry},
				fieldError: undefined,
				fieldVersion: $.model.fieldVersion + 1
			})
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
	},
	ToggleServer: ($, message) => {
		if (!GatewayRoute.isAnyOf(['Home'])($.model.route)) return $.model
		return $.run(
			Command.asNoop(
				Router.patchSearch(
					GatewayRoute,
					$.model.route,
					{server: Option.getOrUndefined(Option.liftPredicate(message.id, id => openedServerOf($.model.route) !== id))},
					{history: 'push'}
				)
			)
		)
	},
	Tools: ($, message) => {
		if (!sameServer(message, toolsTarget($.model.route, $.model.servers))) return $.model
		return $.evolve({openedTools: {generation: message.generation, id: message.id, result: message.result}})
	}
})
