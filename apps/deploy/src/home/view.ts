import {Array, Function, HashSet, Number, Option, Predicate, Queue, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Mount} from 'effect/ui'

import {SLOTS, momentLabel} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import {workloadInk} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {watch} from '@deslop/components/web/layout'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import {Tap, chartSlider} from '@deslop/components/web/mirror'
import type {MirrorTap} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {plotPaths} from '@deslop/components/web/plot'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import {contributor, peakPick, peak, processPeaks, ranked, timeline} from './screen.ts'
import type {Metric, MonitorParts, TimelineMetric, Series} from './screen.ts'
import type {App, Machine} from './web.ts'

import type {ItemId} from '#inventory/contract.ts'
import {INSTANCE_TRACK_PREFIX} from '#inventory/contract.ts'
import {cornerOf, rowLabel} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE, RESOURCE_SYMBOLS} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {checkedSince} from '#processes/screen.ts'
import {processList} from '#processes/shared.ts'

const LABEL = {cpu: 'CPU', memory: 'RAM', storage: 'Disk used'} as const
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

function paths(h: WebHost, points: Series, top: number) {
	const plot = plotPaths(points, top)
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: plot.viewBox})
		.children(
			h.el('path').attrs({d: plot.fill, fill: 'currentColor', opacity: '0.12'}),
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
					title: read ? `${LABEL[metric]} peak ${shown}${at}` : undefined
				})
				.children(read ? paths(h, samples, tops[metric]) : '—')
		})
}

// Pointer hover previews a minute without a press. The native slider still handles
// touch, drag and keyboard navigation.
const Hover = Mount.makeStream('DeployHover', {args: {}}, (node: unknown) =>
	watch<MirrorTap>(out => {
		if (!(node instanceof HTMLInputElement)) throw new TypeError('Expected a chart slider')
		function move(this: HTMLInputElement, event: PointerEvent) {
			if (event.pointerType !== 'mouse' || event.buttons !== 0) return
			const bounds = this.getBoundingClientRect()
			Queue.offerUnsafe(out, {
				index: Number.round(((event.clientX - bounds.left) / bounds.width) * Number.decrement(SLOTS), 0),
				keyed: false
			})
		}
		node.addEventListener('pointermove', move)
		return () => node.removeEventListener('pointermove', move)
	})
)

