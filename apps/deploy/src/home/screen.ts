import {
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	MutableHashMap,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {SLOTS, momentLabel} from '@deslop/components/board'
import {SORT_SYMBOLS} from '@deslop/components/components'
import {
	countFormat,
	countOf,
	memoryFigure,
	percentFigure,
	percentOf,
	rangeLabel,
	READING
} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {AppId, InventoryItem, ProcessLabel, ProcessTrack} from '#inventory/contract.ts'
import {INSTANCE_TRACK_PREFIX} from '#inventory/contract.ts'
import type {listItem} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'
import type {Board} from '#machine/screen.ts'
import {
	HIGH_LOAD,
	NEARLY_FULL,
	boardEnd,
	boardOf,
	cpuAt,
	fixedLinePoints,
	memoryAt,
	slotNumber,
	storageAt
} from '#machine/screen.ts'
import {AppHour, ProcessUsage, ProcessHistory} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'
import {checkedSince} from '#processes/screen.ts'
import {processList} from '#processes/shared.ts'

// Trouble ranks first, then a spike, then the rest.
export const LABEL = {cpu: 'CPU', memory: 'RAM', storage: 'Disk'} as const

export type Metric = typeof Metric.Type
export const Metric = Schema.Literals(['cpu', 'memory'])
export type TimelineMetric = typeof TimelineMetric.Type
export const TimelineMetric = Schema.Literals(['cpu', 'memory', 'storage'])
export type Series = readonly Option.Option<number>[]

export class Sort extends Schema.Class<Sort, {readonly brand: unique symbol}>('deploy/Sort')({
	ascending: Schema.Boolean,
	metric: Metric
}) {}

export function peak(points: Series) {
	return Array.reduce(points, 0, (top, point) =>
		Option.match(point, {onNone: () => top, onSome: value => Number.max(top, value)})
	)
}

export function peakSlot(points: Series, capacity: number) {
	if (capacity <= 0) return Option.none<{readonly fraction: number; readonly index: number; readonly value: number}>()
	const value = peak(points)
	if (value <= 0) return Option.none<{readonly fraction: number; readonly index: number; readonly value: number}>()
	return pipe(
		points,
		Array.findFirstIndex(Option.contains(value)),
		Option.map(index => ({fraction: Number.clamp(value / capacity, {maximum: 1, minimum: 0}), index, value}))
	)
}

// A service holding a tenth of the machine's CPU, more than one core of ten, is spiking: it ranks under trouble and its figure takes the warning ink.
export const SPIKE = 10

export function peakTone(fraction: number) {
	if (fraction >= NEARLY_FULL) return 'error' as const
	if (fraction >= HIGH_LOAD) return 'warning' as const
	return undefined
}

// The readings the home ranks apps by, by metric: CPU as a share of the machine, RAM and disk in bytes.
const READS = {cpu: cpuAt, memory: memoryAt, storage: storageAt} satisfies Record<TimelineMetric, typeof cpuAt>

// One app's newest reading of `metric` over the board, what share of the machine that is, and its figure: `3 %`, `212 MB`, `1.2 GB`.
export function usageReading(
	board: Board,
	id: AppId,
	metric: TimelineMetric,
	machine: {readonly diskTotal: number; readonly memoryTotal: number}
) {
	const capacity = {cpu: 100, memory: machine.memoryTotal, storage: machine.diskTotal}[metric]
	return pipe(
		Array.findLast(board.moments, moment => Option.isSome(READS[metric](moment, Option.some(id)))),
		Option.flatMap(moment => READS[metric](moment, Option.some(id))),
		Option.map(value => ({
			figure: metric === 'cpu' ? percentFigure(value) : memoryFigure(value / 1e6),
			share: capacity > 0 ? Number.clamp(value / capacity, {maximum: 1, minimum: 0}) : 0,
			value
		}))
	)
}

// The newest reading of the hour, which a row's figures report.
export function latestOf(series: Series) {
	return Option.flatten(Array.findLast(series, Option.isSome))
}

// A row's newest CPU and memory in words: "CPU 3 % · RAM 96 MB", a dash for a reading it lacks.
export function figuresOf(cpu: Option.Option<number>, memory: Option.Option<number>) {
	return `${LABEL.cpu} ${Option.match(cpu, {onNone: Function.constant('—'), onSome: percentOf})} · ${LABEL.memory} ${Option.match(memory, {onNone: Function.constant('—'), onSome: bytesLabel})}`
}

// A process's newest reading of the metric the home ranks by; disk is its app's alone, so there a process names its CPU and RAM instead.
export function processFigure(row: {readonly cpu: Series; readonly memory: Series}, metric: TimelineMetric) {
	if (metric === 'storage') return figuresOf(latestOf(row.cpu), latestOf(row.memory))
	return Option.match(latestOf(row[metric]), {
		onNone: Function.constant('—'),
		onSome: value => (metric === 'cpu' ? percentOf(value) : bytesLabel(value))
	})
}

// Each board's series per app, kept while the board is the one drawn, so a redraw that changed no reading hands every row the same series and its spark isn't built again.
const timelines = new WeakMap<Board, MutableHashMap.MutableHashMap<string, ReturnType<typeof timelineOf>>>()

function timelineOf(board: Board, id: Option.Option<AppId>) {
	return {cpu: Array.map(board.moments, m => cpuAt(m, id)), memory: Array.map(board.moments, m => memoryAt(m, id))}
}

export function timeline(board: Board, id: Option.Option<AppId>) {
	const kept = timelines.get(board) ?? MutableHashMap.empty()
	timelines.set(board, kept)
	const key = Option.getOrElse(id, Function.constant(''))
	return pipe(
		kept,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			const made = timelineOf(board, id)
			MutableHashMap.set(kept, key, made)
			return made
		})
	)
}

