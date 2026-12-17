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

import {agoOf, noneFor, noneOf} from '@deslop/components/format'
import {SignOutAccount} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {readState} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {DeployRoute, Page, appOf, isDetail} from '#reads'

import {appDetail, listRoute, routeDepth, selectRoute} from '#app-detail/screen.ts'
import {exposureRows} from '#exposures/screen.ts'
import {Metric, Sort, SortChoice, lookRank, ranked, sortChoices, timeline} from '#home/screen.ts'
import {AppId, ItemId} from '#inventory/contract.ts'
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
import {
	metricsFields,
	metricsMessages,
	startsOf,
	AppRead,
	type MetricsRead,
	type ProcessDaysRead
} from '#metrics/screen.ts'

const LIST_STATUS = {
	failed: 'Couldn’t load apps. Check the Deploy service.',
	stale: 'Couldn’t refresh apps. Check the Deploy service.'
} as const

export const PAGES = {
	apps: {label: 'Apps', symbol: 'square.grid.2x2'},
	exposures: {label: 'Exposures', symbol: 'globe'},
	jobs: {label: 'Jobs', symbol: 'clock'},
	machine: {label: 'Machine', symbol: 'server.rack'},
	previews: {label: 'Previews', symbol: 'eye'}
} as const

export function pageOf(route: DeployRoute): Page {
	return DeployRoute.isAnyOf(['Home'])(route)
		? Option.getOrElse(route.search.page, Function.constant('apps' as const))
		: 'apps'
}

export function pageSearch(page: Page) {
	return Option.liftPredicate(page, value => value !== 'apps')
}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve and restore copy field by field.
export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	defaultApp: Schema.Option(ItemId),
	effectiveApp: Schema.Option(AppId),
	expanded: Schema.Array(Schema.String),
	implicitDetailVisible: Schema.Boolean,
	// What the bar's search looks for on the page shown.
	query: Schema.String,
	route: DeployRoute,
	signOutAccount: Schema.OptionFromUndefinedOr(SignOutAccount),
	sort: Schema.Option(Sort),
	tracks: Schema.Record(AppId, AppRead)
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...inventoryMessages,
	...metricsMessages,
	Account: {signOutAccount: Schema.OptionFromUndefinedOr(SignOutAccount)},
	Back: {},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	OpenedUrl: {url: Schema.String},
	Route: {route: DeployRoute},
	SearchText: {value: Schema.String},
	ShowPage: {page: Page},
	Sort: {metric: Metric},
	SortBy: {choice: SortChoice},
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

// A page's workloads the search finds, those needing a look first.
function itemsOf(model: Model, rows: ReturnType<typeof rowsOf>, page: Page, now: DateTime.Utc) {
	return pipe(
		rows,
		Array.filter(
			entry =>
				entry.item.kind !== 'exposure' &&
				workloadPage(entry.item) === page &&
				matchesQuery(model.query, [workloadTitle(entry.item), entry.item.name])
		),
		Array.map(entry => listItem(entry, now, startsOf(model.starts, entry.item))),
		Array.sortWith(lookRank, Order.Number)
	)
}

// The iPhone has no Previews page: its Apps list carries each preview the search finds, marked as one.
function previewsOf(model: Model, rows: ReturnType<typeof rowsOf>, page: Page, now: DateTime.Utc) {
	return page === 'apps' ? itemsOf(model, rows, 'previews', now) : []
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
	const exposures = Array.filter(exposureRows(rows), site =>
		matchesQuery(model.query, [site.host, Option.getOrElse(site.line, Function.constant(''))])
	)
	const listStatus = denied ? Option.some('Inventory access denied') : inventoryStatus(model.inventory)
	const startsFailure =
		AsyncResult.isFailure(model.starts) ||
		Option.exists(AsyncResult.value(model.starts), found => Option.isSome(found.error))
	const age = denied ? Option.none<string>() : inventoryAge(model.inventory, now)
	const list = itemsOf(model, rows, page, now)
	const previews = previewsOf(model, rows, page, now)
	// Inventory and process history can arrive before machine samples. Keep the same roots and tap targets while they load.
	const board = Option.map(history, hour => boardOfHistory(hour, 'hour'))
	const processBoard = Option.getOrElse(board, () =>
		boardOf(
			{
				disks: [],
				error: Option.none(),
				latestCpu: Option.none(),
				load: [],
				samples: [],
				stale: false,
				time: Option.match(snapshot, {onNone: () => now, onSome: Struct.get('time')})
			},
			'hour'
		)
	)
	const workloads = pipe(
		list,
		Array.filter(app => page === 'apps' && app.item.kind !== 'port'),
		Array.map(app => ({...timeline(processBoard, Option.some(itemOwner(app.item))), app}))
	)
	const warning = historyNotice(model.metrics, now)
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
		emptyLabel: searching
			? noneFor(String.toLowerCase(PAGES[page].label), model.query)
			: noneOf(String.toLowerCase(PAGES[page].label)),
		// Every HTTPS address Deploy owns, for the Exposures page.
		exposures,
		exposuresPage,
		// The hour's state where the list draws its meters: pending, failed, or read, which may hold no samples.
		history: historyState(model.metrics),
		// The history failed with nothing kept to draw.
		historyRead: Option.match(failure, {
			onNone: () => (AsyncResult.isInitial(model.metrics) ? LOADING : READY),
			onSome: cause => {
				if (isDeniedCause(cause)) return PaneRead.Failed({message: 'History access denied', retry: false})
				return PaneRead.Failed({
					message: Option.exists(Cause.findErrorOption(cause), isDropped)
						? 'Reconnecting to Deploy…'
						: 'Couldn’t load history. Check the Deploy service.',
					retry: false
				})
			}
		}),
		// The link a row opens: the route Select goes to.
		href: (target: ItemId) =>
			Option.getOrUndefined(
				Option.map(home, route => DeployRoute.Home.href({search: selectRoute(route, target, rows).search}))
			),
		id,
		// Until the inventory is read there is nothing to show: its progress, or why it failed. Without a snapshot, only a failure has a status.
		inventoryRead: Option.isSome(snapshot)
			? READY
			: Option.match(listStatus, {onNone: () => LOADING, onSome: message => PaneRead.Failed({message, retry: false})}),
		list,
		machine: Option.map(snapshot, value => machineDetail(value, history)),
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
		searchPrompt: `Search ${String.toLowerCase(PAGES[page].label)}`,
		simple: Array.filter(list, app => page !== 'apps' || app.item.kind === 'port'),
		// The iPhone's sort menu, on the page whose rows carry meters.
		sortChoices: page === 'apps' ? sortChoices(model.sort) : [],
		stale: Option.isSome(age) || Option.isSome(warning),
		title: PAGES[page].label,
		workloads: Option.match(model.sort, {onNone: () => workloads, onSome: sort => ranked(workloads, sort)})
	}
}
