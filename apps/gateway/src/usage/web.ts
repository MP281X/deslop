import {Array, Filter, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {countFormat, usdOf} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {kpiStrip} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {chartCell, list, row, rowAction, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'

import type {GatewayScreen} from '#app'

import {
	barsOf,
	callsOver,
	indexOf,
	keyOver,
	lookupRead,
	spanOf,
	spendDetail,
	spendLabel,
	spendParts,
	tokensLabel,
	totalOver
} from './screen.ts'
import type {Board} from './screen.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import {keyTile, spendSections} from '#ai-proxy/web.ts'
import type {ServerRow} from '#connections/screen.ts'
import {serverDetail, serverTile} from '#connections/web.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

const HUE = 'var(--design-accent-gateway)'
const ERROR = 'var(--design-error)'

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
		readonly height: string
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = Option.getOrElse(picked.at, () => board.length - 1)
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
		...(picked.watch !== undefined && {watch: picked.watch})
	} satisfies MirrorOptions
}

function keyPane(provider: KeyRow['provider']) {
	return DirectoryPane.cases.Key.make({provider})
}

function serverPane(id: ServerRow['id']) {
	return DirectoryPane.cases.Server.make({id})
}

// Where a key's or server's row leads, and whether it is the one the detail shows.
function opening(screen: GatewayScreen, shown: Option.Option<DirectoryPane>, pane: DirectoryPane) {
	const id = paneId(pane)
	const mark: RowMark = Option.isSome(screen.directory.pane) ? 'chosen' : 'shown'
	return {
		active: Option.exists(shown, found => paneId(found) === id) ? mark : undefined,
		id,
		link: {
			href: screen.directory.href(pane),
			open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
		}
	}
}

// The shared grid measures integer steps, so give it millionths of a dollar.
function spendChart(
	board: Board,
	screen: GatewayScreen,
	picked: Picked,
	bars: readonly MirrorBar[],
	title: string,
	height: string
) {
	return boardChart(board, screen, picked, {
		format: value => (value > 0 && value < 10_000 ? `$${value / 1_000_000}` : usdOf(value / 1_000_000)),
		height,
		label: `${title} spend`,
		up: Array.map(bars, bar => ({...bar, value: bar.value * 1_000_000}))
	})
}

function retryRows(h: WebHost, screen: GatewayScreen, reads: readonly PaneRead[]) {
	const failures = Array.getSomes(
		Array.map(reads, read =>
			Option.map(read.problem, problem =>
				row(h, {
					action: read.retry && rowAction(h, {disabled: false, hue: HUE, label: 'Retry'}, screen.retry),
					color: ERROR,
					id: problem,
					name: problem,
					wrap: true
				})
			)
		)
	)
	return Array.isReadonlyArrayNonEmpty(failures) && section(h, 'errors', '', failures)
}

function reconnect(h: WebHost, screen: GatewayScreen, server: ServerRow) {
	return Option.getOrUndefined(
		Option.map(server.action, label =>
			rowAction(h, {disabled: screen.busy, hue: HUE, label}, (el, event) => screen.connect(el, event, server.id))
		)
	)
}

function replaceKey(h: WebHost, screen: GatewayScreen, key: KeyRow) {
	return rowAction(h, {disabled: screen.busy, hue: HUE, label: 'Replace'}, (el, event) =>
		screen.replace(el, event, key.provider)
	)
}

export function home(h: WebHost, screen: GatewayScreen, directory: Directory) {
	const shown = shownPane(screen.directory.pane, directory)
	const [calm, needs] = Array.partition(
		directory.servers,
		Filter.fromPredicate(server => Option.isNone(server.problem))
	)
	const [keys, refused] = Array.partition(
		directory.keys,
		Filter.fromPredicate(key => Option.isNone(key.problem))
	)
	const answer = [
		...Array.map(needs, server =>
			row(h, {
				...opening(screen, shown, serverPane(server.id)),
				action: reconnect(h, screen, server),
				color: ERROR,
				mark: serverTile(h, server),
				name: server.name,
				subtitle: Option.getOrUndefined(server.problem),
				wrap: true
			})
		),
		...Array.map(refused, key =>
			row(h, {
				...opening(screen, shown, keyPane(key.provider)),
				action: replaceKey(h, screen, key),
				color: ERROR,
				mark: keyTile(h, key.provider),
				name: key.name,
				subtitle: Option.getOrUndefined(key.problem)
			})
		)
	]
	function rows(picked: Picked) {
		const span = Option.map(directory.board, board => ({board, slots: spanOf(board, picked.at)}))
		// Each figure is drawn only from its own read: an AI read that failed leaves the keys at —, not at nothing spent.
		const spent = Option.filter(span, () => Option.isSome(screen.aiUsage.value))
		const called = Option.filter(span, () => Option.isSome(screen.mcpUsage.value))
		return [
			Array.isReadonlyArrayNonEmpty(answer) && section(h, 'answer', '', answer),
			retryRows(h, screen, [screen.servers, screen.keys, screen.aiUsage, screen.mcpUsage]),
			...Option.toArray(
				Option.map(spent, found => {
					const use = totalOver(found.board, found.slots)
					return chartCell(h, {
						chart: spendChart(found.board, screen, picked, barsOf(found.board, HUE).up, 'AI', '110px'),
						total: Option.some({unit: spendDetail(use), value: spendLabel(use)})
					})
				})
			),
			Array.isReadonlyArrayNonEmpty(keys) &&
				section(
					h,
					'keys',
					'Keys',
					Array.map(keys, key =>
						row(h, {
							...opening(screen, shown, keyPane(key.provider)),
							mark: keyTile(h, key.provider),
							name: key.name,
							value: Option.match(spent, {
								onNone: Function.constant('—'),
								onSome: found => spendLabel(keyOver(found.board, found.slots, key.provider))
							})
						})
					)
				),
			Array.isReadonlyArrayNonEmpty(calm) &&
				section(
					h,
					'servers',
					'Servers',
					Array.map(calm, server =>
						row(h, {
							...opening(screen, shown, serverPane(server.id)),
							mark: serverTile(h, server),
							name: server.name,
							value: Option.match(called, {
								onNone: Function.constant('—'),
								onSome: found => {
									const calls = callsOver(found.board, found.slots, server.id)
									return `${countFormat.format(calls)} ${calls === 1 ? 'call' : 'calls'}`
								}
							}),
							wrap: true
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
function unavailable(lists: readonly PaneRead[], line: string) {
	return {
		content: Function.constUndefined,
		read: Option.getOrElse(lookupRead(lists), () => ({...READY, problem: Option.some(line)})),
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
	if (board === undefined) return []
	const bars = barsOf(board, HUE)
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
			return [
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
			] as const
		}
	})
}

export function detail(h: WebHost, screen: GatewayScreen, directory: Directory) {
	const pane = Option.getOrUndefined(shownPane(screen.directory.pane, directory))
	if (pane === undefined) return unavailable([screen.keys, screen.servers], 'No keys or servers')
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
	if (item === undefined) {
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
						section(h, 'attention', '', row(h, {color: ERROR, id: 'attention', name: problem, wrap: true}))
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
