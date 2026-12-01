import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Array, Boolean, Effect, Function, Option, Redacted, Result, Schema, Stream, String, Struct, pipe} from 'effect'

import {Url} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'

import {chooseToolbar} from '@deslop/components/model'
import type {Absent, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame, timeFrameMenu} from '@deslop/runtime/shared/time'

import {
	Action,
	Copy,
	Entry,
	Execute,
	GatewayReads,
	GatewayRoute,
	completeConnect,
	openedServerOf,
	periodOf
} from './reads.ts'

import {aiMeteringFields, aiMeteringMessages, payerRows, spendReport} from '#ai-metering/screen.ts'
import {AiKeySecret, KEY_MESSAGE, keyProvider} from '#ai-proxy/contract.ts'
import {aiProxyFields, aiProxyMessages, credentialAction, keyRows} from '#ai-proxy/screen.ts'
import {ServerId, canShowTools} from '#connections/contract.ts'
import type {ServerIdentity} from '#connections/contract.ts'
import {callsSeries, connectionsFields, connectionsMessages, serverRows} from '#connections/screen.ts'
import {ConnectReturn} from '#grants/contract.ts'
import {callsChart, listWaits, readPane} from '#usage/screen.ts'

const ACTION_NAMES = ['AddServer', 'Connect', 'SaveKey'] as const
const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
type ConnectFeedback = typeof ConnectFeedback.Type
const ConnectFeedback = Schema.Struct({
	id: ServerId,
	outcome: Schema.Literals(['cancelled', 'connected', 'connecting', 'failed'])
})

// The screen's model and messages: each feature's part, and the page's own. The shell owns the clock and the redirect to sign in.
type Model = typeof Model.Type
const Model = Schema.Struct({
	...aiMeteringFields,
	...aiProxyFields,
	...connectionsFields,
	account: AccountRead,
	busy: Schema.Boolean,
	connectFeedback: Schema.UndefinedOr(ConnectFeedback),
	copyFeedback: Schema.UndefinedOr(Schema.String),
	copyVersion: Schema.Int,
	fieldError: Schema.UndefinedOr(Schema.String),
	fieldVersion: Schema.Int,
	route: GatewayRoute,
	savedSignOut: Schema.optionalKey(Schema.Boolean)
})

const Message = UiSchema.TaggedEnum({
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
type Message = typeof Message.Type

function readEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: Entry) => Message) {
	return (payload: unknown) => {
		const value = text(payload)
		if (value === undefined) return undefined
		return message(Redacted.make(value))
	}
}

function runAction(action: Action) {
	return Command.match(Execute.make({action}), {
		onFailure: error => Message.ActionFailed({action: action._tag, error: error.message}),
		onSuccess: result => Message.ActionFinished({action: action._tag, result})
	})
}

function feedbackFor(feedback: ConnectFeedback | Absent, servers: Model['servers']) {
	if (feedback === undefined) return undefined
	if (feedback.outcome === 'connecting') return {id: feedback.id, text: 'Connecting…'}
	if (feedback.outcome === 'failed') return {id: feedback.id, text: 'Couldn’t connect'}
	if (feedback.outcome === 'cancelled') return {id: feedback.id, text: 'Connect cancelled'}
	if (!AsyncResult.isSuccess(servers) || servers.waiting) return undefined
	const ready = Array.some(
		servers.value,
		server => server.id === feedback.id && server.status === 'Connected' && Option.isNone(server.error)
	)
	if (ready) return {id: feedback.id, text: 'Connected'}
	return undefined
}

function whenReady<A, B>(value: A | Absent, project: (ready: A) => B) {
	if (value === undefined) return undefined
	return project(value)
}

function toolsTarget(route: GatewayRoute, servers: Model['servers']) {
	const opened = openedServerOf(route)
	if (opened === undefined || isSavedRead(servers)) return undefined
	return pipe(
		readPane(servers, 'MCP servers').value ?? [],
		Array.findFirst(server => server.id === opened && canShowTools(server)),
		Option.map(server => Struct.pick(server, ['id', 'generation'])),
		Option.getOrUndefined
	)
}