// The range's start, its middle, and its end: now, or the newest slot's end once the readings stopped.
export function capacityAxis(board: Board) {
	return [momentLabel(board, board.range, 0), momentLabel(board, board.range, SLOTS / 2), boardEnd(board)]
}

// A retained hour ends at the recorded time, not necessarily now.
export function trackAxis(board: Board, state: {readonly stale: boolean}) {
	return state.stale ? [momentLabel(board, board.range, 0), boardEnd(board)] : [`−${rangeLabel(board.range)}`, 'Now']
}

export function capacityBands(
	board: Board,
	machine: {readonly diskTotal: number; readonly memoryTotal: number},
	id: Option.Option<AppId>
) {
	const totals = timeline(board, id)
	return [
		{capacity: 100, metric: 'cpu', note: LABEL.cpu, points: totals.cpu},
		{capacity: machine.memoryTotal, metric: 'memory', note: LABEL.memory, points: totals.memory},
		...(Option.isSome(id)
			? []
			: [
					{
						capacity: machine.diskTotal,
						metric: 'storage',
						note: 'Disk used',
						points: Array.map(board.moments, moment => Option.flatMap(moment, Struct.get('storage')))
					} as const
				])
	] as const
}
export type CapacityBand = ReturnType<typeof capacityBands>[number]

export function hasReadings(bands: readonly CapacityBand[]) {
	return Array.some(bands, band => band.capacity > 0 && Array.some(band.points, Option.isSome))
}

// What a track's header says of its peak: a share of capacity, as the host strip sets its three side by side, or the reading itself, as a detail does.
export type PeakNote = typeof PeakNote.Type
export const PeakNote = Schema.Literals(['share', 'reading'])

