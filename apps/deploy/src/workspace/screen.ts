import {
	Array,
	Cause,
	DateTime,
	Duration,
	Equal,
	Function,
	Option,
	Order,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {RECONNECTING, agoOf, couldNotLoad, noneOf} from '@deslop/components/format'
import {SignedIn} from '@deslop/components/model'
import {LOADING, READY, stableOrder} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {sections, sectionOf} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'
import {blockingFailure, failedPane, isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {readState} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {scopePath} from '@deslop/runtime/shared/activity'

import type {ListPage, Page} from '#reads'
import {DeployRoute, appOf, rangeOf, scopeApp} from '#reads'

import {appDetail} from '#app-detail/screen.ts'
import {exposureRows} from '#exposures/screen.ts'
import type {TimelineMetric} from '#home/screen.ts'
import {
	Metric,
	Sort,
	heatOf,
	alarmOf,
	restartMark,
	heatOrder,
	heatTier,
	hostBands,
	rowLine,
	latestOf,
	lookRank,
	timeline,
	usageReading
} from '#home/screen.ts'
import {AppId, ItemId, FailureCount, type InventoryItem, type InventoryWatch} from '#inventory/contract.ts'
import {
	absenceConfirmed,
	restartWindow,
	listItem,
	workloadPage,
	rowsOf,
	inventoryFields,
	inventoryMessages
} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import {MACHINE, boardOf, boardOfHistory, historyNotice, machineDetail} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import type {MachineHistory} from '#metrics/contract.ts'
import {metricsFields, metricsMessages, startsOf, AppRead, type MetricsRead} from '#metrics/screen.ts'

// What each MCP page lists, as its empty state names it.
const LISTED = {apps: 'apps', exposures: 'exposures', jobs: 'jobs'} as const satisfies Record<ListPage, string>

// Why the inventory is not there, under “Couldn’t load apps”, or why it stopped refreshing, in the list's bar.
const CHECK_SERVICE = 'Check the Deploy service.'
const LIST_STATUS = {
	failed: `${couldNotLoad('apps')}. ${CHECK_SERVICE}`,
	stale: `Couldn’t refresh apps. ${CHECK_SERVICE}`
} as const

// The read-only MCP views keep their separate headings. The interactive canvas has a single section.
export const SECTIONS = sections([
	{id: 'machine', key: 'm', label: 'Machine', symbol: 'server.rack'},
	{id: 'apps', key: 'a', label: 'Apps', symbol: 'square.grid.2x2'},
	{id: 'jobs', key: 'j', label: 'Jobs', symbol: 'clock'},
	{id: 'exposures', key: 'e', label: 'Exposures', symbol: 'globe'}
] as const satisfies readonly Section<Page>[])

export const HOME = 'machine'
export const CANVAS = sections([sectionOf(SECTIONS, HOME)])

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve and restore copy field by field.
export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	awaitRanking: Schema.Boolean,
	effectiveApp: Schema.Option(AppId),
	expanded: Schema.Array(Schema.String),
	failures: Schema.Option(Schema.Array(FailureCount)),
	// The home's ranking as it stood when an app opened its processes, kept while any stays open so a live re-sort waits.
	held: Schema.Array(ItemId),
	jumpKey: Schema.Boolean,
	route: DeployRoute,
	signedIn: Schema.OptionFromUndefinedOr(SignedIn),
	sort: Schema.Option(Sort),
	tracks: Schema.Record(AppId, AppRead)
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...inventoryMessages,
	...metricsMessages,
	Account: {signedIn: Schema.OptionFromUndefinedOr(SignedIn)},
	CloseJump: {},
	ExpandApp: {held: Schema.Array(ItemId), id: ItemId},
	Failures: {counts: Schema.Option(Schema.Array(FailureCount)), range: Range},
	OpenedUrl: {url: Schema.String},
	PickRange: {range: Range},
	Route: {route: DeployRoute},
	ShowPage: {},
	Sort: {metric: Metric},
	ToggleRoot: {key: Schema.String}
})

