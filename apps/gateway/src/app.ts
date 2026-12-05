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
import {Router, Subscription} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import {chooseToolbar} from '@deslop/components/model'
import type {Absent, PaneLeaf, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {observe} from '@deslop/runtime/client/atom'
import {needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {timeFrameMenu} from '@deslop/runtime/shared/time'

import type {Entry} from './reads.ts'
import {GatewayReads, GatewayRoute, navigation, periodOf, selectedProvider} from './reads.ts'

import {keyChart, monthBudgets, payerName, payerRows, providerTotals} from '#ai-metering/screen.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {keyRows} from '#ai-proxy/screen.ts'
import type {ServerId} from '#connections/contract.ts'
import {serverRows} from '#connections/screen.ts'
import {connectionFeedback, definition, DirectoryPane, Message, paneId, paneOf, update} from '#gateway/screen.ts'
import type {Model} from '#gateway/screen.ts'
import {listWaits, readPane} from '#usage/screen.ts'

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
		entryDraft: undefined,
		entryFocused: false,
		fieldError: undefined,
		fieldVersion: 0,
		keyUsage: AsyncResult.initial(),
		keys: AsyncResult.initial(),
		ledgerOpen: false,
		mcpUsage: AsyncResult.initial(),
		route: initial.props.route,
		servers: AsyncResult.initial()
	}),
	parts: (p, model) => {
		const keys = readPane(model.keys, 'AI keys')
		const servers = readPane(model.servers, 'MCP servers')
		const aiUsage = readPane(model.aiUsage, 'AI spend')
		const mcpUsage = readPane(model.mcpUsage, 'MCP usage')
		const waiting = listWaits(keys, servers)
		const range = periodOf(model.route)
		const keyUsage = readPane(model.keyUsage, 'key usage')
		const choose = p.part(
			chooseToolbar<Message>(request => {
				if (request.id === 'submit-entry' && model.entryDraft !== undefined) {
					return Message.SubmitField({entry: model.entryDraft})
				}
				return Message.Chosen(request)
			})
		)
		const pane = paneOf(model.route)

		return {
			adding: model.busy && model.connectFeedback?.outcome !== 'connecting',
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
				month: whenReady(aiUsage.value, value => DateTime.formatUtc(value.range.sampledAt, {month: 'long'})),
				openBudget: p.part((el, event: string, spendSource: NonNullable<Model['budget']>['spendSource']) =>
					el.on(event, Message.BudgetOpened({spendSource}))
				),
				providers: whenReady(aiUsage.value, providerTotals),
				rows: whenReady(aiUsage.value, payerRows),
				saveBudget: p.part((el, event: string) => el.on(event, Message.BudgetSaved()))
			},
			back: p.part((el, event: string) => el.on(event, Message.Back())),
			busy: model.busy,
			connect: p.part((el, event: string, id: ServerId) => el.on(event, Message.Perform({id}))),
			copyFeedback: model.copyFeedback,
			directory: {
				draft: whenReady(model.entryDraft, Redacted.value) ?? '',
				edit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readEntry(text, entry => Message.EntryEdited({entry}))
					)
				),
				focus: p.part((el, event: string, focused: boolean) => el.on(event, Message.EntryFocused({focused}))),
				focused: model.entryFocused,
				// Where each key or server opens from here, for the web's links: the full list stays behind it when it is open.
				href: (item: DirectoryPane) =>
					GatewayRoute.print(
						GatewayRoute.Home({
							search: {
								...DirectoryPane.match(item, {
									Key: key => ({key: key.provider, period: range}),
									Server: server => ({period: range, server: server.id})
								}),
								list: pipe(
									Option.liftPredicate(model.route, GatewayRoute.isAnyOf(['Home'])),
									Option.flatMap(route => Option.fromUndefinedOr(route.search.list)),
									Option.getOrUndefined
								)
							}
						})
					),
				key: {...keyUsage, report: whenReady(keyUsage.value, value => keyChart(value, range))},
				open: p.part((el, event: string, item: DirectoryPane) => el.on(event, Message.DirectoryOpened({pane: item}))),
				pane,
				period: range,
				selection: selection(p, {
					back: Message.DirectoryBack(),
					id: whenReady(pane, paneId),
					open: pane !== undefined,
					select: () => Message.DirectoryBack()
				}),
				submit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readEntry(text, entry => Message.SubmitField({entry}))
					)
				)
			},
			fieldError: model.fieldError,
			fieldVersion: String.String(model.fieldVersion),
			// The home draws the keys and servers over time; a chosen key or server, or the full list, leaves it.
			home: {
				open: GatewayRoute.isAnyOf(['Home'])(model.route) && pane === undefined && model.route.search.list === undefined
			},
			keys: {...keys, loading: waiting && keys.loading, rows: whenReady(keys.value, keyRows)},
			ledger: {close: p.part((el, event: string) => el.on(event, Message.LedgerClosed())), open: model.ledgerOpen},
			mcpUsage,
			// A sign-in gates the whole page; an RPC's access denial belongs to its pane.
			reads: [
				model.account,
				...Array.filter([model.keys, model.servers, model.aiUsage, model.mcpUsage, model.keyUsage], read =>
					Option.exists(AsyncResult.cause<unknown, unknown>(read), needsSignInCause)
				)
			],
			routeMissing: !GatewayRoute.isAnyOf(['Home'])(model.route),
			servers: {
				...servers,
				loading: waiting && servers.loading,
				problem: Boolean.match(isSavedRead(model.servers), {
					onFalse: () => servers.problem,
					onTrue: Function.constant(SAVED_VIEW)
				}),
				rows: whenReady(servers.value, items =>
					Array.map(serverRows(items, mcpUsage.value, connectionFeedback(model)), row => {
						if (isSavedRead(model.servers)) return Struct.omit(row, ['action'])
						return row
					})
				)
			},
			toolbar: (accountCaption: boolean, signingOut: boolean) => ({
				actions: [
					{
						id: 'options',
						label: 'Gateway controls',
						menu: [
							{id: 'ledger', label: 'Provider totals & budgets', palette: true},
							...Boolean.match(
								Option.exists(AsyncResult.value(model.account), viewer => viewer.signOut) ||
									model.savedSignOut === true,
								{
									onFalse: Array.empty,
									onTrue: () => [
										...Option.toArray(
											pipe(
												AsyncResult.value(model.account),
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
								}
							)
						],
						symbol: 'ellipsis'
					},
					{
						id: 'range',
						label: `Range: ${range}`,
						menu: Array.map(timeFrameMenu(range, Function.identity), item => ({...item, palette: true})),
						symbol: 'clock'
					},
					{id: 'copy', label: 'Copy MCP URL', palette: true, symbol: 'doc.on.clipboard'}
				] satisfies readonly ToolbarAction[],
				choose
			})
		}
	},
	subscriptions: state => {
		const period = periodOf(state.model.route)
		const home = GatewayRoute.isAnyOf(['Home'])(state.model.route)
		const provider = selectedProvider(state.model.route)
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
				provider !== undefined &&
				Subscription.make('key-usage', [period, provider], key =>
					observeRead(
						GatewayReads.useSync(reads => reads.keyUsage({period: key[0], provider: key[1]})),
						result => Message.KeyUsage({period: key[0], provider: key[1], result})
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
	screen: Screen,
	workspace: navigation.layer
})

// The hosts draw the cost trace, marks and field; the directory keeps their shared model and layout.
export type GatewayUi<H, C, S> = Components<H, C, S> & {
	// The home: keys and servers over time.
	board: (host: H, screen: GatewayScreen) => S
	logos: Record<AiProvider, string>
	mark: string | Absent
	pasteField: (host: H, screen: GatewayScreen) => PaneLeaf<C>
}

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
