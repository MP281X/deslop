import {Array, Function, Option, Redacted, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import {chooseToolbar, listSelection, signOutChoice} from '@deslop/components/model'
import type {PaneLeaf, ToolbarActionOptions, ToolbarOptions} from '@deslop/components/model'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {selection} from '@deslop/runtime/client/workspace'

import type {Entry} from './reads.ts'
import {GatewayReads, GatewayRoute, navigation, periodOf, selectedProvider} from './reads.ts'

import {keyChart, spendRows} from '#ai-metering/screen.ts'
import type {AiProvider} from '#ai-proxy/contract.ts'
import {keyRows} from '#ai-proxy/screen.ts'
import type {ServerId} from '#connections/contract.ts'
import {serverRows} from '#connections/screen.ts'
import {
	connectionFeedback,
	definition,
	DirectoryPane,
	Message,
	paneFromId,
	paneId,
	paneOf,
	update
} from '#gateway/screen.ts'
import {listWaits, readPane} from '#usage/screen.ts'

function readEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: Entry) => Message) {
	return (payload: unknown) => Option.getOrUndefined(Option.map(text(payload), value => message(Redacted.make(value))))
}

const Screen = definition.make({
	init: initial => ({
		account: AsyncResult.initial(),
		aiUsage: AsyncResult.initial(),
		busy: false,
		connectFeedback: Option.none(),
		entryDraft: Option.none(),
		entryFocused: false,
		fieldError: Option.none(),
		fieldVersion: 0,
		keyUsage: AsyncResult.initial(),
		keys: AsyncResult.initial(),
		mcpUsage: AsyncResult.initial(),
		route: initial.props.route,
		savedSignOut: false,
		servers: AsyncResult.initial(),
		usagePeriod: periodOf(initial.props.route)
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
				if (request.id !== 'submit-entry') return Message.Chosen(request)
				return Option.match(model.entryDraft, {
					onNone: () => Message.Chosen(request),
					onSome: entry => Message.SubmitField({entry})
				})
			})
		)
		const pane = paneOf(model.route)

		return {
			adding: model.busy && !Option.exists(model.connectFeedback, feedback => feedback.outcome === 'connecting'),
			aiUsage: {...aiUsage, spend: Option.map(aiUsage.value, spendRows)},
			back: p.part((el, event: string) => el.on(event, Message.Back())),
			busy: model.busy,
			connect: p.part((el, event: string, id: ServerId) => el.on(event, Message.Perform({id}))),
			directory: {
				// The row a native list's selection opens, or none after Back.
				chosen: p.part((el, event: string) =>
					el.on(event, payload =>
						Option.getOrUndefined(
							Option.map(listSelection(payload), id =>
								Option.match(paneFromId(id), {
									onNone: () => Message.DirectoryBack(),
									onSome: chosen => Message.DirectoryOpened({pane: chosen})
								})
							)
						)
					)
				),
				draft: Option.match(model.entryDraft, {onNone: Function.constant(''), onSome: Redacted.value}),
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
									Key: key => ({key: Option.some(key.provider), period: Option.some(range)}),
									Server: server => ({period: Option.some(range), server: Option.some(server.id)})
								}),
								list: pipe(
									model.route,
									Option.liftPredicate(GatewayRoute.isAnyOf(['Home'])),
									Option.flatMap(route => route.search.list)
								)
							}
						})
					),
				key: {...keyUsage, report: Option.map(keyUsage.value, value => keyChart(value, range))},
				open: p.part((el, event: string, item: DirectoryPane) => el.on(event, Message.DirectoryOpened({pane: item}))),
				pane,
				period: range,
				selection: selection(p, {
					back: Message.DirectoryBack(),
					id: Option.map(pane, paneId),
					open: Option.isSome(pane),
					select: () => Message.DirectoryBack()
				}),
				submit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readEntry(text, entry => Message.SubmitField({entry}))
					)
				),
				// The range the usage drawn was read for, the last one until a new range's first read arrives.
				usagePeriod: model.usagePeriod
			},
			fieldError: model.fieldError,
			fieldVersion: String.String(model.fieldVersion),
			// The home draws the keys and servers over time; a chosen key or server, or the full list, leaves it.
			home: {
				open:
					GatewayRoute.isAnyOf(['Home'])(model.route) && Option.isNone(pane) && Option.isNone(model.route.search.list)
			},
			keys: {...keys, loading: waiting && keys.loading, rows: Option.map(keys.value, keyRows)},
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
				problem: isSavedRead(model.servers) ? Option.some(SAVED_VIEW) : servers.problem,
				rows: Option.map(servers.value, items =>
					Array.map(serverRows(items, connectionFeedback(model)), row => {
						if (isSavedRead(model.servers)) return {...row, action: Option.none<string>()}
						return row
					})
				)
			},
			toolbar: (accountCaption: boolean, signingOut: boolean) => {
				const account =
					Option.exists(AsyncResult.value(model.account), viewer => viewer.signOut) || model.savedSignOut
						? [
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
						: Array.empty()
				return {
					actions: [
						...(Array.isReadonlyArrayEmpty(account)
							? Array.empty<ToolbarActionOptions>()
							: [{id: 'options', label: 'Gateway controls', menu: account, symbol: 'ellipsis' as const}])
					] satisfies readonly ToolbarActionOptions[],
					choose
				}
			}
		}
	},
	subscriptions: state => {
		const period = periodOf(state.model.route)
		const home = GatewayRoute.isAnyOf(['Home'])(state.model.route)
		const provider = selectedProvider(state.model.route)
		return [
			Router.subscription(GatewayRoute, state.model.route, route => Message.Route({route})),
			home &&
				(Option.isSome(state.model.route.search.connection) || Option.isSome(state.model.route.search.outcome)) &&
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
				Option.getOrUndefined(
					Option.map(provider, selected =>
						Subscription.make('key-usage', [period, selected], key =>
							observeRead(
								GatewayReads.useSync(reads => reads.keyUsage({period: key[0], provider: key[1]})),
								result => Message.KeyUsage({period: key[0], provider: key[1], result})
							)
						)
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
	mark: Option.Option<string>
	pasteField: (host: H, screen: GatewayScreen) => PaneLeaf<C>
}

export type GatewayScreen = Omit<AppScreen<Component.Headless.Parts<typeof Screen>>, 'toolbar'> & {
	readonly signOutProblem: Option.Option<string>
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
				return {actions: toolbar.actions, choose: signOutChoice(toolbar.choose, accountSignOut.pressWhen)}
			}
		})
	})
}