// When the list shown was read, once it isn't live: a saved view, or the last read kept through an outage. The list says only how old it is.
export function inventoryAge(inventory: InventoryRead, now: DateTime.Utc) {
	return pipe(
		AsyncResult.value(inventory),
		Option.filter(
			found =>
				isSavedRead(inventory) ||
				!AsyncResult.isSuccess(inventory) ||
				// A stream stays waiting for its next emission, including immediately after a fresh reading.
				Duration.toSeconds(DateTime.distance(found.time, now)) > 30
		),
		Option.map(found => agoOf(found.time, now))
	)
}

// Why the inventory can't be trusted whole, said under the list's title: a read that failed, or sources it couldn't read.
export function inventoryStatus(inventory: InventoryRead) {
	if (isSavedRead(inventory)) return Option.none<string>()
	if (AsyncResult.isFailure(inventory) && Option.exists(Cause.findErrorOption(inventory.cause), isDropped)) {
		return Option.some(RECONNECTING)
	}
	if (!AsyncResult.isSuccess(inventory)) return Option.map(readState([inventory]), state => LIST_STATUS[state])
	const failed = pipe(
		inventory.value.sources,
		Array.filter(source => Option.isSome(source.error)),
		Array.map(Struct.get('name'))
	)
	return Array.isArrayEmpty(failed) ? Option.none<string>() : Option.some(`Unavailable · ${Array.join(failed, ', ')}`)
}

export function missingApp(route: DeployRoute, inventory: InventoryRead) {
	return Option.exists(appOf(route), id => id !== MACHINE && absenceConfirmed(inventory, id))
}

// Only the expanded workload subscribes to process history. Keep its stream when the range changes.
export function selectHistory(
	current: {readonly appHistory: AppRead; readonly effectiveApp: Option.Option<AppId>},
	route: DeployRoute,
	inventory: InventoryRead
) {
	const effectiveApp = pipe(
		rowsOf(inventory),
		Array.findFirst(row => Option.contains(appOf(route), row.item.id)),
		Option.flatMap(row => historyApp(row.item))
	)

	return {
		appHistory: Equal.equals(current.effectiveApp, effectiveApp) ? current.appHistory : AsyncResult.initial(),
		effectiveApp,
		inventory
	}
}

// A history's state where it is drawn: pending until its first read, failed with nothing kept, else read, which may hold no samples at all.
function historyState(read: MetricsRead) {
	if (Option.isSome(blockingFailure(read))) return 'failed' as const
	if (Option.isNone(AsyncResult.value(read))) return 'pending' as const
	return 'read' as const
}

// The rows a page lists, those needing a look first.
function itemsOf(model: Model, rows: readonly Row[], belongs: (item: InventoryItem) => boolean, now: DateTime.Utc) {
	return pipe(
		rows,
		Array.filter(entry => belongs(entry.item)),
		Array.map(entry => listItem(entry, now, startsOf(model.starts, entry.item), rangeOf(model.route))),
		Array.sortWith(lookRank, Order.Number)
	)
}

// Keep the order under the user's finger while switching between rows.
export function heldAfter(
	held: readonly ItemId[],
	shown: readonly ItemId[],
	current: Option.Option<ItemId>,
	id: ItemId
) {
	if (Option.contains(current, id)) return []
	return Array.isReadonlyArrayNonEmpty(held) ? held : shown
}

