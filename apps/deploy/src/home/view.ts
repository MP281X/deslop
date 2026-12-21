import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {READING, STATUS, figureText, percentOf} from '@deslop/components/format'
import {sectionOf} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'
import {Spark, Tracks} from '@deslop/components/web/chart'
import {Block} from '@deslop/components/web/detail'
import {Notice} from '@deslop/components/web/feedback'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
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
	alarmOf,
	heatLine,
	hourOf,
	latestOf,
	peakSlot,
	peakTone,
	processFigure,
	restartMark,
	restartsLine,
	spikes,
	saysState,
	sortLabel,
	subtree,
	trackAxis
} from './screen.ts'
import type {Metric, Series, Track} from './screen.ts'

import type {ItemId} from '#inventory/contract.ts'
import {rowLabel} from '#inventory/screen.ts'
import {cover, processCover} from '#inventory/web.ts'
import {HISTORY_UNAVAILABLE} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {SECTIONS} from '#workspace/screen.ts'
import type {screenOf} from '#workspace/screen.ts'

const COLUMNS = {
	cpu: {label: LABEL.cpu, optional: true, width: 'minmax(64px, 160px)'},
	memory: {label: LABEL.memory, optional: true, width: 'minmax(64px, 160px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	status: {label: 'Status', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

// The home's ranked rows: the name, then its CPU over the span beside its figure; RAM stands in the detail. An MCP view ranked by RAM or disk shows that figure instead.
const HEAT_COLUMNS = {
	cpu: {end: true, label: LABEL.cpu, width: 'minmax(104px, 144px)'},
	memory: {end: true, label: LABEL.memory, width: 'minmax(88px, 144px)'},
	name: COLUMNS.name,
	storage: {end: true, label: LABEL.storage, width: 'minmax(88px, 144px)'}
} satisfies Record<string, ColumnOptions>

// The CPU cell a row of each table draws, kept as one value each so a row's cell is built again only when its readings change.
const APPS_CPU = {column: COLUMNS.cpu, tone: Option.none<Tone>()}
const HEAT_CPU = {column: HEAT_COLUMNS.cpu, tone: Option.none<Tone>()}
const HEAT_SPIKE = {column: HEAT_COLUMNS.cpu, tone: Option.some<Tone>('warning')}

type App = DeployScreen['list'][number]

// The row's address, and whether it is the one the detail shows.
// What a row opens, from the page's screen model: its link where the page can select it, none in a read-only MCP view.
export type OpeningOptions = {
	readonly active: DeployScreen['active']
	readonly href: DeployScreen['href']
	readonly selection?: DeployScreen['selection']
}

export function opening(screen: OpeningOptions, id: ItemId) {
	const href = screen.href(id)
	const selection = screen.selection
	return {
		active: Option.contains(screen.active, id),
		id,
		link:
			Predicate.isUndefined(href) || Predicate.isUndefined(selection)
				? undefined
				: {href, open: (link: ReturnType<typeof RowLink<never>>) => selection.select(link, ROW_OPEN, id)}
	} as const
}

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
		readonly tone?: Tone | undefined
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
			}),
			tone: options.tone
		})
	]
}

// A row's CPU cell, by its series first, as `h.lazy` tells its calls apart; built again only when its series or board changes.
function cpuCell(
	h: WebHost,
	points: Series,
	board: Board,
	name: string,
	options: {readonly column: ColumnOptions; readonly tone: Option.Option<Tone>}
) {
	return Cell(h, options.column)
		.key('cpu')
		.children(
			usage(h, board, {
				capacity: 100,
				metric: 'cpu',
				name,
				pending: board.pending,
				points,
				tone: Option.getOrUndefined(options.tone)
			})
		)
}

// A row's RAM cell against the machine's memory, likewise.
function memoryCell(h: WebHost, points: Series, board: Board, capacity: number, name: string) {
	return Cell(h, COLUMNS.memory)
		.key('memory')
		.children(usage(h, board, {capacity, metric: 'memory', name, pending: board.pending, points}))
}

// The usage a row draws: its series over the board, and the machine's memory its RAM spark tops out at.
type RowUsage = {readonly board: Board; readonly cpu: Series; readonly memory: Series; readonly memoryTotal: number}

function nameHead(h: WebHost, axis: ReturnType<typeof trackAxis>) {
	return ['Name', Meta(h, `${axis[0]}–${axis[1]}`)]
}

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
			h.lazy(cpuCell, found.cpu, found.board, app.title, APPS_CPU),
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
		head: [nameHead(h, axis), sortHead(h, screen, 'cpu'), sortHead(h, screen, 'memory')],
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
			head: [nameHead(h, axis), sortHead(h, screen, 'cpu'), sortHead(h, screen, 'memory')],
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

// A ranked row's figure: its CPU over the span beside its newest reading, in the warning ink while it spikes; an MCP view ranked by RAM or disk says that reading.
function heatFigure(
	h: WebHost,
	screen: HeatOptions,
	entry: HeatOptions['usage'][number],
	options: {readonly charted: boolean}
) {
	if (screen.usageMetric !== 'cpu') {
		return Cell(h, HEAT_COLUMNS[screen.usageMetric])
			.key(screen.usageMetric)
			.children(
				Text(h, {
					text: Option.match(entry.reading, {
						onNone: Function.constant('—'),
						onSome: reading => figureText(reading.figure)
					})
				})
			)
	}
	if (!options.charted || Option.isNone(screen.machine)) return Cell(h, HEAT_COLUMNS.cpu).key('cpu')
	return h.lazy(cpuCell, entry.cpu, screen.processBoard, entry.app.title, spikes(entry.cpu) ? HEAT_SPIKE : HEAT_CPU)
}

