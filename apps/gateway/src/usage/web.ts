import {Array, Function, Number, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, slotCaption, slotIndex, ticksOf} from '@deslop/components/board'
import {Figure, compactCountFormat, countFormat, percentFigure} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {colors, stateTone} from '@deslop/components/tokens'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter, stateMark} from '@deslop/components/web/row'
import {chartCell, figureSection, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {GatewayScreen} from '#app'

import {
	barsOf,
	callsOver,
	dollarTick,
	keyOver,
	lookupRead,
	problemOf,
	spanOf,
	spendAmount,
	spendLabel,
	spendParts,
	tokensLabel,
	totalOver
} from './screen.ts'
import type {Board, KeyUse, ListRead} from './screen.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import {keySpendSections, spendSections} from '#ai-proxy/web.ts'
import {EXPIRED, serverState} from '#connections/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {serverDetail, serverMark, serverRow} from '#connections/web.ts'
import {REPLACE} from '#entry/screen.ts'
import {gatewayRow, rowAction} from '#figure/web.ts'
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

function signIn(h: WebHost, screen: GatewayScreen, server: ServerRow) {
	return Option.getOrUndefined(
		Option.map(server.action, label =>
			rowAction(h, {disabled: screen.busy, label, name: server.name}, (el, event) =>
				screen.connect(el, event, server.id)
			)
		)
	)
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

// What the whole range spent, said once over the list: "~$0.03 estimated · 81.9K tokens".
function summaryOf(use: KeyUse) {
	const spent = spendLabel(use)
	return `${use.costUncertain ? `${spent} estimated` : spent} · ${tokensLabel(use)} tokens`
}

// The home: a list read that failed, what the range spent, then every key and server on one row with its state and its bar, then the spend by app and by model.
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
	function keySpend(key: KeyRow) {
		return Option.map(spent, found => keyOver(found.board, found.slots, key.provider))
	}
	function serverCalls(server: ServerRow) {
		return Option.map(called, found => callsOver(found.board, found.slots, server.id))
	}
	const mostSpent = Array.reduce(Array.getSomes(Array.map(directory.keys, keySpend)), 1e-9, (peak, use) =>
		Number.max(peak, use.cost)
	)
	const mostCalled = Array.reduce(Array.getSomes(Array.map(directory.servers, serverCalls)), 1, Number.max)
	function target(pane: DirectoryPane) {
		return {
			current: Option.contains(shown, paneId(pane)),
			target: {
				href: screen.directory.href(pane),
				open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
			}
		}
	}
	return list(h, {
		key: 'home',
		rows: [
			retryRows(h, screen, [screen.servers, screen.keys, screen.aiUsage, screen.mcpUsage]),
			...Option.toArray(
				Option.map(spent, found =>
					h.p
						.key('summary')
						.class('gateway-summary')
						.children(summaryOf(totalOver(found.board, found.slots)))
				)
			),
			Array.isReadonlyArrayNonEmpty(directory.keys) &&
				section(
					h,
					'keys',
					'Keys',
					Array.map(directory.keys, key => {
						const pane = DirectoryPane.cases.Key.make({provider: key.provider})
						return gatewayRow(h, {
							...target(pane),
							action: Option.isSome(key.problem) ? replaceKey(h, screen, key) : undefined,
							amount: Option.match(keySpend(key), {
								onNone: () => ({figure: UNKNOWN, fraction: 0}),
								onSome: use => ({figure: spendAmount(use), fraction: use.cost / mostSpent})
							}),
							brand: key.provider,
							key: paneId(pane),
							mark: LogoTile(h, {brand: key.provider}),
							name: key.name,
							state: keyState(key),
							tail: key.tail
						})
					}),
					{trailing: 'Spend'}
				),
			Array.isReadonlyArrayNonEmpty(directory.servers) &&
				section(
					h,
					'servers',
					'Servers',
					Array.map(directory.servers, server => {
						const pane = DirectoryPane.cases.Server.make({id: server.id})
						return serverRow(h, server, {
							...target(pane),
							action: signIn(h, screen, server),
							calls: serverCalls(server),
							key: paneId(pane),
							most: mostCalled
						})
					}),
					{trailing: 'Calls'}
				),
			...Option.match(spent, {
				onNone: Array.empty,
				onSome: found => spendSections(h, spendParts(screen.aiUsage.value, found.board, found.slots, Option.none()))
			})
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

// The pane's figures straight on the canvas, each under its label.
function metrics(h: WebHost, items: readonly {readonly label: string; readonly value: View.Input<never>}[]) {
	return h.div
		.key('metrics')
		.class('split-kpis gateway-metrics')
		.children(
			Array.map(items, item =>
				h.div.key(item.label).class('split-kpi').children(h.small.children(item.label), h.strong.children(item.value))
			)
		)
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
			const use = keyOver(board, slots, key.provider)
			const total = totalOver(board, slots).cost
			const share = total > 0 ? use.cost / total : 0
			return [
				metrics(h, [
					{label: use.costUncertain ? 'Estimated spend' : 'Spend', value: Row.Figure(h, spendAmount(use))},
					{label: 'Tokens', value: tokensLabel(use)},
					{
						label: 'Share of spend',
						value: [
							meter(h, share, {brand: key.provider, ring: 20, thickness: 0.3}),
							Row.Figure(h, percentFigure(share * 100))
						]
					},
					...(use.missing > 0 ? [{label: 'Incomplete', value: countFormat.format(use.missing)}] : [])
				]),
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
			const tools = pipe(
				directory.servers,
				Array.findFirst(found => found.id === server.id),
				Option.map(found => found.names.length),
				Option.getOrElse(Function.constant(0))
			)
			return [
				metrics(h, [
					{label: 'Calls', value: compactCountFormat.format(callsOver(board, slots, server.id))},
					{label: 'Tools', value: countFormat.format(tools)}
				]),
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
						lead: LogoTile(h, {brand: key.provider}),
						names: [],
						problem: key.problem,
						reads: [screen.keys, screen.aiUsage],
						state: keyState(key),
						subtitle: key.tail,
						title: key.name
					}))
				),
			Server: target =>
				pipe(
					directory.servers,
					Array.findFirst(server => server.id === target.id),
					Option.map(server => ({
						action: signIn(h, screen, server),
						lead: serverMark(h, server),
						names: server.names,
						problem: Option.filter(server.problem, text => text !== EXPIRED && text !== serverState(server).label),
						reads: [screen.servers, screen.mcpUsage],
						state: serverState(server),
						subtitle: server.host,
						title: server.name
					}))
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
					Option.map(selected.item.problem, problem =>
						section(
							h,
							'attention',
							'',
							Row.Root(h, {key: 'attention'}).children(
								Row.Content(h).children(
									stateMark(h, selected.item.state?.state ?? 'error'),
									Row.Title(h, {text: problem, tone: stateTone(selected.item.state?.state ?? 'error'), wrap: true})
								)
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
		controls: Predicate.isTagged(pane, 'Server')
			? h.span.class('gateway-detail-action').children(item.action)
			: item.action,
		lead: item.lead,
		read: READY,
		status: Predicate.isUndefined(item.state)
			? undefined
			: Row.State(h, item.state.state, item.state.label).attr('title', Option.getOrUndefined(item.state.problem)),
		subtitle: item.subtitle,
		title: item.title
	} satisfies ColumnOptions<never>
}
