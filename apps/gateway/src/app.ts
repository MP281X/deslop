import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Array, Boolean, Effect, Function, Option, Redacted, Result, Schema, String, pipe} from 'effect'

import {Url} from 'effect/http'
import {AsyncResult} from 'effect/reactivity'

import {chooseToolbar} from '@deslop/components/model'
import type {Absent, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame, timeFrameMenu} from '@deslop/runtime/shared/time'

import {Action, Copy, Entry, Execute, GatewayReads, GatewayRoute, periodOf} from './reads.ts'

import {aiMeteringFields, aiMeteringMessages} from '#ai-metering/screen.ts'
import {AiKeySecret, KEY_MESSAGE, keyProvider} from '#ai-proxy/contract.ts'
import {aiProxyFields, aiProxyMessages, credentialAction, keyRows} from '#ai-proxy/screen.ts'
import type {ServerId} from '#connections/contract.ts'
import {callsSeries, connectionsFields, connectionsMessages, serverRows} from '#connections/screen.ts'
import {callsChart, listWaits, readGroup} from '#usage/screen.ts'

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

// The screen's model and messages: each feature's part, and the page's own. The shell owns the clock and the redirect to sign in.
type Model = typeof Model.Type
const Model = Schema.Struct({
	...aiMeteringFields,
	...aiProxyFields,
	...connectionsFields,
	account: AccountRead,
	busy: Schema.Boolean,
	fieldError: Schema.UndefinedOr(Schema.String),
	fieldVersion: Schema.Int,
	menuFeedback: Schema.UndefinedOr(Schema.String),
	route: GatewayRoute
})

