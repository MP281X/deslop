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

import {RECONNECTING, agoOf, couldNotLoad, noneFor, noneOf} from '@deslop/components/format'
import {SignedIn} from '@deslop/components/model'
import {LOADING, PaneRead, READY, stableOrder} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {sections, sectionOf} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'
import {blockingFailure, isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {readState} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import type {Page} from '#reads'
import {DeployRoute, appOf, rangeOf, scopeApp} from '#reads'

import {appDetail} from '#app-detail/screen.ts'
import {exposureRows} from '#exposures/screen.ts'
import type {TimelineMetric} from '#home/screen.ts'
import {
	Metric,
	Sort,
	heatOf,
	heatLine,
	alarmOf,
	restartMark,
	heatOrder,
	heatTier,
	hostBands,
	latestOf,
	lookRank,
	ranked,
	timeline,
	usageReading
} from '#home/screen.ts'
import {AppId, ItemId, FailureCount, type InventoryItem, type InventoryWatch} from '#inventory/contract.ts'
import {
	absenceConfirmed,
	restartWindow,
	listItem,
	workloadPage,
	workloadTitle,
	rowsOf,
	inventoryFields,
	inventoryMessages
} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'
import {MACHINE, boardOf, boardOfHistory, historyNotice, machineDetail} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import type {MachineHistory} from '#metrics/contract.ts'
import {
	metricsFields,
	metricsMessages,
	startsOf,
	AppRead,
	type MetricsRead,
	type ProcessDaysRead
} from '#metrics/screen.ts'

// What each page's search looks through: the home finds any workload, not the machine.
const SEARCHED = {
	apps: 'apps',
	exposures: 'exposures',
	jobs: 'jobs',
	machine: 'apps and jobs'
} as const satisfies Record<Page, string>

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
	// What the bar's search looks for on the page shown.
	query: Schema.String,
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

// A stream stays waiting for its next emission, including immediately after a fresh reading.
function staleInventory(time: DateTime.Utc, now: DateTime.Utc) {
	return Duration.toSeconds(DateTime.distance(time, now)) > 30
}

// When the list shown was read, once it isn't live: a saved view, or the last read kept through an outage. The list says only how old it is.
export function inventoryAge(inventory: InventoryRead, now: DateTime.Utc) {
	return pipe(
		AsyncResult.value(inventory),
		Option.filter(
			found => isSavedRead(inventory) || !AsyncResult.isSuccess(inventory) || staleInventory(found.time, now)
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
	current: {
		readonly appHistory: AppRead
		readonly effectiveApp: Option.Option<AppId>
		readonly processDays: ProcessDaysRead
	},
	route: DeployRoute,
	inventory: InventoryRead
) {
	const effectiveApp = pipe(
		rowsOf(inventory),
		Array.findFirst(row => Option.contains(appOf(route), row.item.id)),
		Option.flatMap(row => historyApp(row.item))
	)
	const same = Equal.equals(current.effectiveApp, effectiveApp)
	return {
		appHistory: same ? current.appHistory : AsyncResult.initial(),
		effectiveApp,
		inventory,
		processDays: same ? current.processDays : AsyncResult.initial()
	}
}

function currentInventory(inventory: InventoryRead, now: DateTime.Utc, needed: (name: string) => boolean) {
	return (
		AsyncResult.isSuccess(inventory) &&
		!staleInventory(inventory.value.time, now) &&
		!Array.some(inventory.value.sources, source => Option.isSome(source.error) && needed(source.name))
	)
}

// A history's state where it is drawn: pending until its first read, failed with nothing kept, else read, which may hold no samples at all.
function historyState(read: MetricsRead) {
	if (Option.isSome(blockingFailure(read))) return 'failed' as const
	if (Option.isNone(AsyncResult.value(read))) return 'pending' as const
	return 'read' as const
}

// Whether a row holds what the search looks for, in any of its words, ignoring case; an empty search holds everything.
export function matchesQuery(query: string, words: readonly string[]) {
	const wanted = String.toLowerCase(String.trim(query))
	return String.isEmpty(wanted) || Array.some(words, word => String.includes(String.toLowerCase(word), wanted))
}

// A page's workloads the search finds, those needing a look first; previews are their own kind, listed among the apps.
function itemsOf(
	model: Model,
	rows: ReturnType<typeof rowsOf>,
	belongs: (item: InventoryItem) => boolean,
	now: DateTime.Utc
) {
	return pipe(
		rows,
		Array.filter(
			entry => belongs(entry.item) && matchesQuery(model.query, [workloadTitle(entry.item), entry.item.name])
		),
		Array.map(entry => listItem(entry, now, startsOf(model.starts, entry.item), rangeOf(model.route))),
		Array.sortWith(lookRank, Order.Number)
	)
}

// There is no Previews page: the Apps list carries each preview the search finds, marked as one.
function previewsOf(model: Model, rows: ReturnType<typeof rowsOf>, page: Page, now: DateTime.Utc) {
	return page === 'apps' ? itemsOf(model, rows, item => workloadPage(item) === 'previews', now) : []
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
	rows: ReturnType<typeof rowsOf>,
	now: DateTime.Utc,
	read: {
		readonly board: Board
		readonly machine: Option.Option<ReturnType<typeof machineDetail>>
		readonly metric: TimelineMetric
		readonly page: Page
	}
) {
	// Only the home ranks its apps; a search lists what it finds instead.
	if (model.awaitRanking || read.page !== HOME || String.isNonEmpty(String.trim(model.query))) return []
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
									app.job ? Option.some(app.trailing) : heatLine(app),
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

export function screenOf(model: Model, now: DateTime.Utc, metric: TimelineMetric = 'cpu', page: Page = HOME) {
	// Avoid moving the first tap targets from inventory order into heat order as the first readings arrive.
	const available = model.awaitRanking ? LOADING : READY
	const denied = Option.exists(blockingFailure(model.inventory), isDeniedCause)
	const snapshot = denied ? Option.none() : AsyncResult.value(model.inventory)
	const origin = Option.flatMap(snapshot, Struct.get('scopeOrigin'))
	const totals = pipe(
		model.failures,
		Option.getOrElse(Array.empty<FailureCount>),
		Record.fromIterableBy(Struct.get('app'))
	)
	const history = Option.isSome(blockingFailure(model.metrics)) ? Option.none() : AsyncResult.value(model.metrics)
	const rows = rowsOf(model.inventory)
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	const id = appOf(model.route)
	const row = Array.findFirst(rows, candidate => Option.contains(id, candidate.item.id))

	const exposuresPage = page === 'exposures'
	const searching = String.isNonEmpty(String.trim(model.query))
	const searched = SEARCHED[page]
	const exposures = Array.filter(exposureRows(rows), site =>
		matchesQuery(model.query, [site.host, Option.getOrElse(site.line, Function.constant(''))])
	)
	const listStatus = denied ? Option.some('Inventory access denied') : inventoryStatus(model.inventory)
	const startsFailure =
		AsyncResult.isFailure(model.starts) ||
		Option.exists(AsyncResult.value(model.starts), found => Option.isSome(found.error))
	const age = denied ? Option.none<string>() : inventoryAge(model.inventory, now)
	const list = itemsOf(model, rows, item => item.kind !== 'exposure' && workloadPage(item) === page, now)
	const previews = previewsOf(model, rows, page, now)
	// Inventory and process history can arrive before machine samples. Keep the same roots and tap targets while they load.
	const range = rangeOf(model.route)
	const board = Option.map(history, read => boardOfHistory(read, range))
	const processBoard = Option.getOrElse(board, () => ({
		...boardOf(
			{
				disks: [],
				error: Option.none(),
				latestCpu: Option.none(),
				load: [],
				samples: [],
				stale: false,
				time: Option.match(snapshot, {onNone: () => now, onSome: Struct.get('time')})
			},
			range
		),
		pending: historyState(model.metrics) === 'pending'
	}))
	const workloads = pipe(
		list,
		Array.filter(app => page === 'apps' && app.item.kind !== 'port'),
		Array.map(app => ({...timeline(processBoard, Option.some(itemOwner(app.item))), app}))
	)
	const warning = historyNotice(model.metrics, now)
	const machine = Option.map(snapshot, value => machineDetail(value, history))
	const usage = rankedHeat(model, rows, now, {board: processBoard, machine, metric, page})
	return {
		board,
		context: {
			history: Option.isSome(blockingFailure(model.context)) ? Option.none() : AsyncResult.value(model.context),
			state: historyState(model.context)
		},
		detail: Option.getOrUndefined(
			Option.map(row, value =>
				appDetail(
					value,
					{latest, now, processesCurrent: currentInventory(model.inventory, now, name => name === 'Processes')},
					model.appHistory,
					model.processDays
				)
			)
		),
		emptyLabel: searching ? noneFor(searched, model.query) : noneOf(searched),
		exposures,
		exposuresPage,
		failure: (item: InventoryItem) =>
			pipe(
				Option.all({app: scopeApp(item), origin}),
				Option.flatMap(target =>
					pipe(
						Record.get(totals, target.app),
						Option.filter(value => value.count > 0),
						Option.map(value => {
							const path = `/?app=${target.app}&failures=1&range=${range}`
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
		history: historyState(model.metrics),
		host: hostBands(
			processBoard,
			Option.getOrElse(machine, () => ({
				diskTotal: 0,
				diskUsed: Option.none<number>(),
				latestCpu: Option.none<number>(),
				memoryTotal: 0
			}))
		),
		id,
		inventoryRead: Option.isSome(snapshot)
			? available
			: Option.match(listStatus, {
					onNone: () => LOADING,
					onSome: message =>
						PaneRead.Failed({cause: message === LIST_STATUS.failed ? CHECK_SERVICE : message, noun: 'apps'})
				}),
		list,
		machine,
		machineTitle: Option.match(machine, {
			onNone: () => sectionOf(SECTIONS, 'machine').label,
			onSome: found => found.name
		}),
		notice: Option.isSome(snapshot)
			? Option.getOrUndefined(
					Option.orElse(listStatus, () => {
						if (page === HOME && historyState(model.metrics) === 'failed') return warning
						if (!exposuresPage && startsFailure) return Option.some(couldNotLoad('app starts'))
						if (Option.isSome(age)) return Option.map(age, value => `Last read ${value}`)
						if (Option.isNone(model.failures)) return Option.some('Scope unavailable')
						if (exposuresPage && Option.isNone(id)) return Option.none()
						return warning
					})
				)
			: undefined,
		page,
		previews,
		processBoard,
		query: model.query,
		range,
		reads: [
			model.inventory,
			model.metrics,
			model.appHistory,
			model.starts,
			...(page === 'apps' ? Record.values(model.tracks) : [])
		],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		rows,
		scopeOrigin: origin,
		searching,
		simple: Array.filter(list, app => page !== 'apps' || app.item.kind === 'port'),
		stale: Option.isSome(age) || Option.isSome(warning),
		title: sectionOf(SECTIONS, page).label,
		usage,
		usageMetric: metric,
		workloads: Option.match(model.sort, {onNone: () => workloads, onSome: sort => ranked(workloads, sort)})
	}
}

// One page's screen model from a single read of the machine and its last hour, with nothing selected: what an MCP view draws the page's own regions from. A search and a sort read as the page's bar and headers set them.
export function readScreen(
	read: {readonly history: MachineHistory; readonly inventory: InventoryWatch; readonly now: DateTime.Utc},
	options: {
		readonly page: Page
		readonly query?: string
		readonly sort?: Option.Option<Sort>
		readonly usage?: TimelineMetric
	}
) {
	const sort = options.sort ?? Option.none<Sort>()
	return {
		...screenOf(
			{
				appHistory: AsyncResult.initial(),
				awaitRanking: false,
				context: AsyncResult.initial(),
				effectiveApp: Option.none(),
				expanded: [],
				failures: Option.some([]),
				held: [],
				inventory: AsyncResult.success(read.inventory),
				jumpKey: false,
				metrics: AsyncResult.success(read.history),
				processDays: AsyncResult.initial(),
				query: options.query ?? '',
				route: DeployRoute.Home({search: {}}),
				signedIn: Option.none(),
				sort,
				starts: AsyncResult.initial(),
				tracks: {}
			},
			read.now,
			options.usage,
			options.page
		),
		sort
	}
}
