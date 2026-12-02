import {Router, Subscription} from '@effect/ui'
import type {View, Component} from '@effect/ui'

import {
	Array,
	Boolean,
	DateTime,
	Function,
	Option,
	Predicate,
	Redacted,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {chooseToolbar} from '@deslop/components/model'
import type {Absent, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {timeFrameMenu} from '@deslop/runtime/shared/time'

import type {Entry} from './reads.ts'
import {GatewayReads, GatewayRoute, openedServerOf, periodOf} from './reads.ts'

import {monthBudgets, payerName, SpendGroup, SpendMetric, payerRows, spendReport} from '#ai-metering/screen.ts'
import {AiKeySecret, KEY_MESSAGE, keyProvider} from '#ai-proxy/contract.ts'
import {credentialAction, keyRows} from '#ai-proxy/screen.ts'
import type {ServerId} from '#connections/contract.ts'
import {callsSeries, serverRows} from '#connections/screen.ts'
import {definition, Message, toolsTarget, sameServer, update} from '#gateway/screen.ts'
import type {Model} from '#gateway/screen.ts'
import {callsChart, listWaits, readPane} from '#usage/screen.ts'

function readEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: Entry) => Message) {
	return (payload: unknown) => {
		const value = text(payload)
		if (value === undefined) return undefined
		return message(Redacted.make(value))
	}
}

function whenReady<A, B>(value: A | Absent, project: (ready: A) => B) {
	if (value === undefined) return undefined
	return project(value)
}

const Screen = definition.make({
	init: initial => ({
		account: AsyncResult.initial(),
		aiUsage: AsyncResult.initial(),
		budget: undefined,
		busy: false,
		choosingBudget: false,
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
		const connectNote = Option.getOrUndefined(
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
		return {
			adding: model.busy && model.dialog === undefined && model.connectFeedback?.outcome !== 'connecting',
			aiUsage: {
				...aiUsage,
				budgetReadOnly: isSavedRead(model.aiUsage),
				budgets: whenReady(aiUsage.value, monthBudgets),
				cancelBudget: p.part((el, event: string) => el.on(event, Message.BudgetCancelled())),
				chooseBudget: p.part((el, event: string) => el.on(event, Message.BudgetChoosing())),
				choosingBudget: model.choosingBudget,
				editBudget: p.part((el, event: string) =>
					el.on(event, (payload: unknown) => {
						if (Predicate.hasProperty(payload, 'text') && Predicate.isString(payload.text)) {
							return Message.BudgetEdited({amount: payload.text})
						}
						if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
							return Message.BudgetEdited({amount: payload.value})
						}
						return undefined
					})
				),
				editor: whenReady(model.budget, budget => ({...budget, label: payerName(budget.spendSource)})),
				focus: p.part((el, event: string, focus: Model['spendFocus']) => el.on(event, Message.SpendFocused({focus}))),
				grouped: p.part((el, event: string, group: NonNullable<Model['spendGroup']>) =>
					el.on(event, Message.SpendGrouped({group}))
				),
				measure: p.part((el, event: string, metric: Model['spendMetric']) =>
					el.on(event, Message.SpendMeasured({metric}))
				),
				metric: model.spendMetric,
				month: whenReady(aiUsage.value, value => DateTime.formatUtc(value.range.sampledAt, {month: 'long'})),
				openBudget: p.part((el, event: string, spendSource: NonNullable<Model['budget']>['spendSource']) =>
					el.on(event, Message.BudgetOpened({spendSource}))
				),
				pick: p.part((el, event: string) =>
					el.on(event, change => {
						if (!Predicate.hasProperty(change, 'selection')) return undefined
						if (Schema.is(SpendMetric)(change.selection)) return Message.SpendMeasured({metric: change.selection})
						if (Schema.is(SpendGroup)(change.selection)) return Message.SpendGrouped({group: change.selection})
						return undefined
					})
				),
				report: whenReady(aiUsage.value, value =>
					spendReport(value, periodOf(model.route), model.spendMetric, model.spendGroup, model.spendFocus)
				),
				rows: whenReady(aiUsage.value, payerRows),
				saveBudget: p.part((el, event: string) => el.on(event, Message.BudgetSaved()))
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
			// What the key sheet shows of what was typed: the button's words, the problem with it and whether it can be saved.
			dialog: pipe(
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
			),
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
					Array.map(serverRows(items, mcpUsage.value, connectNote), row => {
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
			toolbar: (accountCaption: boolean, signingOut: boolean) => {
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
						{
							disabled: signingOut,
							id: 'sign-out',
							label: 'Sign out',
							symbol: 'rectangle.portrait.and.arrow.right' as const
						}
					]
				})
				return {
					actions: [
						...Boolean.match(Array.isReadonlyArrayEmpty(items), {
							onFalse: () => [{id: 'options', label: 'Gateway controls', menu: items, symbol: 'ellipsis' as const}],
							onTrue: Array.empty
						}),
						{id: 'range', label: `Range: ${range}`, menu: timeFrameMenu(range, Function.identity), symbol: 'clock'},
						{id: 'copy', label: 'Copy MCP URL', symbol: 'doc.on.clipboard'}
					] satisfies readonly ToolbarAction[],
					choose
				}
			}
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
	update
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
