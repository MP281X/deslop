import {Number, Array, Function, Option, Predicate, Tuple, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {countFormat, usdOf} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {colors} from '@deslop/components/styles'
import {kpiStrip} from '@deslop/components/web/hero'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {chartCell, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {summaryPlot} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {GatewayScreen} from '#app'

import {
	barsOf,
	callsOver,
	indexOf,
	keyOver,
	lookupRead,
	problemOf,
	spanOf,
	spendDetail,
	spendLabel,
	spendParts,
	tokensLabel,
	totalOver
} from './screen.ts'
import type {Board, ListRead} from './screen.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import {spendSections} from '#ai-proxy/web.ts'
import type {ServerRow} from '#connections/screen.ts'
import {serverDetail} from '#connections/web.ts'
import {compactRow, counted, inlineAction, keyMark} from '#figure/web.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

// What both columns draw from: the board over the range, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

// The board's slot a tap chose, kept by the chart's state, around a column's content.
function picking(
	h: WebHost,
	key: string,
	screen: GatewayScreen,
	board: Board,
	view: (picked: Picked) => View.Content<never>
) {
	return BoardState(h, {
		key,
		props: {first: board.first, range: screen.directory.usagePeriod},
		view: state =>
			view({at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot)), watch: state.watch})
	})
}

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
		grid: options.format,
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

// The shared grid measures integer steps, so give it millionths of a dollar.
function spendChart(
	board: Board,
	screen: GatewayScreen,
	picked: Picked,
	bars: readonly MirrorBar[],
	title: string,
	height: MirrorOptions['height']
) {
	return boardChart(board, screen, picked, {
		format: value => (value > 0 && value < 10_000 ? `$${value / 1_000_000}` : usdOf(value / 1_000_000)),
		height,
		label: `${title} spend`,
		up: Array.map(bars, bar => ({...bar, value: bar.value * 1_000_000}))
	})
}

function retryRows(h: WebHost, screen: GatewayScreen, reads: readonly ListRead<unknown>[]) {
	const failures = Array.getSomes(
		Array.map(reads, read =>
			Option.map(problemOf(read), problem =>
				Row.Root(h, {key: problem.text})
					.class('gateway-line')
					.children(
						Row.Content(h)
							.class('gateway-line-content')
							.children(Row.Title(h, {text: problem.text, tone: 'error', wrap: true}).class('gateway-line-title')),
						problem.retry && screen.retry(Row.Action(h, {prominent: 'gateway'}), 'click').children('Retry')
					)
			)
		)
	)
	return Array.isReadonlyArrayNonEmpty(failures) && section(h, 'errors', '', failures)
}

function reconnect(h: WebHost, screen: GatewayScreen, server: ServerRow) {
	return Option.getOrUndefined(
		Option.map(server.action, label =>
			inlineAction(h, {disabled: screen.busy, label, name: server.name, symbol: 'arrow.clockwise'}, (el, event) =>
				screen.connect(el, event, server.id)
			)
		)
	)
}

function replaceKey(h: WebHost, screen: GatewayScreen, key: KeyRow) {
	return inlineAction(
		h,
		{disabled: screen.busy || !screen.writable, label: 'Replace', name: key.name, symbol: 'lock'},
		(el, event) => screen.replace(el, event, key.provider)
	)
}

