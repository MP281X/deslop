import {Array, Function, Option, Redacted, Schema, Stream, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import {accountMenu, chooseRow, chooseToolbar, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import {signOutAccount} from '@deslop/runtime/client/sign-out'
import {savedNotice, isSavedRead} from '@deslop/runtime/client/snapshot'
import {selection} from '@deslop/runtime/client/workspace'

import type {Entry} from './reads.ts'
import {GatewayReads, GatewayRoute, navigation, periodOf} from './reads.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'
import {keyRows} from '#ai-proxy/screen.ts'
import type {ServerId} from '#connections/contract.ts'
import {serverRows} from '#connections/screen.ts'
import {
	connectionFeedback,
	definition,
	DirectoryPane,
	GatewayChoice,
	Message,
	paneFromId,
	paneId,
	paneOf,
	update,
	writable
} from '#gateway/screen.ts'
import {readPane} from '#usage/screen.ts'

function readEntry(text: Parameters<ToolbarOptions['choose']>[2], message: (entry: Entry) => Message) {
	return (payload: unknown) => Option.getOrUndefined(Option.map(text(payload), value => message(Redacted.make(value))))
}

const Screen = definition.make({
	init: initial => ({
		account: AsyncResult.initial(),
		aiUsage: AsyncResult.initial(),
		busy: false,
		connectErrors: {},
		connectFeedback: Option.none(),
		entryDraft: Option.none(),
		entrySheet: Option.none(),
		fieldError: Option.none(),
		fieldVersion: 0,
		keys: AsyncResult.initial(),
		mcpUsage: AsyncResult.initial(),
		route: initial.props.route,
		savedSignOut: false,
		serverQuery: '',
		servers: AsyncResult.initial(),
		usagePeriod: periodOf(initial.props.route),
		writes: {count: 0, feedback: 'success' as const}
	}),
	parts: (p, model) => {
		const keys = readPane(model.keys, 'AI keys')
		const servers = readPane(model.servers, 'MCP servers')
		const aiUsage = readPane(model.aiUsage, 'AI spend')
		const mcpUsage = readPane(model.mcpUsage, 'MCP usage')
		const range = periodOf(model.route)
		const choose = p.part(
			chooseToolbar(GatewayChoice, choice => {
				if (choice.id !== 'submit-entry') return Message.Chosen({id: choice.id})
				return Option.getOrUndefined(Option.map(model.entryDraft, entry => Message.SubmitField({entry})))
			})
		)
		const pane = paneOf(model.route)
		const saved = isSavedRead(model.servers)
		const live = writable(model)
		const listed = Option.isSome(keys.value) || Option.isSome(servers.value)

		return {
			adding: model.busy && !Option.exists(model.connectFeedback, feedback => feedback.outcome === 'connecting'),
			aiUsage,
			back: p.part((el, event: string) => el.on(event, Message.Back())),
			busy: model.busy,
			connect: p.part((el, event: string, id: ServerId) => el.on(event, Message.Perform({id}))),
			// The server a Reconnect waits on: its row dims in place with a spinner, every other row stays usable.
			connecting: pipe(
				model.connectFeedback,
				Option.filter(feedback => model.busy && feedback.outcome === 'connecting'),
				Option.map(Struct.get('id'))
			),
			directory: {
				// The row a native list's selection opens, or none after Back.
				chosen: p.part(
					chooseRow<Message>({
						back: Message.DirectoryBack(),
						open: id =>
							Option.some(
								Option.match(paneFromId(id), {
									onNone: () => Message.DirectoryBack(),
									onSome: chosen => Message.DirectoryOpened({pane: chosen})
								})
							)
					})
				),
				dismissSheet: p.part((el, event: string) => el.on(event, Message.EntrySheet({sheet: Option.none()}))),
				draft: Option.match(model.entryDraft, {onNone: Function.constant(''), onSome: Redacted.value}),
				edit: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(
						event,
						readEntry(text, entry => Message.EntryEdited({entry}))
					)
				),
				entrySheet: model.entrySheet,
				// Where each key or server opens from here, for the web's links: the full list stays behind it when it is open.
				href: (item: DirectoryPane) =>
					GatewayRoute.print(
						GatewayRoute.Home({
							search: {
								...DirectoryPane.match(item, {
									Key: key => ({key: Option.some(key.provider), period: Option.some(range)}),
									Server: server => ({period: Option.some(range), server: Option.some(server.id)})
								})
							}
						})
					),
				lists: {
					empty:
						Option.isNone(pane) &&
						Option.exists(keys.value, Array.isReadonlyArrayEmpty) &&
						Option.exists(servers.value, Array.isReadonlyArrayEmpty) &&
						!Option.exists(aiUsage.value, usage => Array.isReadonlyArrayNonEmpty(usage.report.series)),
					note: saved && listed ? savedNotice(model.servers) : Option.none<string>(),
					read: listed
						? READY
						: pipe(
								[keys.read, servers.read],
								Array.findFirst(PaneRead.is('Failed')),
								Option.getOrElse(() => LOADING)
							)
				},
				open: p.part((el, event: string, item: DirectoryPane) => el.on(event, Message.DirectoryOpened({pane: item}))),
				pane,
				period: range,
				searchServers: p.part((el, event: string, text: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(event, (payload: unknown) =>
						Option.getOrUndefined(Option.map(text(payload), query => Message.SearchServers({query})))
					)
				),
				selection: selection(p, {
					back: Message.DirectoryBack(),
					id: Option.map(pane, paneId),
					open: Option.isSome(pane),
					select: () => Message.DirectoryBack()
				}),
				serverQuery: model.serverQuery,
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
			keys: {...keys, rows: Option.map(keys.value, keyRows)},
			mcpUsage,
			// A sign-in gates the whole page; an RPC's access denial belongs to its pane.
			reads: [
				model.account,
				...Array.filter([model.keys, model.servers, model.aiUsage, model.mcpUsage], read =>
					Option.exists(AsyncResult.cause<unknown, unknown>(read), needsSignInCause)
				)
			],
			// A key's Replace, from its row or its page: the sheet opens for that provider.
			replace: p.part((el, event: string, provider: AiProvider) => el.on(event, Message.ReplaceKey({provider}))),
			routeMissing: !GatewayRoute.isAnyOf(['Home'])(model.route),
			servers: {
				...servers,
				rows: Option.map(servers.value, items => {
					const rows = serverRows(items, connectionFeedback(model))
					// Without live access a server cannot be signed in to from here.
					return live ? rows : Array.map(rows, row => ({...row, action: Option.none()}))
				})
			},
			signOutAccount: signOutAccount({account: model.account, saved: model.savedSignOut}),
			toolbarChoose: choose,
			// Adding, replacing and connecting wait for live access.
			writable: live,
			writes: model.writes
		}
	},
	subscriptions: state => {
		const period = periodOf(state.model.route)
		const home = GatewayRoute.isAnyOf(['Home'])(state.model.route)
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
	name: 'Gateway',
	props: Schema.Struct({route: GatewayRoute}),
	screen: Screen,
	workspace: navigation.layer
})

export type GatewayScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {
	readonly signOutProblem: Option.Option<string>
	readonly toolbar: ToolbarOptions
}

export function GatewayApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: GatewayScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		view(h, {
			...screen,
			signOutProblem: screen.accountSignOut.problem,
			toolbar: {
				actions: accountMenu({account: screen.signOutAccount, app: 'Gateway', pending: screen.accountSignOut.pending}),
				choose: signOutChoice(screen.toolbarChoose, screen.accountSignOut.pressWhen)
			}
		})
	)
}