// The ranked services as the home draws them or an MCP view reads them: without `expandApp` the rows only read.
export type HeatOptions = AppsTableOptions & {
	readonly expandApp?: DeployScreen['expandApp']
	readonly expanded?: readonly string[]
	readonly track?: DeployScreen['track']
}

// The home's services ranked by heat, one line each: a failed or restarting one first in the error ink with its restarts, `↻5`, then a spike with its CPU in the warning ink, then the rest by load. Each opens its detail beside the list, and its processes in place under it.
export function heatTable(h: WebHost, screen: HeatOptions) {
	const axis = trackAxis(screen.processBoard, screen)
	return Table(h, {
		columns: [HEAT_COLUMNS.name, HEAT_COLUMNS[screen.usageMetric]],
		head: [nameHead(h, axis), LABEL[screen.usageMetric]],
		key: 'heat',
		label: 'Services by heat',
		rows: Array.flatMap(screen.usage, entry => {
			const open = opening(screen, entry.app.id)
			const proc = subtree(screen.processBoard, entry.app.item, {
				expanded: screen.expanded ?? [],
				sort: Option.none(),
				track: screen.track ?? (() => Option.none())
			})
			const expand = screen.expandApp
			// The line takes the ink of the row's state, never of a spike, which its figure carries.
			const tone = Option.getOrUndefined(alarmOf(entry.app.status.tone))
			const charted = entry.app.page === 'apps' && entry.app.item.kind !== 'port'
			const line = heatLine(entry.app)
			return [
				TableRow(h, {key: entry.app.id}).children(
					Cell(h, HEAT_COLUMNS.name, {name: true}).children(
						proc.hasChildren && Predicate.isNotUndefined(expand)
							? expand(
									RowFold(h, {expanded: proc.expanded, label: `${proc.action} the processes of ${entry.app.title}`}),
									'click',
									proc.id
								)
							: RowFoldGap(h),
						cover(h, entry.app.item),
						Predicate.isUndefined(open.link)
							? Text(h, {ends: true, text: entry.app.title})
							: RowTarget(h, open.link, {current: open.active, label: rowLabel(entry.app)}).children(
									Ends(h, entry.app.title)
								),
						...Option.toArray(
							Option.map(Option.fromUndefinedOr(restartMark(entry.restarts)), mark =>
								Text(h, {text: mark, tone: entry.heat === 'error' ? 'error' : 'warning'})
							)
						),
						...Option.toArray(Option.map(line, text => Meta(h, text, Option.none(), {tone})))
					),
					heatFigure(h, screen, entry, {charted})
				),
				...Array.map(proc.rows, process =>
					TableRow(h, {key: `${entry.app.id}:${process.row.key}`}).children(
						Cell(h, HEAT_COLUMNS.name, {depth: process.depth, name: true}).children(
							RowFoldGap(h),
							processCover(h, process.row.label.name, process.title),
							Text(h, {ends: true, text: process.title}),
							process.row.stopped && Meta(h, STATUS.stopped)
						),
						Cell(h, HEAT_COLUMNS[screen.usageMetric]).children(
							Text(h, {text: processFigure(process.row, screen.usageMetric)})
						)
					)
				)
			]
		})
	})
}

// A track's line over the span on the machine's real capacity, its peak dotted once it needs a look.
// A capacity not known yet draws nothing rather than a full line, as the iPhone's track does; a pending one says it is being read.
export function trackSpark(h: WebHost, track: Track, options: {readonly pending: boolean}) {
	return Spark(h, {
		label: options.pending ? `${track.label}, ${READING}` : track.summary,
		max: Number.max(track.capacity, 1),
		peak: Option.getOrUndefined(
			Option.flatMap(track.peak, found =>
				Option.map(Option.fromUndefinedOr(track.tone), tone => ({index: found.x, tone}))
			)
		),
		pending: options.pending,
		points: track.capacity > 0 ? track.series : [],
		track: true
	})
}

// The machine's strip, CPU · RAM · Disk side by side: each a quiet header with its peak as a share of capacity over its line on that capacity, one time axis under all three. Until the span is read the same tracks stand in place, so nothing moves when it lands.
export function hostStrip(h: WebHost, screen: AppsTableOptions) {
	const pending = screen.history === 'pending'
	return Block(h, {key: 'host', label: 'Machine'}).children(
		Tracks(h, {
			axis: trackAxis(screen.processBoard, screen),
			columns: true,
			key: 'host',
			label: 'Machine',
			tracks: Array.map(screen.host, track => ({
				chart: trackSpark(h, track, {pending}),
				key: track.metric,
				label: track.label,
				// A no-break space holds the header's line while the span is read.
				note: pending ? '\u00a0' : track.note,
				tone: track.tone
			}))
		})
	)
}