// The home: a list read that failed, the spend beside its bars, every key and server on one line with its number or, where it needs him, a word why and the action that answers it, then the same spend by app and by model.
export function home(h: WebHost, screen: GatewayScreen, directory: Directory) {
	function rows(picked: Picked) {
		const span = Option.map(directory.board, board => ({board, slots: spanOf(board, picked.at)}))
		// Each figure is drawn only from its own read: an AI read that failed leaves the keys at —, not at nothing spent.
		const spent = Option.filter(span, () => Option.isSome(screen.aiUsage.value))
		const called = Option.filter(span, () => Option.isSome(screen.mcpUsage.value))
		return [
			retryRows(h, screen, [screen.servers, screen.keys, screen.aiUsage, screen.mcpUsage]),
			...Option.toArray(
				Option.map(spent, found => {
					const use = totalOver(found.board, found.slots)
					return h.div
						.key('summary')
						.class('summary-plot')
						.style(summaryPlot)
						.children(
							h.div.children(h.strong.children(spendLabel(use)), h.small.children(spendDetail(use))),
							chartCell(h, {
								chart: {
									...spendChart(
										found.board,
										screen,
										picked,
										barsOf(found.board, colors.accent.gateway).up,
										'AI',
										'52px'
									),
									summary: true
								},
								total: Option.none()
							})
						)
				})
			),
			Array.isReadonlyArrayNonEmpty(directory.keys) &&
				counted(
					h,
					'keys',
					'Keys',
					'Spend',
					Array.map(directory.keys, key =>
						compactRow(h, screen, DirectoryPane.cases.Key.make({provider: key.provider}), {
							action: Option.map(key.problem, () => replaceKey(h, screen, key)),
							flag: key.flag,
							mark: keyMark(h),
							name: key.name,
							note: Option.some(key.tail),
							problem: key.problem,
							value: Option.match(spent, {
								onNone: Function.constant('—'),
								onSome: found => spendLabel(keyOver(found.board, found.slots, key.provider))
							})
						})
					)
				),
			Array.isReadonlyArrayNonEmpty(directory.servers) &&
				counted(
					h,
					'servers',
					'Servers',
					'Calls',
					Array.map(directory.servers, server =>
						compactRow(h, screen, DirectoryPane.cases.Server.make({id: server.id}), {
							action: Option.fromUndefinedOr(reconnect(h, screen, server)),
							flag: server.flag,
							mark: LogoTile(h, {...Option.getOrUndefined(server.mark), symbol: 'link', tint: 'currentColor'}).class(
								'gateway-mark'
							),
							name: server.name,
							note: Option.none(),
							problem: server.problem,
							value: Option.match(called, {
								onNone: Function.constant('—'),
								onSome: found => countFormat.format(callsOver(found.board, found.slots, server.id))
							})
						})
					)
				),
			...Option.match(spent, {
				onNone: Array.empty,
				onSome: found => spendSections(h, spendParts(screen.aiUsage.value, found.board, found.slots, Option.none()))
			})
		]
	}
	return Option.match(directory.board, {
		onNone: () => list(h, {key: 'home', rows: rows({at: Option.none(), watch: undefined})}),
		onSome: board => picking(h, 'home', screen, board, picked => list(h, {key: 'home', rows: rows(picked)}))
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
	const bars = barsOf(board, colors.accent.gateway)
	const slots = spanOf(board, picked.at)
	const height = 'clamp(140px, 24dvh, 280px)'
	return DirectoryPane.match(pane, {
		Key: key => {
			if (Option.isNone(screen.aiUsage.value)) return []
			const use = keyOver(board, slots, key.provider)
			return [
				kpiStrip(h, 'kpis', [
					{label: use.costUncertain ? 'Est. spend' : 'Spend', value: spendLabel(use)},
					{label: 'Tokens', value: tokensLabel(use)},
					...(use.missing > 0 ? [{label: 'Incomplete', value: countFormat.format(use.missing)}] : [])
				]),
				chartCell(h, {
					chart: spendChart(board, screen, picked, bars.keys[key.provider] ?? [], title, height),
					total: Option.none()
				}),
				...spendSections(h, spendParts(screen.aiUsage.value, board, slots, Option.some(key.provider)))
			] as const
		},
		Server: server => {
			if (Option.isNone(screen.mcpUsage.value)) return []
			return Tuple.make(
				kpiStrip(h, 'kpis', [{label: 'Calls', value: countFormat.format(callsOver(board, slots, server.id))}]),
				chartCell(h, {
					chart: boardChart(board, screen, picked, {
						format: value => countFormat.format(value),
						height,
						label: `${title} calls`,
						up: bars.servers[server.id] ?? []
					}),
					total: Option.none()
				})
			)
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
						names: [],
						problem: key.problem,
						reads: [screen.keys, screen.aiUsage],
						subtitle: key.masked,
						title: key.name
					}))
				),
			Server: target =>
				pipe(
					directory.servers,
					Array.findFirst(server => server.id === target.id),
					Option.map(server => ({
						action: reconnect(h, screen, server),
						names: server.names,
						problem: server.problem,
						reads: [screen.servers, screen.mcpUsage],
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
							Row.Root(h, {key: 'attention'})
								.class('gateway-line')
								.children(
									Row.Content(h)
										.class('gateway-line-content')
										.children(Row.Title(h, {text: problem, tone: 'error', wrap: true}).class('gateway-line-title'))
								)
						)
					)
				),
				retryRows(h, screen, selected.item.reads),
				...usageRows(h, screen, directory, selected.pane, selected.item.title, picked),
				...serverDetail(h, selected.item.names)
			] as const
		})
	}
	return {
		content: () =>
			Option.match(directory.board, {
				onNone: () => rows({at: Option.none(), watch: undefined}),
				onSome: board => picking(h, `detail:${paneId(pane)}`, screen, board, rows)
			}),
		controls: item.action,
		read: READY,
		subtitle: item.subtitle,
		title: item.title
	} satisfies ColumnOptions<never>
}
