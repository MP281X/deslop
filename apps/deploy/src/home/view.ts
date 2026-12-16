import {Array, Number, Option, Predicate, String, Struct} from 'effect'

import {SLOTS, momentLabel} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import {colors, resourceInks} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import {historyAxis, historyPlot} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {plotPaths} from '@deslop/components/web/plot'
import {Row} from '@deslop/components/web/row'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import {
	CAPACITY_MIDPOINT,
	capacityAxis,
	capacityBands,
	capacityPoints,
	hasReadings,
	sortLabel,
	subtree,
	peakSlot,
	trackAxis
} from './screen.ts'
import type {Metric, Series} from './screen.ts'
import type {App, Machine} from './web.ts'

import type {AppId, ItemId} from '#inventory/contract.ts'
import {RESTART_SYMBOL, cornerOf, processMark, rowLabel} from '#inventory/screen.ts'
import {cover} from '#inventory/web.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

function ink(metric: Metric) {
	return `light-dark(${resourceInks.light[metric]}, ${resourceInks.dark[metric]})`
}

type Readings = Record<Metric, Series>
type Lane = Readings & {readonly app: App}

function link(h: WebHost, screen: DeployScreen, id: ItemId) {
	return screen.selection.select(
		RowLink(h, Option.fromUndefinedOr(screen.href(id))).attr(
			'aria-current',
			Option.contains(screen.id, id) ? 'true' : undefined
		),
		ROW_OPEN,
		id
	)
}

export function previewLink(h: WebHost, app: App) {
	return Predicate.isUndefined(app.previewUrl) ? Row.Content(h) : Row.External(h, {href: app.previewUrl})
}

export function restartBadge(h: WebHost, count: number) {
	if (count <= 0) return false
	const label = `${count === 1 ? '1 restart' : `${count} restarts`} in 1 h`
	return h.span
		.class('deploy-restarts')
		.attrs({'aria-label': label, 'data-tone': count > 1 ? 'warning' : undefined, title: label})
		.children(Icon(h, RESTART_SYMBOL, 12), String.String(count))
}

export function processIcon(h: WebHost, name: string, title = '') {
	const mark = processMark(name, title)
	return h.span
		.class('deploy-proc-icon')
		.attrs({'aria-hidden': 'true', 'data-pale': mark.pale ? '' : undefined})
		.children(
			Option.match(mark.source, {onNone: () => Icon(h, mark.symbol, 14), onSome: src => h.img.attrs({alt: '', src})})
		)
}

// Fixed 0–100% of real capacity, gaps preserved.
function sparkline(
	h: WebHost,
	points: Series,
	capacity: number,
	metric: Metric,
	options: {readonly board: Board; readonly label: string; readonly pending?: boolean | undefined}
) {
	const measured = Array.getSomes(points)
	const read = Array.isReadonlyArrayNonEmpty(measured) && capacity > 0
	const best = peakSlot(points, capacity)

	const name = options.label
	const plot = plotPaths(points, Number.max(1, capacity))
	const status = options.pending === true ? 'reading' : 'not read'
	const aria = read
		? Option.match(best, {
				onNone: () => `${name}, idle`,
				onSome: found => {
					const value = metric === 'cpu' ? percentOf(found.value) : bytesLabel(found.value)
					return `${name}, peak ${value} at ${momentLabel(options.board, HOUR, found.index)}`
				}
			})
		: `${name}, ${status}`
	return h.span
		.key(metric)
		.class('deploy-track design-history-plot')
		.style({color: ink(metric)})
		.attrs({
			'aria-label': aria,
			'data-empty': !read && options.pending !== true ? '' : undefined,
			'data-metric': metric,
			'data-pending': options.pending === true ? '' : undefined,
			'data-single': read && measured.length === 1 ? '' : undefined,
			role: 'img',
			title: aria
		})
		.children(
			read &&
				h
					.el('svg')
					.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: plot.viewBox})
					.children(
						h.el('path').attrs({d: plot.fill, fill: 'currentColor', opacity: '0.14'}),
						h
							.el('path')
							.attrs({
								d: plot.line,
								fill: 'none',
								stroke: 'currentColor',
								'stroke-linecap': 'round',
								'stroke-linejoin': 'round',
								'vector-effect': 'non-scaling-stroke'
							})
					)
		)
}

function sortButton(h: WebHost, screen: DeployScreen, metric: Metric, axis: readonly string[]) {
	const sorted = Option.filter(screen.sort, current => current.metric === metric)
	const ascending = Option.exists(sorted, Struct.get('ascending'))
	const aria = sortLabel(sorted, metric)
	return screen.order(
		h.button
			.key(metric)
			.attrs({'aria-label': aria, 'data-selected': Option.isSome(sorted) ? '' : undefined, title: aria, type: 'button'})
			.children(
				h.span.children(axis[0]),
				Option.isSome(sorted) && h.span.attr('aria-hidden', 'true').children(ascending ? '↑' : '↓'),
				h.span.children(axis[1])
			),
		'click',
		metric
	)
}

function reference(h: WebHost) {
	return h.span.class('design-history-midpoint').attr('aria-hidden', 'true').children(CAPACITY_MIDPOINT)
}