// The home's services ranked by heat: a failed or restarting one first with its restarts, then a spike, then the rest by their load of `metric`, the largest first; while one shows its processes the order holds still.
function rankedHeat(
	model: Model,
	rows: readonly Row[],
	now: DateTime.Utc,
	read: {
		readonly board: Board
		readonly machine: Option.Option<ReturnType<typeof machineDetail>>
		readonly metric: TimelineMetric
	}
) {
	if (model.awaitRanking) return []
	const apps = itemsOf(model, rows, Function.constTrue, now)
	return stableOrder(
		pipe(
			apps,
			Array.map(app => {
				const series = timeline(read.board, Option.some(itemOwner(app.item)))
				// A spike ranks only by CPU: by RAM or disk the rest rank by what they hold.
				const tier = heatTier(
					app,
					Option.filter(latestOf(series.cpu), () => read.metric === 'cpu')
				)
				const reading = Option.flatMap(read.machine, totals =>
					usageReading(read.board, itemOwner(app.item), read.metric, totals)
				)
				return {
					app,
					cpu: series.cpu,
					heat: heatOf(tier),
					line: Option.getOrUndefined(
						Option.liftPredicate(
							pipe(
								[
									rowLine(app),
									Option.map(
										Option.fromUndefinedOr(restartMark(app.restarts)),
										mark => `${mark} · ${restartWindow(read.board.range)}`
									)
								],
								Array.getSomes,
								Array.join(' · ')
							),
							String.isNonEmpty
						)
					),
					load: Option.match(reading, {onNone: Function.constant(-1), onSome: Struct.get('value')}),
					memory: series.memory,
					reading,
					restarts: app.restarts,
					tier,
					tone: Option.getOrUndefined(alarmOf(app.status.tone))
				}
			}),
			Array.sort(heatOrder)
		),
		{
			// Held while an app of the home shows its processes, in the order it was pressed in.
			held: Option.isSome(appOf(model.route)),
			id: entry => entry.app.id,
			shown: model.held
		}
	)
}

// The span's board, and what the machine's own history says beside it, as the canvas and every MCP page read them.
function boardsOf(model: Model, now: DateTime.Utc) {
	const denied = Option.exists(blockingFailure(model.inventory), isDeniedCause)
	const snapshot = denied ? Option.none() : AsyncResult.value(model.inventory)
	const history = Option.isSome(blockingFailure(model.metrics)) ? Option.none() : AsyncResult.value(model.metrics)
	const range = rangeOf(model.route)
	const board = Option.map(history, read => boardOfHistory(read, range))
	const age = denied ? Option.none<string>() : inventoryAge(model.inventory, now)
	const warning = historyNotice(model.metrics, now)
	return {
		age,
		board,
		denied,
		history: historyState(model.metrics),
		machine: Option.map(snapshot, value => machineDetail(value, history)),
		// Inventory and process history can arrive before machine samples. Keep the same roots and tap targets while they load.
		processBoard: Option.getOrElse(board, () => ({
			...boardOf(
				{
					disks: [],
					error: Option.none(),
					points: [],
					stale: false,
					time: Option.match(snapshot, {onNone: () => now, onSome: Struct.get('time')})
				},
				range
			),
			pending: historyState(model.metrics) === 'pending'
		})),
		range,
		snapshot,
		stale: Option.isSome(age) || Option.isSome(warning),
		warning
	}
}

