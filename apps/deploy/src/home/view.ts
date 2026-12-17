import {Array, Function, Option, Predicate, Struct} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import {Icon} from '@deslop/components/web'
import {Spark, Tree, TreeRow} from '@deslop/components/web/chart'
import {IconButton} from '@deslop/components/web/controls'
import {Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip} from '@deslop/components/web/status'
import {Cell, Meta, RowExternal, RowTarget, Table, TableRow} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import {peakSlot, peakTone, sortLabel, subtree, trackAxis} from './screen.ts'
import type {Metric, Series} from './screen.ts'

import {rowLabel} from '#inventory/screen.ts'
import {cover} from '#inventory/web.ts'
import type {Board} from '#machine/screen.ts'
import {opening} from '#machine/web.ts'
import {bytesLabel} from '#metrics/screen.ts'

const COLUMNS = {
	cpu: {label: 'CPU', optional: true, width: 'minmax(64px, 160px)'},
	memory: {label: 'RAM', optional: true, width: 'minmax(64px, 160px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	status: {label: 'Status', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

export type App = DeployScreen['list'][number]

// A workload's restarts in the last hour, after its name.
function restartsLine(count: number) {
	const restarts = count === 1 ? '1 restart' : `${count} restarts`
	return count <= 0 ? undefined : `${restarts} in 1 h`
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
			`${series.name}, peak ${series.metric === 'cpu' ? percentOf(found.value) : bytesLabel(found.value)} at ${momentLabel(board, HOUR, found.index)}`
	})
}

// A last-hour spark on the fixed 0–100 % of the machine's real capacity, gaps kept.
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
	return Spark(h, {
		label: sparkLabel(
			board,
			{
				capacity: options.capacity,
				metric: options.metric,
				name: `${options.name} ${options.metric === 'cpu' ? 'CPU' : 'RAM'}`,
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
	})
}

// A metric's header: its name, which sorts the rows by its peak, the arrow saying which way.
function sortHead(h: WebHost, screen: DeployScreen, metric: Metric) {
	const sorted = Option.filter(screen.sort, current => current.metric === metric)
	const label = sortLabel(sorted, metric)
	return screen.order(
		h.button
			.attrs({
				'aria-label': label,
				'aria-sort': Option.match(sorted, {
					onNone: Function.constant('none' as const),
					onSome: found => (found.ascending ? ('ascending' as const) : ('descending' as const))
				}),
				title: label,
				type: 'button'
			})
			.children(
				COLUMNS[metric].label,
				Option.isSome(sorted) &&
					Icon(h, Option.exists(sorted, Struct.get('ascending')) ? 'chevron.right' : 'chevron.down', 12)
			),
		'click',
		metric
	)
}

// One app's row: its mark, name and restarts, its state where it needs attention, and its last-hour CPU and RAM. The row opens the app's detail.
function appRow(
	h: WebHost,
	screen: DeployScreen,
	app: App,
	usageCells: Option.Option<readonly [ReturnType<typeof usage>, ReturnType<typeof usage>]>
) {
	const open = opening(screen, app.id)
	const internal = Predicate.isUndefined(open.link)
		? h.span
		: RowTarget(h, open.link, {current: open.active, label: rowLabel(app)})
	const name =
		app.page === 'previews' && Predicate.isNotUndefined(app.previewUrl)
			? RowExternal(h, {href: app.previewUrl, label: rowLabel(app)})
			: internal
	const restarts = restartsLine(app.restarts)
	const cells = Option.getOrUndefined(usageCells)
	return TableRow(h, {key: app.id}).children(
		Cell(h, COLUMNS.name, {name: true}).children(
			cover(h, app.item),
			name.children(app.title),
			Predicate.isNotUndefined(restarts) && Meta(h, restarts)
		),
		Cell(h, COLUMNS.status).children(
			(app.status.tone !== 'healthy' || app.job || app.page !== 'apps') &&
				Chip(h, {label: app.trailing, tone: app.status.tone === 'healthy' ? undefined : app.status.tone})
		),
		Predicate.isNotUndefined(cells) && [
			Cell(h, COLUMNS.cpu).key('cpu').children(cells[0]),
			Cell(h, COLUMNS.memory).key('memory').children(cells[1])
		]
	)
}

// The Apps page: every workload with its last-hour CPU and RAM, sortable by either peak, then the listeners. Other pages list their items and states.
export function appsTable(h: WebHost, screen: DeployScreen) {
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
	const pending = screen.history === 'pending'
	const axis = trackAxis(board, screen)
	return Table(h, {
		columns: [COLUMNS.name, COLUMNS.status, COLUMNS.cpu, COLUMNS.memory],
		head: [
			'Name',
			'Status',
			[sortHead(h, screen, 'cpu'), Meta(h, `${axis[0]}–${axis[1]}`)],
			sortHead(h, screen, 'memory')
		],
		key: 'apps',
		label: 'Apps',
		rows: [
			...Array.map(screen.workloads, row =>
				appRow(
					h,
					screen,
					row.app,
					Option.some([
						usage(h, board, {capacity: 100, metric: 'cpu', name: row.app.title, pending, points: row.cpu}),
						usage(h, board, {
							capacity: machine?.memoryTotal ?? 0,
							metric: 'memory',
							name: row.app.title,
							pending,
							points: row.memory
						})
					] as const)
				)
			),
			...Array.map(screen.simple, app => appRow(h, screen, app, Option.none()))
		]
	})
}

// An app's processes as a tree: each under its parent, its current memory at the end; a parent opens and closes its children.
export function processTree(h: WebHost, screen: DeployScreen) {
	if (Predicate.isUndefined(screen.detail) || !screen.detail.charted) return
	const processes = subtree(screen.processBoard, screen.detail.item, screen, {detail: true})
	if (!processes.hasChildren) return
	return [
		processes.error && Notice(h, {text: 'Process history incomplete', tone: 'warning'}),
		Tree(h, 'Processes').children(
			Array.map(processes.rows, entry => {
				const memory = Array.last(Array.getSomes(entry.row.memory))
				return TreeRow(h, {
					depth: entry.depth,
					key: entry.row.key,
					lead: Option.match(entry.toggle, {
						onNone: () => Icon(h, entry.row.stopped ? 'stop' : 'terminal', 14),
						onSome: key =>
							screen.toggleRoot(
								IconButton(h, {
									label: `${entry.expanded ? 'Collapse' : 'Expand'} ${entry.title}`,
									symbol: entry.expanded ? 'chevron.down' : 'chevron.right'
								}).attr('aria-expanded', entry.expanded ? 'true' : 'false'),
								'click',
								key
							)
					}),
					meta: entry.row.stopped ? 'Stopped' : undefined,
					name: entry.title,
					trailing: Option.getOrUndefined(Option.map(memory, bytesLabel))
				})
			})
		)
	]
}

export function emptyLine(h: WebHost, screen: DeployScreen) {
	const status = screen.history === 'pending' ? 'Reading history…' : 'History unavailable'
	return [
		Array.isReadonlyArrayEmpty(screen.list) && Notice(h, {text: screen.emptyLabel}),
		screen.page === 'apps' && Option.isNone(screen.board) && Notice(h, {text: status})
	]
}