function descendants(
	h: WebHost,
	screen: DeployScreen,
	board: Board,
	machine: Machine,
	proc: ReturnType<typeof subtree>
) {
	return h.div.class('deploy-processes').children(
		proc.error && h.div.class('deploy-message').attr('role', 'status').children('Process history incomplete'),
		Array.map(proc.rows, entry => {
			const label = entry.row.stopped ? `${entry.title} · Stopped` : entry.title
			return Option.match(entry.toggle, {
				onNone: () => h.div,
				onSome: id =>
					screen.toggleRoot(
						h.button.attrs({'aria-expanded': entry.expanded ? 'true' : 'false', type: 'button'}),
						'click',
						id
					)
			})
				.key(entry.row.key)
				.class('deploy-lane deploy-process')
				.style({'--depth': String.String(entry.depth)})
				.attrs({'data-stopped': entry.row.stopped ? '' : undefined})
				.children(
					h.span
						.class('deploy-identity')
						.attr('title', label)
						.children(
							processIcon(h, entry.row.label.name, entry.title),
							h.span.class('deploy-label').children(entry.title),
							entry.row.stopped &&
								h.span
									.class('deploy-stopped-mark')
									.attrs({'aria-label': 'Stopped', title: 'Stopped'})
									.children(Icon(h, 'stop', 12))
						),
					sparkline(h, entry.row.cpu, 100, 'cpu', {board, label: `${entry.title} CPU`, pending: proc.pending}),
					reference(h),
					sparkline(h, entry.row.memory, machine.memoryTotal, 'memory', {
						board,
						label: `${entry.title} RAM`,
						pending: proc.pending
					}),
					reference(h)
				)
		})
	)
}

function workload(h: WebHost, screen: DeployScreen, board: Board, machine: Machine, row: Lane) {
	const proc = subtree(board, row.app.item, screen)

	const identity = h.span
		.class('deploy-identity')
		.children(
			cover(h, row.app.item, cornerOf(row.app)),
			h.span.class('deploy-label').attr('title', row.app.title).children(row.app.title),
			restartBadge(h, row.app.restarts)
		)
	const cpu = sparkline(h, row.cpu, 100, 'cpu', {
		board,
		label: `${row.app.title} CPU`,
		pending: screen.history === 'pending'
	})
	const ram = sparkline(h, row.memory, machine.memoryTotal, 'memory', {
		board,
		label: `${row.app.title} RAM`,
		pending: screen.history === 'pending'
	})
	const details = link(h, screen, row.app.id)
	const expanded = proc.expanded ? 'true' : 'false'
	const root = proc.hasChildren
		? screen.toggleRoot(
				h.button
					.class('deploy-lane deploy-root-link')
					.attrs({
						'aria-expanded': expanded,
						'aria-label': `${proc.action} processes, ${rowLabel(row.app)}`,
						type: 'button'
					})
					.children(identity, cpu, reference(h), ram, reference(h)),
				'click',
				proc.id
			)
		: details
				.class('deploy-lane deploy-root-link')
				.attr('aria-label', rowLabel(row.app))
				.children(identity, cpu, reference(h), ram, reference(h))
	return h.div
		.key(row.app.id)
		.class('deploy-workload')
		.children(
			h.div.class('deploy-main').children(
				root,
				proc.hasChildren &&
					details
						.class('deploy-details')
						.attrs({'aria-label': `${row.app.title} details`, title: `${row.app.title} details`})
						.children(Icon(h, 'info.circle', 14))
			),
			(proc.expanded || proc.error) && descendants(h, screen, board, machine, proc)
		)
}

export function resourceBands(h: WebHost, board: Board, machine: Machine, id: Option.Option<AppId>) {
	const bands = capacityBands(board, machine, id)
	if (!hasReadings(bands)) return h.div.class('deploy-message').children('No readings in the last hour')
	return h.div.class('deploy-detail-bands').children(
		historyAxis(h, capacityAxis(board)),
		...Array.map(bands, band => {
			const best = peakSlot(band.points, band.capacity)
			const points = capacityPoints(band, {
				...colors,
				progress: band.metric === 'storage' ? colors.ink2 : ink(band.metric)
			})
			const label = Option.match(best, {
				onNone: () => `${band.note}, ${Array.isReadonlyArrayEmpty(points) ? 'not read' : 'idle'}`,
				onSome: found =>
					`${band.note}, peak ${band.metric === 'cpu' ? percentOf(found.value) : bytesLabel(found.value)} at ${momentLabel(board, HOUR, found.index)}`
			})
			return h.div
				.key(band.metric)
				.class('deploy-band')
				.attrs({'aria-label': label, role: 'img'})
				.children(
					h.span.class('deploy-band-label').attr('title', band.note).children(band.note),
					historyPlot(h, points, SLOTS, CAPACITY_MIDPOINT)
				)
		})
	)
}

function processAxis(h: WebHost, screen: DeployScreen, board: Board) {
	const axis = trackAxis(board, screen)
	return h.div
		.class('deploy-lane deploy-time')
		.children(
			h.span.attr('aria-hidden', 'true'),
			sortButton(h, screen, 'cpu', axis),
			h.span,
			sortButton(h, screen, 'memory', axis)
		)
}

export function detailHistories(h: WebHost, screen: DeployScreen) {
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(screen.detail) || !screen.detail.charted || Predicate.isUndefined(machine)) return
	const processes = subtree(screen.processBoard, screen.detail.item, screen, {detail: true})
	if (!processes.hasChildren) return
	return h.div
		.class('deploy-monitor')
		.children(
			processAxis(h, screen, screen.processBoard),
			descendants(h, screen, screen.processBoard, machine, processes)
		)
}

export function monitor(h: WebHost, screen: DeployScreen, machine: Machine, board: Board) {
	if (Array.isReadonlyArrayEmpty(screen.workloads)) return
	return h.div.class('deploy-monitor').children(
		processAxis(h, screen, board),
		Array.map(screen.workloads, row => workload(h, screen, board, machine, row))
	)
}
