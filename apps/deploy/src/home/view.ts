import {Array, Function, HashSet, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {SLOTS, momentLabel} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import {workloadInk} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import {Tap, chartSlider} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {plotPaths} from '@deslop/components/web/plot'
import {meter} from '@deslop/components/web/row'
import {LogoTile} from '@deslop/components/web/tile'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import {Monitor, boundary, peak, processPeaks, ranked, timeline} from './screen.ts'
import type {Metric, MonitorParts, Series} from './screen.ts'
import type {App, Machine} from './web.ts'

import type {ItemId} from '#inventory/contract.ts'
import {INSTANCE_TRACK_PREFIX} from '#inventory/contract.ts'
import {cornerOf, markOf, rowLabel} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE, RESOURCE_SYMBOLS} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {processTrackUsage} from '#metrics/shared.ts'

const LABEL = {cpu: 'CPU', memory: 'RAM'} as const
type Readings = Record<Metric, Series>
type Lane = Readings & {readonly app: App; readonly ink: string}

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

function scale(rows: readonly Readings[], metric: Metric) {
	return Array.reduce(rows, 1e-6, (max, row) => Number.max(max, peak(row[metric])))
}

function paths(
	h: WebHost,
	points: Series,
	top: number,
	layers: readonly {readonly d: string; readonly ink: string}[] = []
) {
	const plot = plotPaths(points, top)
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: plot.viewBox})
		.children(
			h.el('path').attrs({d: plot.fill, fill: 'currentColor', opacity: '0.12'}),
			Array.map(layers, (layer, index) =>
				h.el('path').key(String.String(index)).attrs({d: layer.d, fill: layer.ink, opacity: '0.75'})
			),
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
}

function tracks(h: WebHost, rows: readonly Readings[], board: Option.Option<Board>) {
	const tops = {cpu: scale(rows, 'cpu'), memory: scale(rows, 'memory')}
	return (row: Readings) =>
		Array.map(['cpu', 'memory'] as const, metric => {
			const samples = row[metric]
			const value = peak(samples)
			const shown = metric === 'cpu' ? percentOf(value) : bytesLabel(value)
			const selected = Array.findFirstIndex(samples, Option.contains(value))
			const read = Option.isSome(selected)
			const when = Option.isNone(board)
				? undefined
				: Option.getOrUndefined(Option.map(selected, index => momentLabel(board.value, HOUR, index)))
			const at = Predicate.isUndefined(when) ? '' : ` at ${when}`
			return h.span
				.key(metric)
				.class('deploy-track')
				.attrs({
					'aria-label': read ? `${LABEL[metric]} peak ${shown}${at}` : `${LABEL[metric]} not read`,
					'data-single': read && Array.getSomes(samples).length === 1 ? '' : undefined,
					role: 'img',
					title: Predicate.isUndefined(when) ? undefined : `${LABEL[metric]} peak${at}`
				})
				.children(read ? paths(h, samples, tops[metric]) : '—')
		})
}

function total(h: WebHost, state: MonitorParts, points: Series, rows: readonly Lane[], metric: Metric, time: string) {
	const top = Number.max(1e-6, peak(points) * 1.1)
	const bounds = Array.scan(rows, Array.empty<Option.Option<number>>(), (base, row) =>
		boundary(points, base, row[metric])
	)
	const layers = Array.map(rows, (row, index) => ({
		d: plotPaths(bounds[Number.increment(index)] ?? [], top).fill,
		ink: row.ink
	}))
	const text = Option.match(points[state.index] ?? Option.none<number>(), {
		onNone: Function.constant('Not read'),
		onSome: metric === 'cpu' ? percentOf : bytesLabel
	})
	return state.watch(
		h.span
			.key(metric)
			.class('deploy-track')
			.children(
				Array.some(points, Option.isSome) ? paths(h, points, top, Array.reverse(layers)) : '—',
				chartSlider(h, {label: LABEL[metric], slots: SLOTS}, {index: state.index, text: `${time}, ${text}`})
			),
		Tap({})
	)
}

function sortButton(h: WebHost, state: MonitorParts, metric: Metric) {
	const label = LABEL[metric]
	const sorted = Option.filter(state.sort, current => current.metric === metric)
	const ascending = Option.exists(sorted, Struct.get('ascending'))
	return state.order(
		h.button
			.key(metric)
			.attrs({
				'aria-label': `Sort by peak ${label}, ${Option.isSome(sorted) && !ascending ? 'ascending' : 'descending'}`,
				'data-selected': Option.isSome(sorted) ? '' : undefined,
				type: 'button'
			})
			.children(
				Icon(h, RESOURCE_SYMBOLS[label], 14),
				label,
				h.span
					.class('deploy-direction')
					.attr('data-up', ascending ? '' : undefined)
					.children(Icon(h, 'chevron.down', 12))
			),
		metric
	)
}

