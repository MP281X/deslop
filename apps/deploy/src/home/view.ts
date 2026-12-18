import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {STATUS, percentOf} from '@deslop/components/format'
import {sectionOf} from '@deslop/components/sections'
import {Spark} from '@deslop/components/web/chart'
import {Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip} from '@deslop/components/web/status'
import {
	Cell,
	Ends,
	Meta,
	RowExternal,
	RowFold,
	RowFoldGap,
	RowTarget,
	SortButton,
	Table,
	TableRow,
	Text
} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'

import {
	LABEL,
	PREVIEW,
	PROCESS_HOUR,
	hourOf,
	latestOf,
	peakSlot,
	peakTone,
	restartsLine,
	saysState,
	sortLabel,
	subtree,
	trackAxis
} from './screen.ts'
import type {Metric, Series} from './screen.ts'

import {rowLabel} from '#inventory/screen.ts'
import {cover, processCover} from '#inventory/web.ts'
import {HISTORY_UNAVAILABLE} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import {opening} from '#machine/web.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {SECTIONS} from '#workspace/screen.ts'
import type {screenOf} from '#workspace/screen.ts'

const COLUMNS = {
	cpu: {label: LABEL.cpu, optional: true, width: 'minmax(64px, 160px)'},
	memory: {label: LABEL.memory, optional: true, width: 'minmax(64px, 160px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	status: {label: 'Status', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

type App = DeployScreen['list'][number]

// The Apps table's screen model, with the page's handlers where it can be pressed. An MCP view passes the model alone and draws the same rows, read-only.
export type AppsTableOptions = ReturnType<typeof screenOf> & {
	readonly order?: DeployScreen['order']
	readonly selection?: DeployScreen['selection']
	readonly sort: DeployScreen['sort']
}

// What a spark of `name`'s readings says: its peak and when, or that it was idle or not read.
function sparkLabel(
	board: Board,
	series: {readonly capacity: number; readonly metric: Metric; readonly name: string; readonly points: Series},
	options: {readonly pending: boolean}
) {
	if (!Array.some(series.points, Option.isSome) || series.capacity <= 0) {
		return `${series.name}, ${options.pending ? 'reading' : 'not read'}`
	}
	return Option.match(peakSlot(series.points, series.capacity), {
		onNone: () => `${series.name}, idle`,
		onSome: found =>
			`${series.name}, peak ${series.metric === 'cpu' ? percentOf(found.value) : bytesLabel(found.value)} at ${momentLabel(board, board.range, found.index)}`
	})
}

// A last-hour spark on the fixed 0–100 % of the machine's real capacity, gaps kept, and the newest figure beside it, so the row says its number.
function usage(
	h: WebHost,
	board: Board,
	options: {
		readonly capacity: number
		readonly metric: Metric
		readonly name: string
		readonly pending: boolean
		readonly points: Series
	}
) {
	return [
		Spark(h, {
			label: sparkLabel(
				board,
				{
					capacity: options.capacity,
					metric: options.metric,
					name: `${options.name} ${LABEL[options.metric]}`,
					points: options.points
				},
				{pending: options.pending}
			),
			max: options.capacity,
			pending: options.pending,
			points: options.points,
			tone: Option.getOrUndefined(
				Option.flatMap(peakSlot(options.points, options.capacity), found =>
					Option.fromUndefinedOr(peakTone(found.fraction))
				)
			)
		}),
		// Nothing while its first reading is on its way, so the figure arrives without pushing its column; a dash once there is none.
		Text(h, {
			text: Option.match(latestOf(options.points), {
				onNone: Function.constant(options.pending ? '' : '—'),
				onSome: value => (options.metric === 'cpu' ? percentOf(value) : bytesLabel(value))
			})
		})
	]
}

// A row's CPU cell, by its series first, as `h.lazy` tells its calls apart; built again only when its series or board changes.
function cpuCell(h: WebHost, points: Series, board: Board, name: string) {
	return Cell(h, COLUMNS.cpu)
		.key('cpu')
		.children(usage(h, board, {capacity: 100, metric: 'cpu', name, pending: board.pending, points}))
}

// A row's RAM cell against the machine's memory, likewise.
function memoryCell(h: WebHost, points: Series, board: Board, capacity: number, name: string) {
	return Cell(h, COLUMNS.memory)
		.key('memory')
		.children(usage(h, board, {capacity, metric: 'memory', name, pending: board.pending, points}))
}

// The usage a row draws: its series over the board, and the machine's memory its RAM spark tops out at.
type RowUsage = {readonly board: Board; readonly cpu: Series; readonly memory: Series; readonly memoryTotal: number}

// A metric's header: its name, which sorts the rows by its peak, the arrow saying which way.
function sortHead(h: WebHost, screen: AppsTableOptions, metric: Metric) {
	if (Predicate.isUndefined(screen.order)) return COLUMNS[metric].label
	const sorted = Option.filter(screen.sort, current => current.metric === metric)
	const label = sortLabel(sorted, metric)
	return screen.order(SortButton(h, {column: COLUMNS[metric].label, label, sorted}), 'click', metric)
}

// One app's row: its mark, name and restarts, its state where it needs attention, and its last-hour CPU and RAM. The row opens the app's detail.
function appRow(h: WebHost, screen: AppsTableOptions, app: App, rowUsage: Option.Option<RowUsage>) {
	const open = opening(screen, app.id)
	const plain = Text(h, {ends: true, text: app.title})
	const internal = Predicate.isUndefined(open.link)
		? plain
		: RowTarget(h, open.link, {current: open.active, label: rowLabel(app)}).children(Ends(h, app.title))
	// A preview opens its site; one without a site opens nothing, as on the iPhone.
	const preview = Predicate.isUndefined(app.previewUrl)
		? plain
		: RowExternal(h, {href: app.previewUrl, label: rowLabel(app)}).children(Ends(h, app.title))
	const name = app.page === 'previews' ? preview : internal
	const restarts = restartsLine(app.restarts)
	const found = Option.getOrUndefined(rowUsage)
	const stateTone = app.status.tone === 'healthy' ? undefined : app.status.tone
	// A preview says it is one in place of a state that needs no look, as on the iPhone.
	const isPreview = app.page === 'previews' && app.status.tone === 'healthy'
	// The Apps page has no state column, which would stand empty beside every healthy app: a state that needs saying starts the line under the name, in its ink.
	const stateWord = saysState(app) ? app.trailing : ''
	const line = pipe(
		[isPreview ? PREVIEW : stateWord, restarts ?? ''],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)
	return TableRow(h, {key: app.id}).children(
		Cell(h, COLUMNS.name, {name: true}).children(
			cover(h, app.item),
			name,
			screen.page === 'apps'
				? String.isNonEmpty(line) && Meta(h, line, Option.none(), {tone: stateTone})
				: Predicate.isNotUndefined(restarts) && Meta(h, restarts)
		),
		screen.page !== 'apps' &&
			Cell(h, COLUMNS.status).children(
				isPreview ? Chip(h, {label: PREVIEW}) : saysState(app) && Chip(h, {label: app.trailing, tone: stateTone})
			),
		// Built again only when the row's series, board or the machine's memory change, so choosing a row redraws two rows, not every spark.
		Predicate.isNotUndefined(found) && [
			h.lazy(cpuCell, found.cpu, found.board, app.title),
			h.lazy(memoryCell, found.memory, found.board, found.memoryTotal, app.title)
		]
	)
}

// The Apps page: every workload with its last-hour CPU and RAM, sortable by either peak, then the listeners. Other pages list their items and states.
export function appsTable(h: WebHost, screen: AppsTableOptions) {
	const machine = Option.getOrUndefined(screen.machine)
	if (screen.page !== 'apps') {
		return Table(h, {
			columns: [COLUMNS.name, COLUMNS.status],
			key: screen.page,
			label: screen.title,
			rows: Array.map(screen.simple, app => appRow(h, screen, app, Option.none()))
		})
	}
	const board = screen.processBoard
	const axis = trackAxis(board, screen)
	return Table(h, {
		columns: [COLUMNS.name, COLUMNS.cpu, COLUMNS.memory],
		head: ['Name', [sortHead(h, screen, 'cpu'), Meta(h, `${axis[0]}–${axis[1]}`)], sortHead(h, screen, 'memory')],
		key: 'apps',
		label: sectionOf(SECTIONS, 'apps').label,
		rows: [
			...Array.map(screen.workloads, row =>
				appRow(
					h,
					screen,
					row.app,
					Option.some({board, cpu: row.cpu, memory: row.memory, memoryTotal: machine?.memoryTotal ?? 0})
				)
			),
			...Array.map(screen.simple, app => appRow(h, screen, app, Option.none())),
			...Array.map(screen.previews, app => appRow(h, screen, app, Option.none()))
		]
	})
}

// Each process says its spark and its newest figure; a narrow pane moves both under the name, labelled.
const PROCESS_COLUMNS = {
	cpu: {label: COLUMNS.cpu.label, optional: true, width: 'minmax(104px, 160px)'},
	memory: {label: COLUMNS.memory.label, optional: true, width: 'minmax(104px, 160px)'},
	name: COLUMNS.name
} satisfies Record<string, ColumnOptions>

// An app's processes as a tree of rows: each under its parent with its program's mark, then its last-hour CPU and RAM, sortable by either peak; a parent opens and closes its children.
export function processTree(h: WebHost, screen: DeployScreen) {
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(screen.detail) || !screen.detail.charted || Predicate.isUndefined(machine)) return
	const processes = subtree(screen.processBoard, screen.detail.item, screen, {detail: true})
	if (!processes.hasChildren) return
	// Processes keep their last hour whatever the range, and their head and sparks say so.
	const hour = hourOf(screen.processBoard)
	const axis = trackAxis(hour, screen)
	return [
		processes.error && Notice(h, {text: 'Process history incomplete', tone: 'warning'}),
		Table(h, {
			columns: [PROCESS_COLUMNS.name, PROCESS_COLUMNS.cpu, PROCESS_COLUMNS.memory],
			head: [Meta(h, `${axis[0]}–${axis[1]}`), sortHead(h, screen, 'cpu'), sortHead(h, screen, 'memory')],
			key: 'processes',
			label: PROCESS_HOUR,
			rows: Array.map(processes.rows, entry =>
				TableRow(h, {key: entry.row.key}).children(
					Cell(h, PROCESS_COLUMNS.name, {depth: entry.depth, name: true}).children(
						Option.match(entry.toggle, {
							onNone: () => RowFoldGap(h),
							onSome: key =>
								screen.toggleRoot(
									RowFold(h, {
										expanded: entry.expanded,
										label: `${entry.expanded ? 'Collapse' : 'Expand'} ${entry.title}`
									}),
									'click',
									key
								)
						}),
						processCover(h, entry.row.label.name, entry.title),
						Text(h, {ends: true, text: entry.title}),
						entry.row.stopped && Meta(h, STATUS.stopped)
					),
					Cell(h, PROCESS_COLUMNS.cpu).children(
						usage(h, hour, {
							capacity: 100,
							metric: 'cpu',
							name: entry.title,
							pending: processes.pending,
							points: entry.row.cpu
						})
					),
					Cell(h, PROCESS_COLUMNS.memory).children(
						usage(h, hour, {
							capacity: machine.memoryTotal,
							metric: 'memory',
							name: entry.title,
							pending: processes.pending,
							points: entry.row.memory
						})
					)
				)
			)
		})
	]
}

// While history is read, the usage cells wait in place, so only a failed read puts a line above the table.
export function emptyLine(h: WebHost, screen: AppsTableOptions) {
	return [
		screen.page === 'apps' &&
			Option.isNone(screen.board) &&
			screen.history !== 'pending' &&
			Notice(h, {text: HISTORY_UNAVAILABLE})
	]
}