// A resource over the span as a track: its readings on fixed 0–100 % of real capacity, where a slot not read breaks the line, and its peak, inked once it needs a look. A service's CPU needs one from a spike, as its row in the ranking does; the rest near capacity.
export function trackOf(
	band: {readonly capacity: number; readonly metric: TimelineMetric; readonly points: Series},
	options: {readonly note: PeakNote; readonly service: boolean}
) {
	const top = peakSlot(band.points, band.capacity)
	const read = band.capacity > 0 && Array.some(band.points, Option.isSome)
	const tone = Option.flatMap(top, found =>
		Option.fromUndefinedOr(
			options.service && band.metric === 'cpu'
				? Option.getOrUndefined(Option.liftPredicate('warning' as const, () => found.value >= SPIKE))
				: peakTone(found.fraction)
		)
	)
	const figure = Option.map(top, found => (band.metric === 'cpu' ? percentOf(found.value) : bytesLabel(found.value)))
	// Every header names its figure a peak, so none reads as a live value; an unread track says so with a dash.
	const idle = read ? `peak ${percentOf(0)}` : '—'
	return {
		capacity: band.capacity,
		label: LABEL[band.metric],
		metric: band.metric,
		note: Option.match(top, {
			onNone: () => idle,
			onSome: found =>
				`peak ${options.note === 'share' ? percentOf(found.fraction * 100) : Option.getOrElse(figure, Function.constant(''))}`
		}),
		peak: Option.map(top, found => ({x: found.index, y: found.fraction})),
		points: fixedLinePoints(band.points, band.capacity),
		read,
		// The readings as read, which the web's spark scales to the capacity itself.
		series: band.points,
		// What VoiceOver and a hover read for the track: its peak and what it is of, or that it is idle or unread.
		summary: Option.match(figure, {
			onNone: () => `${LABEL[band.metric]} ${read ? 'idle' : 'not read'}`,
			onSome: value => `${LABEL[band.metric]} peak ${value}`
		}),
		tone: Option.getOrUndefined(tone)
	}
}
export type Track = ReturnType<typeof trackOf>

// A moment on the board's slots: slot `i` is drawn at `i`, so a moment within it lands where its reading does.
export function slotPosition(board: Board, time: DateTime.Utc) {
	return DateTime.toEpochMillis(time) / board.slot - board.first - 0.5
}

// A service's restarts over the hour Deploy reads them for, as moments on the board's slots, each under the spike it caused. Its hairline runs only over that hour, which a longer range shows at its right end; a lone restart, such as an update, takes no ink.
export function restartTrack(
	board: Board,
	restarts: {readonly at: readonly DateTime.Utc[]; readonly pending: boolean}
) {
	const hour = rangeLabel('1h')
	const counted = Array.isReadonlyArrayEmpty(restarts.at)
		? {note: `None in ${hour}`, summary: 'Restarts, none in the last hour'}
		: {
				note: `${countFormat.format(restarts.at.length)} in ${hour}`,
				summary: `Restarts, ${countOf(restarts.at.length, 'restart', 'restarts')} in the last hour`
			}
	// The span's right edge is now, which may fall inside its newest slot; a restart before the span's left edge is counted but not drawn.
	const to = Number.clamp(slotPosition(board, board.time), {maximum: SLOTS - 0.5, minimum: -0.5})
	return {
		at: pipe(
			restarts.at,
			Array.map(at => slotPosition(board, at)),
			Array.filter(at => at >= -0.5),
			Array.map(at => Number.min(at, to))
		),
		from: Number.clamp(slotPosition(board, DateTime.subtractDuration(board.time, Duration.hours(1))), {
			maximum: to,
			minimum: -0.5
		}),
		label: 'Restarts',
		note: restarts.pending ? READING : counted.note,
		summary: restarts.pending ? `Restarts, ${READING}` : counted.summary,
		to,
		tone: restarts.at.length > 1 ? ('error' as const) : undefined
	}
}

// What process rows are titled where no axis names their span: they keep the last hour whatever the range.
export const PROCESS_HOUR = 'Processes · last hour'

// Each range's board with its hour, kept while the board is the one drawn.
const hours = new WeakMap<Board, Board>()

// Processes are read over the last hour whatever the range, so their rows draw on an hour board ending where the range's does, and their axis says so.
export function hourOf(board: Board) {
	if (board.range === '1h') return board
	const kept = hours.get(board)
	if (Predicate.isNotUndefined(kept)) return kept
	const made = {
		...boardOf(
			{
				disks: [],
				error: Option.none(),
				latestCpu: Option.none(),
				load: [],
				samples: [],
				stale: false,
				time: board.time
			},
			'1h'
		),
		pending: board.pending
	}
	hours.set(board, made)
	return made
}

// Keep brief spikes, even in a minute with just one observation. Missing processes leave a gap.
export function processPeaks(board: Board, track: Pick<ProcessHistory, 'samples'>) {
	const cpu = Array.makeBy(SLOTS, () => Option.none<number>())
	const memory = Array.makeBy(SLOTS, () => Option.none<number>())
	const end = DateTime.toEpochMillis(board.time)
	for (const sample of track.samples) {
		const time = DateTime.toEpochMillis(sample.time)
		if (time > end - board.slot * SLOTS && time <= end) {
			const i = Number.max(0, slotNumber(board.slot, time) - board.first)
			Option.map(sample.cpu, value => {
				cpu[i] = Option.some(Number.max(Option.getOrUndefined(cpu[i] ?? Option.none()) ?? 0, value))
			})
			memory[i] = Option.some(Number.max(Option.getOrUndefined(memory[i] ?? Option.none()) ?? 0, sample.memory))
		}
	}
	return {cpu, memory}
}