function sameServer(first?: ServerIdentity, second?: ServerIdentity) {
	return first !== undefined && second !== undefined && first.id === second.id && first.generation === second.generation
}

// What the key sheet shows of what was typed: the button's words, the problem with it and whether it can be saved.
function keyDialog(model: Model) {
	return pipe(
		Option.fromUndefinedOr(model.dialog),
		Option.map(state => {
			const secret = Redacted.value(state.secret)
			const value = String.trim(secret)
			const valid = Schema.is(AiKeySecret)(value)
			const invalid = value !== '' && !valid
			const saved = Option.getOrElse(AsyncResult.value(model.keys), Array.empty)
			const provider = Boolean.match(valid, {onFalse: Function.constUndefined, onTrue: () => keyProvider(value)})
			return {
				action: Boolean.match(model.busy, {
					onFalse: () => credentialAction(saved, provider),
					onTrue: Function.constant('Saving…')
				}),
				error: Boolean.match(invalid, {onFalse: () => state.error, onTrue: Function.constant(KEY_MESSAGE)}),
				invalid,
				secret,
				valid
			}
		}),
		Option.getOrUndefined
	)
}

function toolbarActions(model: Model, accountCaption: boolean, signingOut: boolean) {
	const range = periodOf(model.route)
	const account = Option.getOrUndefined(AsyncResult.value(model.account))
	// The caption only says whose session the sign out ends, so it never opens a menu alone.
	const items = Boolean.match(account?.signOut === true || model.savedSignOut === true, {
		onFalse: Array.empty,
		onTrue: () => [
			...Option.toArray(
				pipe(
					Option.fromUndefinedOr(account),
					Option.filter(() => accountCaption),
					Option.map(viewer => ({disabled: true, id: 'account', label: `@${viewer.name}`}))
				)
			),
			{disabled: signingOut, id: 'sign-out', label: 'Sign out', symbol: 'rectangle.portrait.and.arrow.right' as const}
		]
	})
	return [
		...Boolean.match(Array.isReadonlyArrayEmpty(items), {
			onFalse: () => [{id: 'options', label: 'Gateway controls', menu: items, symbol: 'ellipsis' as const}],
			onTrue: Array.empty
		}),
		{id: 'range', label: `Range: ${range}`, menu: timeFrameMenu(range, Function.identity), symbol: 'clock'},
		{id: 'copy', label: 'Copy MCP URL', symbol: 'doc.on.clipboard'}
	] satisfies readonly ToolbarAction[]
}