function total(
	h: WebHost,
	state: MonitorParts,
	points: Series,
	metric: TimelineMetric,
	time: string,
	capacity: number
) {
	const top = Number.max(capacity, Number.max(1e-6, peak(points)))
	const text = Option.match(points[state.index] ?? Option.none<number>(), {
		onNone: Function.constant('Not read'),
		onSome: metric === 'cpu' ? percentOf : bytesLabel
	})
	return state.watch(
		h.span
			.key(metric)
			.class('deploy-track')
			.children(
				h.span.class('deploy-readout').attr('aria-hidden', 'true').children(text),
				Array.some(points, Option.isSome) ? paths(h, points, top) : '—',
				state.watch(
					chartSlider(h, {label: LABEL[metric], slots: SLOTS}, {index: state.index, text: `${time}, ${text}`}),
					metric,
					Hover({})
				)
			),
		metric,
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

function processSymbol(name: string) {
	if (name === 'rg') return 'magnifyingglass'
	if (name === 'git') return 'point.topleft.down.to.point.bottomright.curvepath'
	if (name === 'claude') return 'bolt'
	return 'terminal'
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
	const processes = Array.map(hour.processes, track => ({
		...processPeaks(board, track),
		checked: Option.exists(Array.last(track.samples), sample => checkedSince(app.item, sample.time)),
		...Struct.pick(track, ['key', 'parentKey', 'label'])
	}))
	const pair = tracks(h, processes, Option.some(board))
	const live = Option.map(app.item.processes, rows => HashSet.fromIterable(Array.map(rows, Struct.get('key'))))
	const selected = pipe(
		state.process,
		Option.filter(
			key =>
				Array.some(processes, row => row.key === key) &&
				Option.exists(state.slot, slot => slot === board.first + state.index)
		),
		Option.orElse(() => contributor(processes, state.metric, state.index))
	)
	const sorted = Option.match(state.sort, {onNone: () => processes, onSome: sort => ranked(processes, sort)})
	return h.div.class('deploy-processes').children(
		(failed || Option.isSome(hour.processError)) &&
			h.div.class('deploy-message').attr('role', 'status').children('Process history incomplete'),
		Array.map(processList(sorted), entry => {
			const stopped =
				entry.row.checked &&
				String.startsWith(entry.row.key, INSTANCE_TRACK_PREFIX) &&
				Option.exists(live, keys => !HashSet.has(keys, entry.row.key))
			const label = stopped ? `${entry.title} · Stopped` : entry.title
			const at = peakPick(entry.row, state.metric)
			const button = h.button
				.key(entry.row.key)
				.class('deploy-lane')
				.style({'--depth': String.String(entry.depth)})
				.attrs({
					'aria-label': Option.match(at, {
						onNone: () => label,
						onSome: pick => `${label}, show peak ${LABEL[pick.metric]} at ${momentLabel(board, HOUR, pick.index)}`
					}),
					'aria-pressed': Option.contains(selected, entry.row.key) ? 'true' : 'false',
					'data-root': entry.depth === 0 ? '' : undefined,
					'data-stopped': stopped ? '' : undefined,
					title: entry.depth === 0 ? `${label} · No parent recorded in ${app.title}` : label,
					type: 'button'
				})
				.children(
					h.span
						.class('deploy-identity')
						.children(
							Icon(h, processSymbol(entry.row.label.name), 14),
							h.span.class('deploy-label').children(entry.title),
							stopped && Icon(h, 'clock', 12)
						),
					pair(entry.row)
				)
			return Option.match(at, {
				onNone: () => button.attr('disabled', ''),
				onSome: pick => state.focus(button, entry.row.key, pick)
			})
		})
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
								.children(tag, pair(row)),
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

export function caption(
	h: WebHost,
	screen: DeployScreen,
	machine: Machine,
	board: Option.Option<Board>,
	state: MonitorParts
) {
	return h.div.class('deploy-caption').children(
		Icon(h, 'chevron.right', 12),
		link(h, screen, MACHINE)
			.attr('title', machine.name)
			.children(Icon(h, 'server.rack', 16), h.span.children(machine.name)),
		h.span.attr('role', 'status').children(Option.getOrUndefined(screen.age)),
		h.span.children('1 h'),
		Option.getOrUndefined(Option.map(board, current => h.time.children(momentLabel(current, HOUR, state.index))))
	)
}

export function monitor(h: WebHost, screen: DeployScreen, machine: Machine, board: Board, state: MonitorParts) {
	const totals = timeline(board, Option.none())
	const rows = pipe(
		screen.list,
		Array.filter(app => !app.job && app.item.kind !== 'port'),
		Array.map((app, index) => ({...timeline(board, Option.some(itemOwner(app.item))), app, ink: workloadInk(index)}))
	)
	const pair = tracks(h, rows, Option.none())

	const time = momentLabel(board, HOUR, state.index)
	const storage = Array.map(board.moments, moment => Option.flatMap(moment, Struct.get('storage')))
	return h.div
		.class('deploy-monitor')
		.style({'--cursor': `${(100 * state.index) / Number.decrement(SLOTS)}%`})
		.children(
			h.div
				.class('deploy-lane deploy-sort')
				.children(
					h.span.class('deploy-disk').children(Icon(h, RESOURCE_SYMBOLS[LABEL.storage], 14), LABEL.storage),
					sortButton(h, state, 'cpu'),
					sortButton(h, state, 'memory')
				),
			h.div
				.class('deploy-lane deploy-totals')
				.children(
					total(h, state, storage, 'storage', time, machine.diskTotal),
					total(h, state, totals.cpu, 'cpu', time, 100),
					total(h, state, totals.memory, 'memory', time, machine.memoryTotal)
				),
			pipe(
				state.sort,
				Option.match({onNone: () => rows, onSome: sort => ranked(rows, sort)}),
				Array.map(row => workload(h, screen, state, board, row, pair))
			)
		)
}