export function ranked<A extends Record<Metric, Series>>(
	rows: readonly A[],
	sort: {readonly ascending: boolean; readonly metric: Metric}
) {
	return pipe(
		rows,
		Array.map(row => ({maximum: peak(row[sort.metric]), row})),
		Array.sortWith(Struct.get('maximum'), sort.ascending ? Number.Order : Order.flip(Number.Order)),
		Array.map(Struct.get('row'))
	)
}

// Descending peak, then ascending peak, then back to default order.
export function nextSort(current: Option.Option<Sort>, metric: Metric) {
	return Option.match(current, {
		onNone: () => Option.some(Sort.make({ascending: false, metric})),
		onSome: found => {
			if (found.metric !== metric) return Option.some(Sort.make({ascending: false, metric}))
			if (!found.ascending) return Option.some(Sort.make({ascending: true, metric}))
			return Option.none<Sort>()
		}
	})
}

// The iPhone's sort menu: problems first, as the inventory orders rows, or by a metric's peak.
export type SortChoice = typeof SortChoice.Type
export const SortChoice = Schema.Literals(['problems', 'cpu', 'memory'])

// The order a sort choice leaves: the chosen metric again turns its direction and a third time returns to problems first, as the web's header does.
export function sortBy(current: Option.Option<Sort>, choice: SortChoice) {
	return choice === 'problems' ? Option.none<Sort>() : nextSort(current, choice)
}

// The sort menu's choices, the current one checked, a metric's chevron saying which way it runs.
export function sortChoices(sort: Option.Option<Sort>) {
	return [
		Control.cases.Choice.make({
			checked: Option.isNone(sort),
			id: 'problems',
			label: 'Problems first',
			symbol: Option.some('exclamationmark.triangle')
		}),
		...Array.map(Metric.literals, metric => {
			const sorted = Option.filter(sort, current => current.metric === metric)
			return Control.cases.Choice.make({
				checked: Option.isSome(sorted),
				id: metric,
				label: `${LABEL[metric]} peak`,
				symbol: Option.some(SORT_SYMBOLS[Option.exists(sorted, Struct.get('ascending')) ? 'ascending' : 'descending'])
			})
		})
	]
}

export function toggleRoot(expanded: readonly string[], id: string) {
	return Array.contains(expanded, id) ? Array.filter(expanded, existing => existing !== id) : [...expanded, id]
}

export type ProcessRowSeries = {
	readonly cpu: Series
	readonly key: string
	readonly label: ProcessLabel
	readonly memory: Series
	readonly parentKey: Option.Option<string>
	readonly stopped: boolean
}

