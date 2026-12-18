import {Array, Function, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel} from '@deslop/components/board'
import {NEEDS_LOOK, STATUS, listTitle, percentOf, rangeLabel, READING} from '@deslop/components/format'
import {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Axis, Spark} from '@deslop/components/web/chart'
import {RangeMenu, Segmented, SegmentButton} from '@deslop/components/web/controls'
import {Block, BlockLabel, Readout} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark, quantity} from '@deslop/components/web/status'
import {
	Cell,
	Ends,
	Meta,
	RowFold,
	RowFoldGap,
	RowTarget,
	Table,
	TableRow,
	Text,
	VerdictRow
} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'

import type {Board} from './screen.ts'
import {HISTORY_UNAVAILABLE, noReadings} from './screen.ts'

import {
	LABEL,
	TimelineMetric,
	capacityAxis,
	capacityBands,
	hasReadings,
	peakSlot,
	peakTone,
	processFigure,
	stateLine,
	subtree
} from '#home/screen.ts'
import type {AppId, ItemId} from '#inventory/contract.ts'
import {rowLabel} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover, processCover} from '#inventory/web.ts'
import {bytesLabel} from '#metrics/screen.ts'

// The home's rows: a name with its state word leading its line, then the metric ranked by, its share of the machine as a bar beside its figure.
const USAGE_COLUMNS = {
	figure: {end: true, label: 'Usage', width: 'minmax(104px, 168px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

export type Machine = Option.Option.Value<DeployScreen['machine']>

// Colour is for state only: a quiet row has none.
export function toneOf(health: string) {
	if (health === 'error') return 'error' as const
	if (health === 'warning') return 'warning' as const
	return undefined
}

export function problemRow(h: WebHost, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(Option.map(problem, text => Notice(h, {text, tone: 'warning'}).key(id)))
}

// The hour's history as a board, which both columns draw from.
export type Directory = {readonly board: Option.Option<Board>}
export function directoryOf(screen: DeployScreen) {
	return {board: screen.board} satisfies Directory
}

// The row's address, and whether it is the one the detail shows.
// What a row opens, from the page's screen model: its link where the page can select it, none in a read-only MCP view.
export type OpeningOptions = {
	readonly href: DeployScreen['href']
	readonly id: DeployScreen['id']
	readonly selection?: DeployScreen['selection']
}

export function opening(screen: OpeningOptions, id: ItemId) {
	const href = screen.href(id)
	const selection = screen.selection
	return {
		active: Option.contains(screen.id, id),
		id,
		link:
			Predicate.isUndefined(href) || Predicate.isUndefined(selection)
				? undefined
				: {href, open: (link: ReturnType<typeof RowLink<never>>) => selection.select(link, ROW_OPEN, id)}
	} as const
}

// The machine's or one app's range: a block per resource, its peak and its spark on the range's axis.
export function resourceBands(
	h: WebHost,
	board: Board,
	machine: Machine,
	id: Option.Option<AppId>,
	options: {readonly only?: TimelineMetric} = {}
) {
	const bands = Array.filter(
		capacityBands(board, machine, id),
		band => Predicate.isUndefined(options.only) || band.metric === options.only
	)
	// While the range is on its way each block stands in its place, so the readings land without moving what is under them.
	if (!hasReadings(bands) && !board.pending) return [Notice(h, {text: noReadings(board.range)})]
	const ticks = capacityAxis(board)
	return Array.map(bands, band => {
		const best = peakSlot(band.points, band.capacity)
		const percent = band.metric === 'cpu'
		const idle = Array.some(band.points, Option.isSome) ? 'idle' : 'not read'
		const quiet = board.pending ? 'reading' : idle
		return Block(h, {key: band.metric, label: `${band.note} · ${rangeLabel(board.range)}`}).children(
			BlockLabel(h, {label: `${band.note} · ${rangeLabel(board.range)}`}),
			Readout(h, {
				context: Option.match(best, {
					onNone: () => quiet,
					onSome: found => `peak at ${momentLabel(board, board.range, found.index)}`
				}),
				value: Option.match(best, {
					onNone: Function.constant('—'),
					onSome: found => (percent ? percentOf(found.value) : bytesLabel(found.value))
				})
			}),
			Spark(h, {
				bars: true,
				label: Option.match(best, {
					onNone: () => `${band.note}, ${quiet}`,
					onSome: found =>
						`${band.note}, peak ${percent ? percentOf(found.value) : bytesLabel(found.value)} at ${momentLabel(board, board.range, found.index)}`
				}),
				max: band.capacity,
				points: band.points,
				tall: true,
				tone: Option.getOrUndefined(Option.flatMap(best, found => Option.fromUndefinedOr(peakTone(found.fraction))))
			}),
			Axis(h, ticks)
		)
	})
}

// Last-hour CPU and RAM on fixed 0–100% of real machine capacity, or why there are none.
export function usageBlocks(
	h: WebHost,
	screen: DeployScreen,
	directory: Directory,
	app: NonNullable<DeployScreen['detail']>
) {
	const board = Option.getOrUndefined(directory.board)
	const machine = Option.getOrUndefined(screen.machine)
	if (!app.charted) return []
	if (Predicate.isNotUndefined(machine) && (Predicate.isNotUndefined(board) || screen.history === 'pending')) {
		return resourceBands(h, board ?? screen.processBoard, machine, Option.some(itemOwner(app.item)))
	}
	return [Notice(h, {text: screen.history === 'pending' ? READING : HISTORY_UNAVAILABLE}).key('usage')]
}

// A row of the home: its mark, its name opening its detail, and its line, the state word first when it needs a look.
function nameCell(h: WebHost, screen: OpeningOptions, app: DeployScreen['homeRows'][number], fold: View.Input<never>) {
	const open = opening(screen, app.id)
	return Cell(h, USAGE_COLUMNS.name, {name: true}).children(
		fold,
		cover(h, app.item),
		Predicate.isUndefined(open.link)
			? Text(h, {ends: true, text: app.title})
			: RowTarget(h, open.link, {current: open.active, label: rowLabel(app)}).children(Ends(h, app.title)),
		...Option.toArray(Option.map(stateLine(app), line => Meta(h, line)))
	)
}

// What needs a look, or what a search found: each app, job or preview with why in its line; a row opens its detail beside the home.
function lookRowsOf(h: WebHost, screen: DeployScreen) {
	return Array.map(screen.homeRows, app =>
		// Why it needs a look is the answer here, so its line takes the lines it needs rather than end in an ellipsis.
		TableRow(h, {key: app.id, wrap: true}).children(nameCell(h, screen, app, undefined), Cell(h, USAGE_COLUMNS.figure))
	)
}

// The apps the home ranks, as a page draws them or an MCP view reads them: without `expandApp` the rows only read.
export type UsageOptions = OpeningOptions & {
	readonly expandApp?: DeployScreen['expandApp']
	readonly expanded?: readonly string[]
	readonly processBoard: Board
	readonly track?: DeployScreen['track']
	readonly usage: DeployScreen['usage']
	readonly usageMetric: TimelineMetric
}

// The apps ranked by the metric chosen, the largest first: each with its share of the machine as a bar and its figure, opening its processes in place under it and closing them on a second press.
export function usageTable(h: WebHost, screen: UsageOptions) {
	const metric = screen.usageMetric
	return Table(h, {
		columns: [USAGE_COLUMNS.name, USAGE_COLUMNS.figure],
		head: ['Name', LABEL[metric]],
		key: 'usage',
		label: `Apps by ${LABEL[metric]}`,
		rows: Array.flatMap(screen.usage, entry => {
			const app = entry.app
			// The ranking is the one order here: the processes keep their own.
			const proc = subtree(screen.processBoard, app.item, {
				expanded: screen.expanded ?? [],
				sort: Option.none(),
				track: screen.track ?? (() => Option.none())
			})
			const expand = screen.expandApp
			return [
				TableRow(h, {key: app.id}).children(
					nameCell(
						h,
						screen,
						app,
						proc.hasChildren && Predicate.isNotUndefined(expand)
							? expand(
									RowFold(h, {expanded: proc.expanded, label: `${proc.action} the processes of ${app.title}`}),
									'click',
									proc.id
								)
							: RowFoldGap(h)
					),
					Cell(h, USAGE_COLUMNS.figure).children(
						Option.match(entry.reading, {
							onNone: () => Text(h, {text: '—'}),
							onSome: reading =>
								quantity(h, reading.share, reading.figure, {
									label: `${app.title}, ${LABEL[metric]}`,
									tone: peakTone(reading.share)
								})
						})
					)
				),
				...Array.map(proc.rows, process =>
					TableRow(h, {key: `${app.id}:${process.row.key}`}).children(
						Cell(h, USAGE_COLUMNS.name, {depth: process.depth, name: true}).children(
							RowFoldGap(h),
							processCover(h, process.row.label.name, process.title),
							Text(h, {ends: true, text: process.title}),
							process.row.stopped && Meta(h, STATUS.stopped)
						),
						Cell(h, USAGE_COLUMNS.figure).children(Text(h, {text: processFigure(process.row, metric)}))
					)
				)
			]
		})
	})
}

// The machine's page, the app's home: its verdict, always in its place, then the chosen metric's hour on fixed 0–100% of real capacity, then the apps ranked by it. A search shows only what it finds.
export function machinePage(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({
			content: Function.constUndefined,
			controls: undefined,
			read: screen.inventoryRead,
			title: '',
			twoLine: true
		}),
		onSome: machine =>
			({
				content: () => {
					const found = Array.isReadonlyArrayEmpty(screen.homeRows)
						? Empty(h, {symbol: STATE_SYMBOLS.search, title: screen.emptyLabel})
						: Table(h, {
								columns: [USAGE_COLUMNS.name, USAGE_COLUMNS.figure],
								headless: true,
								key: 'found',
								label: screen.searchPrompt,
								rows: lookRowsOf(h, screen)
							})
					return screen.searching
						? [found]
						: [
								Table(h, {
									columns: [USAGE_COLUMNS.name, USAGE_COLUMNS.figure],
									groups: [
										VerdictRow(h, {
											expanded: screen.lookOpen,
											rows: lookRowsOf(h, screen),
											toggle: button => screen.toggleLook(button, 'click'),
											verdict: screen.verdict
										})
									],
									headless: true,
									key: 'verdict',
									label: NEEDS_LOOK
								}),
								// The hour lands after the inventory: until then its band holds its own height so nothing under it moves, and a history that failed says so.
								...Option.match(directory.board, {
									onNone: () => [
										screen.history === 'failed'
											? Notice(h, {text: HISTORY_UNAVAILABLE}).key('history')
											: Block(h, {
													key: screen.usageMetric,
													label: `${LABEL[screen.usageMetric]} · ${rangeLabel(screen.range)}`
												}).children(
													BlockLabel(h, {label: `${LABEL[screen.usageMetric]} · ${rangeLabel(screen.range)}`}),
													Readout(h, {context: 'reading', value: '—'}),
													Spark(h, {
														label: `${LABEL[screen.usageMetric]}, reading`,
														max: 1,
														pending: true,
														points: [],
														tall: true
													}),
													Axis(h, [`−${rangeLabel(screen.range)}`, '', 'Now'])
												)
									],
									onSome: board => resourceBands(h, board, machine, Option.none(), {only: screen.usageMetric})
								}),
								usageTable(h, screen)
							]
				},
				// The home's CPU · RAM · Disk: the metric its chart draws and its apps rank by; then the span they read.
				controls: [
					Segmented(h, 'Usage').children(
						Array.map(TimelineMetric.literals, metric =>
							screen.pickUsage(
								SegmentButton(h, {current: screen.usageMetric === metric, label: LABEL[metric]}),
								'click',
								metric
							)
						)
					),
					RangeMenu(h, {choose: screen.pickRange, ranges: Range.literals, selected: screen.range})
				],
				lead: Mark(h, {symbol: 'server.rack'}),
				read: screen.inventoryRead,
				subtitle: screen.headLine,
				title: listTitle(machine.name, screen.query),
				// Its capacity facts, title and two controls cannot share one line in the 420 px list beside an open app: the facts keep a line of their own from the first frame.
				twoLine: true
			}) satisfies PaneOptions<never>
	})
}
