import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, slotCaption, slotIndex, ticksOf} from '@deslop/components/board'
import {Figure, countFormat} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {colors} from '@deslop/components/tokens'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {Row, stateMark} from '@deslop/components/web/row'
import {chartCell, figureSection, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {GatewayScreen} from '#app'

import {
	barsOf,
	callsOver,
	dollarTick,
	homeGroups,
	keyOver,
	lookupRead,
	problemOf,
	spanOf,
	spendAmount,
	spendParts
} from './screen.ts'
import type {Board, ListRead} from './screen.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import {keySpendSections, spendSections} from '#ai-proxy/web.ts'
import {serverState} from '#connections/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {serverDetail, serverMark} from '#connections/web.ts'
import {REPLACE} from '#entry/screen.ts'
import {directoryRow, rowAction} from '#figure/web.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

// What both columns draw from: the board over the range, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

// A figure its read has not answered.
const UNKNOWN = Figure.make({prefix: '', slot: 'none', unit: '', value: '—'})

// Bars over the board's slots under round gridlines, time along the foot; a tap or the arrow keys choose a slot, and a second tap on it the whole range again.
function boardChart(
	board: Board,
	screen: GatewayScreen,
	picked: Picked,
	options: {
		readonly format: (value: number) => string
		readonly height: MirrorOptions['height']
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = Option.getOrElse(picked.at, () => Number.decrement(board.length))
	return {
		down: [],
		...(Array.isReadonlyArrayNonEmpty(options.up) && {grid: options.format}),
		height: options.height,
		label: `${options.label}, last ${screen.directory.usagePeriod}`,
		moment: {index, text: momentLabel(board, screen.directory.usagePeriod, index)},
		picked: Option.getOrUndefined(picked.at),
		slots: board.length,
		ticks: ticksOf(board, screen.directory.usagePeriod),
		up: options.up,
		...(Predicate.isNotUndefined(picked.watch) && {watch: picked.watch})
	} satisfies MirrorOptions
}

function retryRows(h: WebHost, screen: GatewayScreen, reads: readonly ListRead<unknown>[]) {
	const failures = Array.getSomes(
		Array.map(reads, read =>
			Option.map(problemOf(read), problem =>
				Row.Root(h, {key: problem.text}).children(
					Row.Content(h).children(stateMark(h, 'error'), Row.Title(h, {text: problem.text, tone: 'error', wrap: true})),
					problem.retry && screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
				)
			)
		)
	)
	return Array.isReadonlyArrayNonEmpty(failures) && section(h, 'errors', '', failures)
}

function replaceKey(h: WebHost, screen: GatewayScreen, key: KeyRow) {
	return rowAction(h, {disabled: screen.busy || !screen.writable, label: REPLACE, name: key.name}, (el, event) =>
		screen.replace(el, event, key.provider)
	)
}

function keyState(key: KeyRow) {
	return Option.getOrUndefined(
		Option.map(key.flag, flag => ({label: flag.label, problem: key.problem, state: flag.state}))
	)
}

function connectServer(h: WebHost, screen: GatewayScreen, server: ServerRow) {
	return Option.getOrUndefined(
		Option.map(server.action, label =>
			rowAction(h, {disabled: screen.busy, label, name: server.name}, (el, event) =>
				screen.connect(el, event, server.id)
			)
		)
	)
}

// Filter just the server directory, without changing the open detail or its usage window.
export function home(h: WebHost, screen: GatewayScreen, directory: Directory) {
	// A range change keeps the old board until the next read. Never label old spend as the new range.
	const current = pipe(
		directory.board,
		Option.map(board => ({board, slots: spanOf(board, Option.none())})),
		Option.filter(() => screen.directory.usagePeriod === screen.directory.period)
	)
	// Each figure is drawn only from its own read: an AI read that failed leaves the keys at —, not at nothing spent.
	const spent = Option.filter(current, () => Option.isSome(screen.aiUsage.value))
	const called = Option.filter(current, () => Option.isSome(screen.mcpUsage.value))
	const shown = Option.map(shownPane(screen.directory.pane, directory), paneId)
	function target(pane: DirectoryPane) {
		return {
			current: Option.contains(shown, paneId(pane)),
			key: paneId(pane),
			target: {
				href: screen.directory.href(pane),
				open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
			}
		}
	}
	const query = String.toLowerCase(String.trim(screen.directory.serverQuery))
	const servers = Array.filter(directory.servers, server =>
		String.includes(String.toLowerCase(`${server.name} ${server.id} ${server.host}`), query)
	)
	const filtering = String.isNonEmpty(query)
	const groups = homeGroups(
		screen.directory.period,
		{keys: filtering ? [] : directory.keys, servers},
		{
			key: key => {
				const state = keyState(key)
				return directoryRow(h, {
					...target(DirectoryPane.cases.Key.make({provider: key.provider})),
					action: Predicate.isNotUndefined(state) && replaceKey(h, screen, key),
					figure: Option.match(spent, {
						onNone: () => UNKNOWN,
						onSome: found => spendAmount(keyOver(found.board, found.slots, key.provider))
					}),
					mark: LogoTile(h, {brand: key.provider}),
					masked: key.masked,
					name: key.name,
					state
				})
			},
			server: server =>
				directoryRow(h, {
					...target(DirectoryPane.cases.Server.make({id: server.id})),
					action: connectServer(h, screen, server),
					figure: Option.match(called, {
						onNone: () => UNKNOWN,
						onSome: found =>
							Figure.make({
								prefix: '',
								slot: 'none',
								unit: '',
								value: countFormat.format(callsOver(found.board, found.slots, server.id))
							})
					}),
					mark: serverMark(h, server),
					name: server.name,
					state: serverState(server),
					tools: countFormat.format(server.tools)
				})
		}
	)
	const count =
		Option.isSome(screen.servers.value) &&
		h.div
			.class('gateway-count')
			.attr('role', 'status')
			.children(
				`${servers.length} of ${directory.servers.length} ${directory.servers.length === 1 ? 'server' : 'servers'}`
			)
	return list(h, {
		key: 'home',
		rows: [
			retryRows(h, screen, [screen.servers, screen.keys, screen.aiUsage, screen.mcpUsage]),
			...Array.flatMap(groups, group => {
				const connections = group.key === 'servers'
				return [
					section(h, group.key, connections ? group.title : 'Provider', group.rows, {
						trailing: [
							h.span.children(connections ? 'Tools' : 'Key'),
							h.span.children(group.trailing),
							connections && h.span.children('Status')
						]
					}).class(connections ? 'gateway-servers' : 'gateway-keys'),
					connections && filtering && count
				]
			}),
			filtering &&
				Array.isReadonlyArrayEmpty(servers) &&
				h.div
					.class('gateway-no-results')
					.children(
						'No servers found',
						screen.directory.searchServers(Row.Action(h), 'click', () => Option.some('')).children('Clear search')
					),
			filtering && Array.isReadonlyArrayEmpty(servers) && count,
			...pipe(
				spent,
				Option.filter(() => !filtering),
				Option.match({
					onNone: Array.empty,
					onSome: found => spendSections(h, spendParts(screen.aiUsage.value, found.board, found.slots, Option.none()))
				})
			)
		]
	})
}

// A detail with nothing to show: one centred line once the lists it is looked up in answered; until then it waits, and a failed one says so with Retry.
function unavailable(lists: readonly ListRead<unknown>[], line: string) {
	return {
		content: Function.constUndefined,
		read: Option.getOrElse(lookupRead(lists), () => PaneRead.Failed({message: line, retry: false})),
		title: ''
	} satisfies ColumnOptions<never>
}

// A chart under its name and what one bar measures, such as "$ per 24 min", or the picked bar's moment.
function chartSection(h: WebHost, title: string, unit: string, chart: MirrorOptions) {
	return figureSection(
		h,
		'chart',
		title,
		chartCell(h, {
			...(Array.isReadonlyArrayEmpty(chart.up) && {caption: 'Nothing in this range'}),
			chart,
			total: Option.none()
		}),
		{trailing: unit}
	).class('gateway-wide')
}

// A chart failure leaves the credential or connection repair available, along with the last known tools.
function usageRows(
	h: WebHost,
	screen: GatewayScreen,
	directory: Directory,
	pane: DirectoryPane,
	title: string,
	picked: Picked
) {
	const board = Option.getOrUndefined(directory.board)
	if (Predicate.isUndefined(board)) return []
	const bars = barsOf(board, colors.ink2)
	const slots = spanOf(board, picked.at)
	const height = 'clamp(120px, 20dvh, 240px)'
	const per = slotCaption(board, screen.directory.usagePeriod, picked.at)
	return DirectoryPane.match(pane, {
		Key: key => {
			if (Option.isNone(screen.aiUsage.value)) return []

			return [
				keyOver(board, slots, key.provider).missing > 0 &&
					Row.Status(h, {tone: 'warning'}).children('Incomplete spend'),
				// The grid measures integer steps, so it is given millionths of a dollar.
				chartSection(
					h,
					'Spend',
					per,
					boardChart(board, screen, picked, {
						format: dollarTick,
						height,
						label: `${title} spend`,
						up: Array.map(bars.keys[key.provider] ?? [], bar => ({...bar, value: bar.value * 1_000_000}))
					})
				),
				...keySpendSections(h, spendParts(screen.aiUsage.value, board, slots, Option.some(key.provider)))
			]
		},
		Server: server => {
			if (Option.isNone(screen.mcpUsage.value)) return []
			return [
				chartSection(
					h,
					'Calls',
					per,
					boardChart(board, screen, picked, {
						format: value => countFormat.format(value),
						height,
						label: `${title} calls`,
						up: bars.servers[server.id] ?? []
					})
				)
			]
		}
	})
}

export function detail(h: WebHost, screen: GatewayScreen, directory: Directory) {
	const pane = Option.getOrUndefined(shownPane(screen.directory.pane, directory))
	if (Predicate.isUndefined(pane)) return unavailable([screen.keys, screen.servers], 'No keys or servers')
	const item = Option.getOrUndefined(
		DirectoryPane.match(pane, {
			Key: target =>
				pipe(
					directory.keys,
					Array.findFirst(key => key.provider === target.provider),
					Option.map(key => ({
						action: replaceKey(h, screen, key),
						attention: Option.map(key.problem, text => ({state: keyState(key)?.state ?? 'error', text})),
						lead: LogoTile(h, {brand: key.provider}),
						names: [],
						reads: [screen.keys, screen.aiUsage],
						status: Option.none<View.Input<never>>(),
						subtitle: key.masked,
						title: key.name
					}))
				),
			Server: target =>
				pipe(
					directory.servers,
					Array.findFirst(server => server.id === target.id),
					Option.map(server => {
						const state = serverState(server)
						const healthy = state.state === 'healthy'
						return {
							action: connectServer(h, screen, server),
							// Why it needs him, in full, with the one action that answers it.
							attention: healthy
								? Option.none()
								: Option.some({state: state.state, text: Option.getOrElse(server.problem, () => state.label)}),
							lead: serverMark(h, server),
							names: server.names,
							reads: [screen.servers, screen.mcpUsage],
							status: healthy ? Option.some<View.Input<never>>(Row.State(h, state.state, state.label)) : Option.none(),
							subtitle: server.host,
							title: server.name
						}
					})
				)
		})
	)
	if (Predicate.isUndefined(item)) {
		return unavailable(
			DirectoryPane.match(pane, {Key: () => [screen.keys], Server: () => [screen.servers]}),
			'Not found'
		)
	}
	const selected = {item, pane}
	function rows(picked: Picked) {
		return list(h, {
			columns: true,
			key: paneId(selected.pane),
			rows: [
				Option.getOrUndefined(
					Option.map(selected.item.attention, attention =>
						section(
							h,
							'attention',
							'',
							Row.Root(h, {key: 'attention'}).children(
								Row.Content(h).children(
									stateMark(h, attention.state),
									Row.Title(h, {text: attention.text, tone: attention.state, wrap: true})
								),
								selected.item.action
							)
						).class('gateway-wide')
					)
				),
				retryRows(h, screen, selected.item.reads),
				...usageRows(h, screen, directory, selected.pane, selected.item.title, picked),
				...serverDetail(h, selected.item.names)
			]
		})
	}
	return {
		content: () =>
			Option.match(directory.board, {
				onNone: () => rows({at: Option.none(), watch: undefined}),
				// The board's slot a tap chose, kept by the chart's state, drives the chart and every figure under it.
				onSome: board =>
					BoardState(h, {
						key: `detail:${paneId(pane)}`,
						props: {first: board.first, range: screen.directory.usagePeriod},
						view: state =>
							rows({
								at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => slotIndex(board, slot)),
								watch: state.watch
							})
					})
			}),
		// The action sits with what it answers; a key with nothing wrong keeps Replace in its header.
		controls: Option.isSome(item.attention) ? undefined : item.action,
		lead: item.lead,
		read: READY,
		status: Option.getOrUndefined(item.status),
		subtitle: item.subtitle,
		title: item.title
	} satisfies ColumnOptions<never>
}