// Inventory can lead history by a scan. Keep new children visible while their first sample arrives.
// During a rollout an older executable summary can overlap several newer instance tracks.
function appProcesses(
	board: Board,
	item: InventoryItem,
	read: Option.Option<AppRead>,
	options: {readonly collapsed: boolean}
) {
	const hour = pipe(
		read,
		Option.filter(found => !isSavedRead(found)),
		Option.flatMap(AsyncResult.value)
	)
	const failed = Option.exists(read, found => AsyncResult.isFailure(found) && !found.waiting && !isSavedRead(found))
	const error = failed || Option.exists(hour, found => Option.isSome(found.processError))
	const pending = Option.isSome(historyApp(item)) && Option.isNone(hour) && !failed
	// Skip minute projections when inventory alone establishes that the row opens.
	if (options.collapsed && Option.exists(item.processes, Array.isReadonlyArrayNonEmpty)) {
		return {error, pending, rows: Array.empty<ProcessRowSeries>()}
	}
	const tracks = Option.match(hour, {onNone: Array.empty<ProcessHistory>, onSome: Struct.get('processes')})
	const live = Option.getOrElse(item.processes, Array.empty)
	const current = Record.fromIterableBy(live, Struct.get('key'))
	const known = Record.fromIterableBy(tracks, Struct.get('key'))
	const names = pipe(
		[...tracks, ...live],
		Array.filter(row => String.startsWith(row.key, INSTANCE_TRACK_PREFIX)),
		Array.map(row => row.label.name),
		HashSet.fromIterable
	)
	return {
		error,
		pending,
		rows: pipe(
			[...tracks, ...Array.filter(live, row => !Record.has(known, row.key))],
			Array.filter(row => String.startsWith(row.key, INSTANCE_TRACK_PREFIX) || !HashSet.has(names, row.label.name)),
			Array.map(row => {
				const measured = current[row.key]
				const track = known[row.key]
				const last = Array.last(track?.samples ?? [])
				const stopped =
					Predicate.isUndefined(measured) &&
					Option.isSome(item.processes) &&
					Option.exists(last, sample => checkedSince(item, sample.time))
				return {
					...processPeaks(hourOf(board), {
						samples:
							track?.samples ??
							(Predicate.isUndefined(measured)
								? []
								: Option.toArray(
										Option.map(item.processesAt, time =>
											ProcessUsage.make({cpu: measured.cpu, memory: measured.memory, time})
										)
									))
					}),
					key: row.key,
					label: measured?.label ?? row.label,
					parentKey: Option.orElse(row.parentKey, () => measured?.parentKey ?? Option.none<string>()),
					stopped
				} satisfies ProcessRowSeries
			})
		)
	}
}

// An app opens the entire forest. In its detail only a top-level process can open a branch.
export function subtree(
	board: Board,
	item: InventoryItem,
	state: {
		readonly expanded: readonly string[]
		readonly sort: Option.Option<Sort>
		readonly track: (id: AppId) => Option.Option<AppRead>
	},
	options: {readonly detail?: boolean} = {}
) {
	const id = itemOwner(item)
	const detail = options.detail === true
	const collapsed = !detail && !Array.contains(state.expanded, id)
	const proc = appProcesses(board, item, state.track(id), {collapsed})
	const visible = Array.filter(proc.rows, row => !row.stopped || Array.some(row.memory, Option.isSome))
	const hasChildren =
		Array.isReadonlyArrayNonEmpty(visible) ||
		(collapsed && Option.exists(item.processes, Array.isReadonlyArrayNonEmpty))
	const expanded = hasChildren && !collapsed
	const entries = expanded
		? processList(Option.match(state.sort, {onNone: () => visible, onSome: sort => ranked(visible, sort)}))
		: []
	const [, branches] = Array.mapAccum(entries, false, (shown, entry, index) => {
		const root = entry.depth === 0
		const key =
			detail && root && (entries[Number.increment(index)]?.depth ?? 0) > 0
				? Option.some(`${id}:${entry.row.key}`)
				: Option.none<string>()
		const open = root ? Option.exists(key, target => Array.contains(state.expanded, target)) : shown
		return [
			open,
			Option.liftPredicate(
				{...entry, depth: detail ? entry.depth : Number.increment(entry.depth), expanded: root && open, toggle: key},
				() => !detail || root || open
			)
		]
	})
	return {
		action: expanded ? 'Collapse' : 'Expand',
		error: proc.error,
		expanded,
		hasChildren,
		id,
		pending: proc.pending,
		rows: Array.getSomes(branches)
	}
}

export function sortLabel(sorted: Option.Option<Sort>, metric: Metric) {
	const label = LABEL[metric]
	if (Option.isNone(sorted)) return `Sort by peak ${label}, descending`
	return Option.exists(sorted, Struct.get('ascending')) ? `Clear ${label} sort` : `Sort by peak ${label}, ascending`
}