const ExpireCopyFeedback = Command.make('Gateway/ExpireCopyFeedback', {args: {version: Schema.Int}}, request =>
	Effect.as(Effect.sleep('3 seconds'), Message.CopyFeedbackExpired(request))
)

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Gateway',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: GatewayRoute})
}).make({
	init: initial => ({
		account: AsyncResult.initial(),
		aiUsage: AsyncResult.initial(),
		busy: false,
		connectFeedback: undefined,
		copyFeedback: undefined,
		copyVersion: 0,
		dialog: undefined,
		fieldError: undefined,
		fieldVersion: 0,
		keys: AsyncResult.initial(),
		mcpUsage: AsyncResult.initial(),
		openedTools: undefined,
		route: initial.props.route,
		servers: AsyncResult.initial(),
		spendFocus: undefined,
		spendGroup: undefined,
		spendMetric: 'Cost'
	}),
	parts: (p, model) => {
		const keys = readPane(model.keys, 'AI keys')
		const servers = readPane(model.servers, 'MCP servers')
		const aiUsage = readPane(model.aiUsage, 'AI spend')
		const mcpUsage = readPane(model.mcpUsage, 'MCP usage')
		const waiting = listWaits(keys, servers)
		const choose = p.part(chooseToolbar<Message>(Message.Chosen))
		const target = toolsTarget(model.route, model.servers)
		return {
			adding: model.busy && model.dialog === undefined && model.connectFeedback?.outcome !== 'connecting',
			aiUsage: {
				...aiUsage,
				focus: p.part((el, event: string, focus: Model['spendFocus']) => el.on(event, Message.SpendFocused({focus}))),
				grouped: p.part((el, event: string, group: NonNullable<Model['spendGroup']>) =>
					el.on(event, Message.SpendGrouped({group}))
				),
				measure: p.part((el, event: string, metric: Model['spendMetric']) =>
					el.on(event, Message.SpendMeasured({metric}))
				),
				metric: model.spendMetric,
				report: whenReady(aiUsage.value, value =>
					spendReport(value, periodOf(model.route), model.spendMetric, model.spendGroup, model.spendFocus)
				),
				rows: whenReady(aiUsage.value, payerRows)
			},
			back: p.part((el, event: string) => el.on(event, Message.Back())),
			busy: model.busy,
			cancel: p.part((el, event: string) => el.on(event, Message.CancelKey())),
			chart: whenReady(mcpUsage.value, usage => callsChart(periodOf(model.route), usage.range, callsSeries(usage))),
			clear: p.part((el, event: string) =>
				el.on(event, () => {
					if (model.fieldError !== undefined) return Message.ClearFieldError()
					return undefined
				})
			),
			connect: p.part((el, event: string, id: ServerId) => el.on(event, Message.Perform({id}))),
			copyFeedback: model.copyFeedback,
			dialog: keyDialog(model),
			edit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(
					event,
					readEntry(text, secret => Message.EditedKey({secret}))
				)
			),
			fieldError: model.fieldError,
			fieldVersion: String.String(model.fieldVersion),
			keys: {...keys, loading: waiting && keys.loading, rows: whenReady(keys.value, keyRows)},
			mcpUsage,
			// A sign-in gates the whole page; an RPC's access denial belongs to its pane.
			reads: [
				model.account,
				...Array.filter([model.keys, model.servers, model.aiUsage, model.mcpUsage], read =>
					Option.exists(AsyncResult.cause<unknown, unknown>(read), needsSignInCause)
				)
			],
			routeMissing: !GatewayRoute.isAnyOf(['Home'])(model.route),
			save: p.part((el, event: string) => el.on(event, Message.SaveKey())),
			// Tool disclosures stay in the directory rather than opening a separate pane.
			selection: selection(p, {back: Message.Back(), id: undefined, open: false, select: () => Message.Back()}),
			servers: {
				...servers,
				loading: waiting && servers.loading,
				open: openedServerOf(model.route),
				problem: Boolean.match(isSavedRead(model.servers), {
					onFalse: () => servers.problem,
					onTrue: Function.constant(SAVED_VIEW)
				}),
				rows: whenReady(servers.value, items =>
					Array.map(serverRows(items, mcpUsage.value, feedbackFor(model.connectFeedback, model.servers)), row => {
						if (isSavedRead(model.servers)) return Struct.omit(row, ['action'])
						return row
					})
				),
				toggle: p.part((el, event: string, id: ServerId) => el.on(event, Message.ToggleServer({id}))),
				tools: whenReady(target, server =>
					readPane(
						Boolean.match(sameServer(model.openedTools, server), {
							onFalse: () => AsyncResult.initial(),
							onTrue: () => model.openedTools?.result ?? AsyncResult.initial()
						}),
						'tools'
					)
				)
			},
			submit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(
					event,
					readEntry(text, entry => Message.SubmitField({entry}))
				)
			),
			toolbar: (accountCaption: boolean, signingOut: boolean) => ({
				actions: toolbarActions(model, accountCaption, signingOut),
				choose
			})
		}
	},
	subscriptions: state => {
		const period = periodOf(state.model.route)
		const home = GatewayRoute.isAnyOf(['Home'])(state.model.route)
		const target = toolsTarget(state.model.route, state.model.servers)
		return [
			Router.subscription(GatewayRoute, state.model.route, route => Message.Route({route})),
			home &&
				(state.model.route.search.connection !== undefined || state.model.route.search.outcome !== undefined) &&
				Subscription.make('connect-return', GatewayRoute.print(state.model.route), () =>
					Stream.make(Message.ConsumeConnectReturn())
				),
			home &&
				Subscription.make(
					'account',
					observeRead(
						GatewayReads.useSync(reads => reads.account),
						result => Message.Account({result})
					)
				),
			Subscription.make(
				'saved-sign-out',
				Stream.unwrap(
					GatewayReads.useSync(reads => observe(reads.savedSignOut, value => Message.SavedSignOut({value})))
				)
			),
			target !== undefined &&
				Subscription.make('server-tools', [target.id, target.generation], key =>
					observeRead(
						GatewayReads.useSync(reads => reads.tools({generation: key[1], id: key[0]})),
						result => Message.Tools({generation: key[1], id: key[0], result})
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
					'servers',
					observeRead(
						GatewayReads.useSync(reads => reads.servers),
						result => Message.Servers({result})
					)
				),
			home &&
				Subscription.make('ai-usage', period, range =>
					observeRead(
						GatewayReads.useSync(reads => reads.aiUsage(range)),
						result => Message.AiUsage({period: range, result})
					)
				),
			home &&
				Subscription.make('mcp-usage', period, range =>
					observeRead(
						GatewayReads.useSync(reads => reads.mcpUsage(range)),
						result => Message.McpUsage({period: range, result})
					)
				)
		]
	},
	update: {
		Account: ($, message) => $.evolve({account: message.result}),
		ActionFailed: ($, message) => {
			if (message.action === 'SaveKey' && $.model.dialog !== undefined) {
				return $.evolve({busy: false, dialog: {...$.model.dialog, error: message.error}})
			}
			if (message.action === 'Connect' && $.model.connectFeedback !== undefined) {
				return $.evolve({busy: false, connectFeedback: {...$.model.connectFeedback, outcome: 'failed'}})
			}
			return $.evolve({busy: false, fieldError: message.error})
		},
		ActionFinished: ($, message) => {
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
			return $.evolve({
				busy: true,
				connectFeedback: {id: message.id, outcome: 'connecting'},
				fieldError: undefined
			}).run(runAction(Action.cases.Connect.make({id: message.id, period: periodOf($.model.route)})))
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
						{
							server: Option.getOrUndefined(
								Option.liftPredicate(message.id, id => openedServerOf($.model.route) !== id)
							)
						},
						{history: 'push'}
					)
				)
			)
		},
		Tools: ($, message) => {
			if (!sameServer(message, toolsTarget($.model.route, $.model.servers))) return $.model
			return $.evolve({openedTools: {generation: message.generation, id: message.id, result: message.result}})
		}
	}
})

const app = shellApp({
	every: '1 minute',
	missing: 'Page not found',
	name: 'Gateway',
	props: Schema.Struct({route: GatewayRoute}),
	screen: Screen
})

export type GatewayScreen = Omit<AppScreen<Component.Headless.Parts<typeof Screen>>, 'toolbar'> & {
	readonly signOutProblem: string | Absent
	readonly toolbar: (accountCaption: boolean) => ToolbarOptions
}

export function GatewayApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: GatewayScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) => {
		const accountSignOut = screen.accountSignOut
		return view(h, {
			...screen,
			signOutProblem: accountSignOut.problem,
			toolbar: accountCaption => {
				const toolbar = screen.toolbar(accountCaption, accountSignOut.pending)
				return {
					actions: toolbar.actions,
					choose: (el, event, idOf) =>
						accountSignOut.press(
							toolbar.choose(el, event, payload => {
								const id = idOf(payload)
								if (id === 'sign-out') return undefined
								return id
							}),
							event,
							payload => idOf(payload) === 'sign-out'
						)
				}
			}
		})
	})
}