const Message = UiSchema.TaggedEnum({
	...aiMeteringMessages,
	...aiProxyMessages,
	...connectionsMessages,
	Account: {result: AccountRead},
	ActionFailed: {error: Schema.String, save: Schema.Boolean},
	ActionFinished: {action: Schema.Literals(['AddServer', 'Connect', 'SaveKey'])},
	Back: {},
	Chosen: {id: Schema.String},
	ClearFieldError: {},
	CopyFeedback: {text: Schema.String},
	CopyFeedbackExpired: {},
	Route: {route: GatewayRoute},
	SubmitField: {entry: Entry}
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
		onFailure: error => Message.ActionFailed({error: error.message, save: Action.isAnyOf(['SaveKey'])(action)}),
		onSuccess: () => Message.ActionFinished({action: action._tag})
	})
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
	const items = Boolean.match(account?.signOut === true, {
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

const ExpireCopyFeedback = Command.make('Gateway/ExpireCopyFeedback', {args: {}}, () =>
	Effect.as(Effect.sleep('3 seconds'), Message.CopyFeedbackExpired())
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
		dialog: undefined,
		fieldError: undefined,
		fieldVersion: 0,
		keys: AsyncResult.initial(),
		mcpUsage: AsyncResult.initial(),
		menuFeedback: undefined,
		route: initial.props.route,
		servers: AsyncResult.initial()
	}),
	parts: (p, model) => {
		const keys = readGroup(model.keys, model.aiUsage, 'AI keys', keyRows)
		const servers = readGroup(model.servers, model.mcpUsage, 'MCP servers', (items, usage) =>
			serverRows(items, usage.report)
		)
		const waiting = listWaits(keys, servers)
		const choose = p.part(chooseToolbar<Message>(Message.Chosen))
		return {
			back: p.part((el, event: string) => el.on(event, Message.Back())),
			busy: model.busy,
			cancel: p.part((el, event: string) => el.on(event, Message.CancelKey())),
			chart: pipe(
				AsyncResult.value(model.mcpUsage),
				Option.filter(
					() =>
						!Array.some([model.servers, model.mcpUsage], read =>
							Option.exists(AsyncResult.cause<unknown, unknown>(read), isDeniedCause)
						)
				),
				Option.map(usage => callsChart(periodOf(model.route), callsSeries(usage))),
				Option.getOrUndefined
			),
			clear: p.part((el, event: string) =>
				el.on(event, () => {
					if (model.fieldError !== undefined) return Message.ClearFieldError()
					return undefined
				})
			),
			connect: p.part((el, event: string, id: ServerId) => el.on(event, Message.Perform({id}))),
			dialog: keyDialog(model),
			edit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(
					event,
					readEntry(text, secret => Message.EditedKey({secret}))
				)
			),
			fieldError: model.fieldError,
			fieldVersion: String.String(model.fieldVersion),
			keys: {...keys, loading: waiting && keys.loading},
			menuFeedback: model.menuFeedback,
			// A sign-in gates the whole page; an RPC's access denial belongs to its pane.
			reads: [
				model.account,
				...Array.filter([model.keys, model.servers, model.aiUsage, model.mcpUsage], read =>
					Option.exists(AsyncResult.cause<unknown, unknown>(read), needsSignInCause)
				)
			],
			routeMissing: !GatewayRoute.isAnyOf(['Home'])(model.route),
			save: p.part((el, event: string) => el.on(event, Message.SaveKey())),
			// The rows are not selectable; the shared list still wants the selection's parts.
			selection: selection(p, {back: Message.Back(), id: undefined, open: false, select: () => Message.Back()}),
			servers: {...servers, loading: waiting && servers.loading},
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
		return [
			Router.subscription(GatewayRoute, state.model.route, route => Message.Route({route})),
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
			if (message.save && $.model.dialog !== undefined) {
				return $.evolve({busy: false, dialog: {...$.model.dialog, error: message.error}})
			}
			return $.evolve({busy: false, fieldError: message.error})
		},
		ActionFinished: ($, message) => {
			if (message.action === 'SaveKey') return $.evolve({busy: false, dialog: undefined})
			if (message.action === 'Connect') return $.evolve({busy: false})
			return $.evolve({busy: false, fieldVersion: $.model.fieldVersion + 1})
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
		ClearFieldError: $ => $.evolve({fieldError: undefined, menuFeedback: undefined}),
		CopyFeedback: ($, message) => $.evolve({menuFeedback: message.text}).run(ExpireCopyFeedback.make({})),
		CopyFeedbackExpired: $ => $.evolve({menuFeedback: undefined}),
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
			return $.evolve({busy: true, fieldError: undefined}).run(runAction(Action.cases.Connect.make({id: message.id})))
		},
		Route: ($, message) => {
			if (periodOf(message.route) === periodOf($.model.route)) return $.evolve({route: message.route})
			return $.evolve({aiUsage: AsyncResult.initial(), mcpUsage: AsyncResult.initial(), route: message.route})
		},
		SaveKey: $ => {
			if ($.model.busy || $.model.dialog === undefined) return $.model
			const value = String.trim(Redacted.value($.model.dialog.secret))
			if (!Schema.is(AiKeySecret)(value)) return $.model
			return $.evolve({busy: true}).run(runAction(Action.cases.SaveKey.make({input: {secret: Redacted.make(value)}})))
		},
		Servers: ($, message) => $.evolve({servers: message.result}),
		SubmitField: ($, message) => {
			if ($.model.busy) return $.model
			const value = String.trim(Redacted.value(message.entry))
			if (value === '') return $.model
			const entry = Redacted.make(value)
			if (Schema.is(AiKeySecret)(value)) {
				return $.evolve({
					dialog: {error: undefined, secret: entry},
					fieldError: undefined,
					fieldVersion: $.model.fieldVersion + 1,
					menuFeedback: undefined
				})
			}
			if (Result.isFailure(Url.fromString(value))) {
				return $.evolve({
					fieldError:
						'Enter a full HTTPS MCP URL, an OpenCode key (oc_sk_), an Anthropic key (sk-ant-), or an OpenAI key (sk-).'
				})
			}
			return $.evolve({busy: true, fieldError: undefined}).run(runAction(Action.cases.AddServer.make({url: entry})))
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