// Containers and other visible services outside the sampler have inventory readings only.
// Keep those observations in this screen for one hour. Never backfill the time before it opened.
export function inventoryHistory(item: InventoryItem, previous: Option.Option<AppRead>) {
	const time = Option.getOrUndefined(item.processesAt)
	const live = Option.getOrUndefined(item.processes)
	if (Predicate.isUndefined(time) || Predicate.isUndefined(live)) return previous
	const last = Option.flatMap(previous, AsyncResult.value)
	if (Option.exists(last, hour => DateTime.isGreaterThanOrEqualTo(hour.time, time))) return previous
	const after = DateTime.subtract(time, {hours: 1})
	const known = pipe(last, Option.map(Struct.get('processes')), Option.getOrElse(Array.empty<ProcessHistory>))
	const current = Record.fromIterableBy(live, Struct.get('key'))
	const tracks = Record.fromIterableBy(known, Struct.get('key'))
	const processes = Array.flatMap(
		[...known, ...Array.filter(live, row => !Record.has(tracks, row.key))],
		(row: ProcessTrack | ProcessHistory) => {
			const scan = current[row.key]
			const retained = Array.filter(tracks[row.key]?.samples ?? [], sample =>
				DateTime.isGreaterThan(sample.time, after)
			)
			const samples = Predicate.isUndefined(scan)
				? retained
				: Array.append(retained, ProcessUsage.make({cpu: scan.cpu, memory: scan.memory, time}))
			if (Array.isReadonlyArrayEmpty(samples)) return []
			return [
				ProcessHistory.make({
					key: row.key,
					label: scan?.label ?? row.label,
					parentKey: Option.orElse(row.parentKey, () => scan?.parentKey ?? Option.none<string>()),
					samples
				})
			]
		}
	)
	if (Array.isReadonlyArrayEmpty(processes)) return Option.none<AppRead>()
	return Option.some(
		AsyncResult.success(
			AppHour.make({
				processError: Option.none(),
				processes,
				restartError: Option.none(),
				restartPending: false,
				restarts: [],
				time
			})
		)
	)
}

// A workload's restarts in the last hour, as its row says them on the web and the iPhone.
export function restartsLine(count: number) {
	return count <= 0 ? undefined : `${countOf(count, 'restart', 'restarts')} in ${rangeLabel('1h')}`
}

// Whether a row says its state in words: when it isn't running as it should, and always for a job, a listener or another page's item, which have no meters to show instead.
export function saysState(app: {
	readonly item: {readonly kind: string}
	readonly job: boolean
	readonly page: string
	readonly status: {readonly tone: string}
}) {
	return app.status.tone !== 'healthy' || app.job || app.page !== 'apps' || app.item.kind === 'port'
}

// What an app's row says of it in words: how long it has run, or, needing a look, its restarts in the hour or why it stopped; then its figures when it has them.
export function appLine(app: ReturnType<typeof listItem>, figures: Option.Option<string>) {
	const restarts = Option.fromUndefinedOr(restartsLine(app.restarts))
	const reason = Option.fromUndefinedOr(app.reason)
	return pipe(
		[
			app.status.tone === 'healthy'
				? Option.orElse(app.uptime, () => Option.orElse(restarts, () => reason))
				: Option.orElse(restarts, () => Option.orElse(reason, () => app.uptime)),
			figures
		],
		Array.getSomes,
		Array.join(' · '),
		Option.liftPredicate(String.isNonEmpty)
	)
}

// A row's line with what needs a look first: its state word, as `Failed · exit 1`, or its restarts while it runs, as `2 restarts in 1 h · up 46 min`; else how long it has run.
export function stateLine(app: ReturnType<typeof listItem>) {
	const lead =
		app.status.tone === 'healthy'
			? Option.filter(Option.fromUndefinedOr(restartsLine(app.restarts)), () => app.restarts > 1)
			: Option.liftPredicate(app.trailing, () => app.trailing !== '—')
	return pipe(
		[lead, Option.filter(appLine(app, Option.none()), line => !Option.contains(lead, line))],
		Array.getSomes,
		Array.join(' · '),
		Option.liftPredicate(String.isNonEmpty)
	)
}

// What marks a preview among the apps, in place of a state that needs no look.
export const PREVIEW = 'preview'

// The state a row shows in a chip, only when it needs a look: a state that isn't running as it should in its own words, or repeated restarts of one that runs. A job waiting for its next run says when as its value instead.
export function chipOf(app: {
	readonly item: {readonly kind: string}
	readonly job: boolean
	readonly page: string
	readonly restarts: number
	readonly status: {readonly tone: State}
	readonly trailing: string
}) {
	if (saysState(app) && app.status.tone !== 'scheduled' && app.trailing !== '—') {
		return Option.some({
			label: app.trailing,
			state: app.status.tone === 'healthy' ? ('muted' as const) : app.status.tone
		})
	}
	if (app.restarts > 1) {
		return Option.some({label: countOf(app.restarts, 'restart', 'restarts'), state: 'warning' as const})
	}
	return Option.none()
}

