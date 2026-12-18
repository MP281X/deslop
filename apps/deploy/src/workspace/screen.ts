import {
	Array,
	Cause,
	DateTime,
	Duration,
	Equal,
	Function,
	Number,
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

import {agoOf, noneFor, noneOf} from '@deslop/components/format'
import {SignedIn} from '@deslop/components/model'
import {LOADING, PaneRead, READY, stableOrder} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {sections, sectionOf} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'
import {freshnessOf, headLine, verdictOf} from '@deslop/components/verdict'
import {blockingFailure, isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {readState} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {DeployRoute, Page, appOf, isDetail, rangeOf} from '#reads'

import {appDetail, listRoute, routeDepth, selectRoute} from '#app-detail/screen.ts'
import {exposureRows} from '#exposures/screen.ts'
import {
	Metric,
	Sort,
	SortChoice,
	TimelineMetric,
	lookRank,
	ranked,
	sortChoices,
	timeline,
	toggleRoot,
	usageReading
} from '#home/screen.ts'
import {AppId, ItemId, type InventoryItem, type InventoryWatch} from '#inventory/contract.ts'
import {
	absenceConfirmed,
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
	bytesLabel,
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

const LIST_STATUS = {
	failed: 'Couldn’t load apps. Check the Deploy service.',
	stale: 'Couldn’t refresh apps. Check the Deploy service.'
} as const

// Deploy's sections, declared once: the web's sidebar, the iPhone's section menu, the G jumps and the empty states read them. The machine is the home.
export const SECTIONS = sections([
	{id: 'machine', key: 'm', label: 'Machine', symbol: 'server.rack'},
	{id: 'apps', key: 'a', label: 'Apps', symbol: 'square.grid.2x2'},
	{id: 'jobs', key: 'j', label: 'Jobs', symbol: 'clock'},
	{id: 'exposures', key: 'e', label: 'Exposures', symbol: 'globe'}
] as const satisfies readonly Section<Page>[])

// The machine's page is the home: what an empty address and the app's mark open.
export const HOME: Page = 'machine'

export function pageOf(route: DeployRoute): Page {
	return DeployRoute.isAnyOf(['Home'])(route) ? Option.getOrElse(route.search.page, Function.constant(HOME)) : HOME
}

export function pageSearch(page: Page) {
	return Option.liftPredicate(page, value => value !== HOME)
}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve and restore copy field by field.
export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	defaultApp: Schema.Option(ItemId),
	effectiveApp: Schema.Option(AppId),
	expanded: Schema.Array(Schema.String),
	// The home's ranking as it stood when an app opened its processes, kept while any stays open so a live re-sort waits.
	held: Schema.Array(ItemId),
	implicitDetailVisible: Schema.Boolean,
	// Whether the home's verdict shows what needs a look under it.
	lookOpen: Schema.Boolean,
	// What the bar's search looks for on the page shown.
	query: Schema.String,
	route: DeployRoute,
	signedIn: Schema.OptionFromUndefinedOr(SignedIn),
	sort: Schema.Option(Sort),
	tracks: Schema.Record(AppId, AppRead),
	// What the home ranks the apps by: CPU, RAM or disk.
	usage: TimelineMetric
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...inventoryMessages,
	...metricsMessages,
	Account: {signedIn: Schema.OptionFromUndefinedOr(SignedIn)},
	Back: {},
	// An app on the home opens or closes its processes, with the ranking it leaves held.
	ExpandApp: {held: Schema.Array(ItemId), key: Schema.String},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	OpenedUrl: {url: Schema.String},
	PickRange: {range: Range},
	PickUsage: {metric: TimelineMetric},
	Route: {route: DeployRoute},
	SearchText: {value: Schema.String},
	ShowPage: {page: Page},
	Sort: {metric: Metric},
	SortBy: {choice: SortChoice},
	ToggleLook: {},
	ToggleRoot: {key: Schema.String},
	Tracks: {id: AppId, result: AppRead}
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
		return Option.some('Reconnecting to Deploy…')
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

export function selectHistory(
	current: {
		readonly appHistory: AppRead
		readonly defaultApp: Option.Option<ItemId>
		readonly effectiveApp: Option.Option<AppId>
		readonly processDays: ProcessDaysRead
	},
	route: DeployRoute,
	inventory: InventoryRead,
	layout: {readonly implicitDetailVisible: boolean}
) {
	const rows = rowsOf(inventory)
	// The machine is shown until a service is chosen, as soon as there is an inventory to show it from.
	const defaultApp =
		pageOf(route) === 'exposures'
			? Option.map(Array.head(exposureRows(rows)), Struct.get('opens'))
			: Option.liftPredicate(MACHINE, () => Option.isSome(AsyncResult.value(inventory)))
	const target = Option.orElse(appOf(route), () => defaultApp)
	const effectiveApp =
		Option.isSome(routeDepth(route)) && (layout.implicitDetailVisible || isDetail(route))
			? pipe(
					rows,
					Array.findFirst(row => Option.contains(target, row.item.id)),
					Option.flatMap(row => historyApp(row.item))
				)
			: Option.none()
	return {
		appHistory: Equal.equals(current.effectiveApp, effectiveApp) ? current.appHistory : AsyncResult.initial(),
		defaultApp,
		effectiveApp,
		implicitDetailVisible: layout.implicitDetailVisible,
		inventory,
		processDays: Equal.equals(current.effectiveApp, effectiveApp) ? current.processDays : AsyncResult.initial()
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
			entry =>
				entry.item.kind !== 'exposure' &&
				belongs(entry.item) &&
				matchesQuery(model.query, [workloadTitle(entry.item), entry.item.name])
		),
		Array.map(entry => listItem(entry, now, startsOf(model.starts, entry.item))),
		Array.sortWith(lookRank, Order.Number)
	)
}

// There is no Previews page: the Apps list carries each preview the search finds, marked as one.
function previewsOf(model: Model, rows: ReturnType<typeof rowsOf>, page: Page, now: DateTime.Utc) {
	return page === 'apps' ? itemsOf(model, rows, item => workloadPage(item) === 'previews', now) : []
}

// The line under the machine's name: how current its figures are, then its memory and disk, such as `Live · 64 GB RAM · 1 TB disk`.
function machineLine(
	metrics: MetricsRead,
	read: {readonly updated: Option.Option<DateTime.Utc>; readonly warning: Option.Option<string>},
	machine: Option.Option<ReturnType<typeof machineDetail>>
) {
	return headLine(
		freshnessOf({
			live: AsyncResult.isSuccess(metrics) && !isSavedRead(metrics) && Option.isNone(read.warning),
			updated: read.updated
		}),
		Option.match(machine, {
			onNone: Array.empty<string>,
			onSome: totals => [
				totals.memoryTotal > 0 ? `${bytesLabel(totals.memoryTotal)} RAM` : '',
				totals.diskTotal > 0 ? `${bytesLabel(totals.diskTotal)} disk` : ''
			]
		})
	)
}

// Whether an app of the home shows its processes.
function homeOpen(expanded: readonly string[], apps: readonly {readonly item: InventoryItem}[]) {
	return Array.isReadonlyArrayNonEmpty(
		Array.intersection(
			expanded,
			Array.map(apps, app => itemOwner(app.item))
		)
	)
}

// The ranking a press on a home app leaves held: the one shown as the first opens, kept while another stays open, dropped with the last.
export function heldAfter(
	model: {readonly expanded: readonly string[]; readonly held: readonly ItemId[]},
	apps: readonly {readonly id: ItemId; readonly item: InventoryItem}[],
	key: string
) {
	if (!homeOpen(toggleRoot(model.expanded, key), apps)) return Array.empty<ItemId>()
	return Array.isReadonlyArrayNonEmpty(model.held) && homeOpen(model.expanded, apps)
		? model.held
		: Array.map(apps, Struct.get('id'))
}

// The home's apps ranked by the metric chosen, the largest first; while one shows its processes the order holds still.
function rankedUsage(
	model: Model,
	apps: ReturnType<typeof itemsOf>,
	read: {readonly board: Board; readonly machine: Option.Option<ReturnType<typeof machineDetail>>; readonly page: Page}
) {
	// Only the home ranks its apps; a search lists what it finds instead.
	if (read.page !== HOME || String.isNonEmpty(String.trim(model.query))) return []
	return stableOrder(
		pipe(
			apps,
			Array.map(app => ({
				app,
				reading: Option.flatMap(read.machine, totals =>
					usageReading(read.board, itemOwner(app.item), model.usage, totals)
				)
			})),
			Array.sortWith(
				entry => Option.match(entry.reading, {onNone: Function.constant(-1), onSome: Struct.get('value')}),
				Order.flip(Number.Order)
			)
		),
		{
			// Held while an app of the home shows its processes, in the order it was pressed in.
			held: Array.isReadonlyArrayNonEmpty(model.held) && homeOpen(model.expanded, apps),
			id: entry => entry.app.id,
			shown: model.held
		}
	)
}

export function screenOf(model: Model, now: DateTime.Utc) {
	const denied = Option.exists(blockingFailure(model.inventory), isDeniedCause)
	const snapshot = denied ? Option.none() : AsyncResult.value(model.inventory)
	const failure = blockingFailure(model.metrics)
	const history = Option.isSome(failure) ? Option.none() : AsyncResult.value(model.metrics)
	const rows = rowsOf(model.inventory)
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	const id = Option.orElse(appOf(model.route), () => model.defaultApp)
	const row = Array.findFirst(rows, candidate => Option.contains(id, candidate.item.id))
	const home = Option.liftPredicate(model.route, DeployRoute.isAnyOf(['Home']))
	const page = pageOf(model.route)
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
	const list = itemsOf(model, rows, item => workloadPage(item) === page, now)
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
	// The home's rows needing a look, which its verdict counts and opens.
	const look = Array.filter(itemsOf(model, rows, Function.constTrue, now), app => lookRank(app) < 2)
	const usage = rankedUsage(
		model,
		itemsOf(model, rows, item => workloadPage(item) === 'apps' && item.kind !== 'port', now),
		{board: processBoard, machine, page}
	)
	return {
		board,
		// The ten days a detail sets its hour against, and whether they are read yet.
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
		emptyExposures: exposuresPage && Array.isReadonlyArrayEmpty(exposures) && Option.isNone(id),
		emptyLabel: searching ? noneFor(searched, model.query) : noneOf(searched),
		// Every HTTPS address Deploy owns, for the Exposures page.
		exposures,
		exposuresPage,
		// The line under the machine's name: how current its figures are, then its memory and disk.
		headLine: machineLine(model.metrics, {updated: Option.map(history, Struct.get('time')), warning}, machine),
		// The hour's state where the list draws its meters: pending, failed, or read, which may hold no samples.
		history: historyState(model.metrics),
		// The history failed with nothing kept to draw.
		historyRead: Option.match(failure, {
			onNone: () => (AsyncResult.isInitial(model.metrics) ? LOADING : READY),
			onSome: cause => {
				if (isDeniedCause(cause)) return PaneRead.Failed({message: 'History access denied'})
				return PaneRead.Failed({
					message: Option.exists(Cause.findErrorOption(cause), isDropped)
						? 'Reconnecting to Deploy…'
						: 'Couldn’t load history. Check the Deploy service.'
				})
			}
		}),
		// The home's rows: what needs a look, or while searching every app, job and preview the search finds.
		homeRows: Array.filter(itemsOf(model, rows, Function.constTrue, now), app => searching || lookRank(app) < 2),
		// The link a row opens: the route Select goes to.
		href: (target: ItemId) =>
			Option.getOrUndefined(
				Option.map(home, route => DeployRoute.Home.href({search: selectRoute(route, target, rows).search}))
			),
		id,
		// Until the inventory is read there is nothing to show: its progress, or why it failed. Without a snapshot, only a failure has a status.
		inventoryRead: Option.isSome(snapshot)
			? READY
			: Option.match(listStatus, {onNone: () => LOADING, onSome: message => PaneRead.Failed({message})}),
		list,
		lookOpen: model.lookOpen,
		machine,
		machineSelected: Option.contains(id, MACHINE),
		// An old list's age says enough: its history is as old.
		notice: Option.isSome(snapshot)
			? Option.getOrUndefined(
					Option.orElse(listStatus, () => {
						if (!exposuresPage && startsFailure) return Option.some('Couldn’t load app starts')
						if (Option.isSome(age)) return Option.map(age, value => `Last read ${value}`)
						if (exposuresPage && Option.isNone(id)) return Option.none()
						return warning
					})
				)
			: undefined,
		page,
		parent: listRoute(model.route, {missing: missingApp(model.route, model.inventory)}),
		previews,
		processBoard,
		query: model.query,
		// The span every chart and figure reads, from the range menu.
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
		scopeOrigin: Option.flatMap(snapshot, Struct.get('scopeOrigin')),
		// The bar's search prompt, for the page it searches.
		searchPrompt: `Search ${searched}`,
		searching,
		simple: Array.filter(list, app => page !== 'apps' || app.item.kind === 'port'),
		// The iPhone's sort menu, on the page whose rows carry meters.
		sortChoices: page === 'apps' ? sortChoices(model.sort) : [],
		stale: Option.isSome(age) || Option.isSome(warning),
		title: sectionOf(SECTIONS, page).label,
		usage,
		usageMetric: model.usage,
		// The home's verdict: everything ok, or how many need a look and their names.
		verdict: verdictOf(Array.map(look, Struct.get('title'))),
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
				context: AsyncResult.initial(),
				defaultApp: Option.none(),
				effectiveApp: Option.none(),
				expanded: [],
				held: [],
				implicitDetailVisible: false,
				inventory: AsyncResult.success(read.inventory),
				lookOpen: false,
				metrics: AsyncResult.success(read.history),
				processDays: AsyncResult.initial(),
				query: options.query ?? '',
				route: DeployRoute.Home({search: {page: Option.some(options.page)}}),
				signedIn: Option.none(),
				sort,
				starts: AsyncResult.initial(),
				tracks: {},
				usage: options.usage ?? 'cpu'
			},
			read.now
		),
		sort
	}
}