function children(h: WebHost, state: MonitorParts, board: Board, read: DeployScreen['tracks'], app: App) {
	const hour = Option.getOrUndefined(AsyncResult.value(read))
	const failed = AsyncResult.isFailure(read) && !read.waiting
	if (Predicate.isUndefined(hour) || isSavedRead(read) || Array.isReadonlyArrayEmpty(hour.processes)) {
		const note =
			Predicate.isUndefined(hour) || isSavedRead(read) ? 'Reading processes…' : 'No process readings this hour'
		return h.div
			.class('deploy-message')
			.attr('role', 'status')
			.children(failed || Option.isSome(hour?.processError ?? Option.none()) ? 'Process history unavailable' : note)
	}
	const processes = Array.map(hour.processes, track => ({...processPeaks(board, track), track}))
	const pair = tracks(h, processes, Option.some(board))
	const live = Option.map(app.item.processes, rows =>
		HashSet.fromIterable(Array.map(processTrackUsage(rows), Struct.get('key')))
	)
	return h.div.class('deploy-processes').children(
		(failed || Option.isSome(hour.processError)) &&
			h.div.class('deploy-message').attr('role', 'status').children('Process history incomplete'),
		Array.map(
			ranked(
				processes,
				Option.getOrElse(state.sort, () => ({ascending: false, metric: 'cpu' as const}))
			),
			row => {
				const mark = markOf(row.track.label.name, Option.none())
				const stopped =
					String.startsWith(row.track.key, INSTANCE_TRACK_PREFIX) &&
					Option.exists(live, keys => !HashSet.has(keys, row.track.key))
				const title = stopped ? `${row.track.label.name} · Stopped` : row.track.label.name
				return h.div
					.key(row.track.key)
					.class('deploy-lane')
					.children(
						h.span
							.class('deploy-identity')
							.children(
								LogoTile(h, {...mark, ...(stopped ? {badge: 'clock' as const} : {}), symbol: 'terminal'}),
								h.span.class('deploy-label').attrs({'aria-label': title, title}).children(row.track.label.name),
								h.small.children(row.track.label.detail)
							),
						pair(row)
					)
			}
		)
	)
}

function workload(
	h: WebHost,
	screen: DeployScreen,
	state: MonitorParts,
	board: Board,
	row: Lane,
	pair: ReturnType<typeof tracks>
) {
	const app = row.app
	const id = historyApp(app.item)
	const expanded = Option.exists(id, key => Option.contains(screen.expanded, key))
	const tag = h.span
		.class('deploy-identity')
		.children(
			h.span
				.class('deploy-fold')
				.children(Option.isSome(id) && Icon(h, expanded ? 'chevron.down' : 'chevron.right', 12)),
			cover(h, app.item, cornerOf(app)),
			h.span.class('deploy-label').attr('title', app.title).children(app.title)
		)
	const more = link(h, screen, app.id)
	return h.div
		.key(app.id)
		.class('deploy-workload')
		.style({'--trace': row.ink})
		.children(
			h.div.class('deploy-main').children(
				Option.match(id, {
					onNone: () => more.class('deploy-lane').attr('aria-label', rowLabel(app)).children(tag, pair(row)),
					onSome: key =>
						screen.expand(
							h.button
								.class('deploy-lane')
								.attrs({
									'aria-expanded': expanded ? 'true' : 'false',
									'aria-label': `${rowLabel(app)} processes`,
									type: 'button'
								})
								.children(tag, !expanded && pair(row)),
							key
						)
				}),
				Option.isSome(id) &&
					more
						.class('deploy-details')
						.attr('aria-label', `${app.title} details`)
						.children(Icon(h, 'chevron.right', 14))
			),
			expanded && children(h, state, board, screen.tracks, app)
		)
}

export function monitor(h: WebHost, screen: DeployScreen, machine: Machine, board: Board) {
	const totals = timeline(board, Option.none())
	const rows = pipe(
		screen.list,
		Array.filter(app => !app.job && app.item.kind !== 'port'),
		Array.map((app, index) => ({...timeline(board, Option.some(itemOwner(app.item))), app, ink: workloadInk(index)}))
	)
	const pair = tracks(h, rows, Option.none())
	return Monitor(h, {
		key: 'monitor',
		props: {first: board.first},
		view: state => {
			const time = momentLabel(board, HOUR, state.index)
			return h.div
				.class('deploy-monitor')
				.style({'--cursor': `${(100 * state.index) / Number.decrement(SLOTS)}%`})
				.children(
					h.div
						.class('deploy-caption')
						.children(
							link(h, screen, MACHINE).children(Icon(h, 'server.rack', 16), machine.name),
							h.span.attr('role', 'status').children(Option.getOrUndefined(screen.age)),
							h.span.children('1 h'),
							h.time.children(time)
						),
					h.div
						.class('deploy-lane deploy-sort')
						.children('App', sortButton(h, state, 'cpu'), sortButton(h, state, 'memory')),
					h.div
						.class('deploy-lane deploy-totals')
						.children(
							h.span
								.class('deploy-disk')
								.children(
									Icon(h, 'internaldrive', 14),
									'Disk',
									Option.match(machine.diskUsed, {
										onNone: Function.constant('—'),
										onSome: used => meter(h, used / machine.diskTotal, {label: machine.disk})
									})
								),
							total(h, state, totals.cpu, rows, 'cpu', time),
							total(h, state, totals.memory, rows, 'memory', time)
						),
					pipe(
						state.sort,
						Option.match({onNone: () => rows, onSome: sort => ranked(rows, sort)}),
						Array.map(row => workload(h, screen, state, board, row, pair))
					)
				)
		}
	})
}