// Rows that need a look lead the page: failures, then warnings and repeated restarts, each group keeping the inventory's order.
export function lookRank(app: {readonly restarts: number; readonly status: {readonly tone: State}}) {
	if (app.status.tone === 'error') return 0
	if (app.status.tone === 'warning' || app.restarts > 1) return 1
	return 2
}

// How hot a row runs, which the home ranks by: trouble first, as a failed or restarting service, then a spike, then the rest by load.
export type Heat = typeof Heat.Type
export const Heat = Schema.Literals(['error', 'warning', 'calm'])

// Where a row ranks: trouble, then a warning state or a spike, then a service that keeps restarting, as a crash loop between its runs, then the rest.
export function heatTier(
	app: {readonly restarts: number; readonly status: {readonly tone: State}},
	cpu: Option.Option<number>
) {
	const rank = lookRank(app)
	if (rank === 0) return 0
	if (app.status.tone === 'warning' || Option.exists(cpu, value => value >= SPIKE)) return 1
	return rank === 1 ? 2 : 3
}

// The ink of a tier: trouble in the error colour, a spike or restarts in the warning colour.
export function heatOf(tier: number): Heat {
	if (tier === 0) return 'error'
	return tier === 3 ? 'calm' : 'warning'
}

// Whether a row's newest CPU spikes, which alone gives its figure the warning ink: a warning state says itself in its line.
export function spikes(cpu: Series) {
	return Option.exists(latestOf(cpu), value => value >= SPIKE)
}

// A restart count as the home prints it beside a name, `↻5`: a lone restart, such as an update, says nothing.
export function restartMark(count: number) {
	return count <= 1 ? undefined : `↻${count}`
}

// What the home ranks a row by.
export type HeatRank = {readonly load: number; readonly restarts: number; readonly tier: number}

// The order the home ranks by: its tier, then the most restarts among trouble and restarting services, the largest load among the rest.
export const heatOrder = Order.combineAll<HeatRank>([
	Order.mapInput(Order.Number, Struct.get('tier')),
	Order.mapInput(Order.flip(Order.Number), entry => (entry.tier === 0 || entry.tier === 2 ? entry.restarts : 0)),
	// Trouble keeps the inventory's order past its restarts, as the default detail picks it.
	Order.mapInput(Order.flip(Order.Number), entry => (entry.tier === 1 || entry.tier === 3 ? entry.load : 0))
])

// What a ranked row says under its name: its state word while it needs a look, then why it stopped, or else how long it has run, such as `Restarting · exit 1`.
export function heatLine(app: ReturnType<typeof listItem>) {
	return pipe(
		[
			Option.liftPredicate(app.status.text, () => app.status.tone !== 'healthy' && app.status.tone !== 'scheduled'),
			Option.orElse(Option.fromUndefinedOr(app.reason), () => app.uptime)
		],
		Array.getSomes,
		Array.dedupe,
		Array.join(' · '),
		Option.liftPredicate(String.isNonEmpty)
	)
}

// A state worth its ink in a row's line: a failure or a warning; a spike says itself in its figure.
export type Alarm = typeof Alarm.Type
export const Alarm = Schema.Literals(['error', 'warning'])

export function alarmOf(state: State) {
	return Option.liftPredicate(state, Schema.is(Alarm))
}

// The machine's strip, CPU · RAM · Disk side by side: each over the span on the machine's real capacity, headed by its peak as a share of it.
export function hostBands(board: Board, machine: {readonly diskTotal: number; readonly memoryTotal: number}) {
	const totals = timeline(board, Option.none())
	return Array.map(
		[
			{capacity: 100, metric: 'cpu', points: totals.cpu},
			{capacity: machine.memoryTotal, metric: 'memory', points: totals.memory},
			{
				capacity: machine.diskTotal,
				metric: 'storage',
				points: Array.map(board.moments, moment => Option.flatMap(moment, Struct.get('storage')))
			}
		] as const,
		band => trackOf(band, {note: 'share', service: false})
	)
}