export function screenOf(model: Model, now: DateTime.Utc, metric: TimelineMetric = 'cpu') {
	// Avoid moving the first tap targets from inventory order into heat order as the first readings arrive.
	const available = model.awaitRanking ? LOADING : READY
	const read = boardsOf(model, now)
	const origin = Option.flatMap(read.snapshot, Struct.get('scopeOrigin'))
	const totals = pipe(
		model.failures,
		Option.getOrElse(Array.empty<FailureCount>),
		Record.fromIterableBy(Struct.get('app'))
	)
	const rows = rowsOf(model.inventory)
	const id = appOf(model.route)
	const listStatus = read.denied ? Option.some('Inventory access denied') : inventoryStatus(model.inventory)
	const startsFailure =
		AsyncResult.isFailure(model.starts) ||
		Option.exists(AsyncResult.value(model.starts), found => Option.isSome(found.error))
	const usage = rankedHeat(model, rows, now, {board: read.processBoard, machine: read.machine, metric})
	return {
		board: read.board,
		detail: Option.getOrUndefined(
			pipe(
				rows,
				Array.findFirst(candidate => Option.contains(id, candidate.item.id)),
				Option.map(row => appDetail(row, now, model.appHistory))
			)
		),
		failure: (item: InventoryItem) =>
			pipe(
				Option.all({app: scopeApp(item), origin}),
				Option.flatMap(target =>
					pipe(
						Record.get(totals, target.app),
						Option.filter(value => value.count > 0),
						Option.map(value => {
							const path = scopePath(target.app, {failures: true, range: read.range})
							return {label: `${value.count} err ↗`, path, url: new URL(path, target.origin).href}
						})
					)
				),
				Option.getOrUndefined
			),
		groups: Array.getSomes(
			Array.map(['Services', 'Jobs', 'Exposures'] as const, title => {
				const entries = Array.filter(usage, entry => {
					const workload = entry.app.job ? 'Jobs' : 'Services'
					return (entry.app.item.kind === 'exposure' ? 'Exposures' : workload) === title
				})
				return Option.liftPredicate({entries, title}, () => Array.isReadonlyArrayNonEmpty(entries))
			})
		),
		history: read.history,
		host: hostBands(
			read.processBoard,
			Option.getOrElse(read.machine, () => ({diskTotal: 0, memoryTotal: 0}))
		),
		id,
		inventoryRead: Option.isSome(read.snapshot)
			? available
			: Option.match(listStatus, {
					onNone: () => LOADING,
					onSome: message =>
						failedPane(
							Option.getOrElse(blockingFailure(model.inventory), () => Cause.empty),
							{app: 'Deploy', noun: 'apps', why: message === LIST_STATUS.failed ? CHECK_SERVICE : message}
						)
				}),
		machine: read.machine,
		machineTitle: Option.match(read.machine, {
			onNone: () => sectionOf(SECTIONS, HOME).label,
			onSome: found => found.name
		}),
		notice: Option.isSome(read.snapshot)
			? Option.getOrUndefined(
					Option.orElse(listStatus, () => {
						if (read.history === 'failed') return read.warning
						if (startsFailure) return Option.some(couldNotLoad('app starts'))
						if (Option.isSome(read.age)) return Option.map(read.age, value => `Last read ${value}`)
						if (Option.isNone(model.failures)) return Option.some('Scope unavailable')
						return read.warning
					})
				)
			: undefined,
		page: HOME,
		processBoard: read.processBoard,
		processesAt: Option.flatMap(read.snapshot, Struct.get('processesAt')),
		range: read.range,
		reads: [model.inventory, model.metrics, model.appHistory, model.starts],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		scopeOrigin: origin,
		stale: read.stale,
		usage,
		usageMetric: metric
	}
}

export type MachineRead = {
	readonly history: MachineHistory
	readonly inventory: InventoryWatch
	readonly now: DateTime.Utc
}

// The screen's model over one read of the machine and its last hour, with nothing selected.
function readModel(read: MachineRead) {
	return {
		appHistory: AsyncResult.initial(),
		awaitRanking: false,
		effectiveApp: Option.none(),
		expanded: [],
		failures: Option.some([]),
		held: [],
		inventory: AsyncResult.success(read.inventory),
		jumpKey: false,
		metrics: AsyncResult.success(read.history),
		route: DeployRoute.Home({search: {}}),
		signedIn: Option.none(),
		sort: Option.none(),
		starts: AsyncResult.initial(),
		tracks: {}
	} satisfies Model
}

// The canvas an MCP view draws its ranked services from.
export function readMachine(read: MachineRead, metric: TimelineMetric) {
	return screenOf(readModel(read), read.now, metric)
}

// One list page of an MCP view. There is no Previews page: the Apps list carries each preview, marked as one.
export function readPage(read: MachineRead, page: ListPage) {
	const model = readModel(read)
	const found = boardsOf(model, read.now)
	const rows = rowsOf(model.inventory)
	const list = itemsOf(model, rows, item => item.kind !== 'exposure' && workloadPage(item) === page, read.now)
	return {
		board: found.board,
		emptyLabel: noneOf(LISTED[page]),
		exposures: page === 'exposures' ? exposureRows(rows) : [],
		history: found.history,
		machine: found.machine,
		page,
		previews: page === 'apps' ? itemsOf(model, rows, item => workloadPage(item) === 'previews', read.now) : [],
		processBoard: found.processBoard,
		simple: Array.filter(list, app => page !== 'apps' || app.item.kind === 'port'),
		stale: found.stale,
		title: sectionOf(SECTIONS, page).label,
		workloads: pipe(
			list,
			Array.filter(app => page === 'apps' && app.item.kind !== 'port'),
			Array.map(app => ({...timeline(found.processBoard, Option.some(itemOwner(app.item))), app}))
		)
	}
}
