import {Array, Cause, DateTime, Duration, Equal, Option, Record, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {agoOf} from '@deslop/components/format'
import {SignOutAccount} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {readState} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {DeployRoute, appOf, isDetail} from '#reads'

import {appDetail, listRoute, routeDepth, selectRoute} from '#app-detail/screen.ts'
import {exposureRows} from '#exposures/screen.ts'
import {Metric, Sort} from '#home/screen.ts'
import {AppId, ItemId} from '#inventory/contract.ts'
import {absenceConfirmed, listItem, rowsOf, inventoryFields, inventoryMessages} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {historyApp} from '#inventory/shared.ts'
import {MACHINE, historyNotice, machineDetail} from '#machine/screen.ts'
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

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve and restore copy field by field.
export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	collapsed: Schema.Array(AppId),
	defaultApp: Schema.Option(ItemId),
	effectiveApp: Schema.Option(AppId),
	implicitDetailVisible: Schema.Boolean,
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
	ShowPage: {exposures: Schema.Boolean},
	Sort: {metric: Metric},
	ToggleCollapse: {id: AppId},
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
		DeployRoute.isAnyOf(['Home'])(route) && Option.isSome(route.search.page)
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
	const exposuresPage = Option.exists(home, route => Option.isSome(route.search.page))
	const exposures = exposureRows(rows)
	const listStatus = denied ? Option.some('Inventory access denied') : inventoryStatus(model.inventory)
	const startsFailure =
		AsyncResult.isFailure(model.starts) ||
		Option.exists(AsyncResult.value(model.starts), found => Option.isSome(found.error))
	const age = denied ? Option.none<string>() : inventoryAge(model.inventory, now)
	return {
		// How old the list is once it isn't live, beside its first heading.
		age,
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
		// Every HTTPS address Deploy owns, for the Exposures page.
		exposures,
		// The Exposures page is shown in place of the Overview.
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
		list: pipe(
			rows,
			Array.filter(entry => entry.item.kind !== 'exposure'),
			Array.map(entry => listItem(entry, now, startsOf(model.starts, entry.item)))
		),
		machine: Option.map(snapshot, value => machineDetail(value, history)),
		machineSelected: Option.contains(id, MACHINE),
		// An old list's age says enough: its history is as old.
		notice: Option.isSome(snapshot)
			? Option.getOrUndefined(
					Option.orElse(listStatus, () => {
						if (!exposuresPage && startsFailure) return Option.some('Couldn’t load app starts')
						if ((exposuresPage && Option.isNone(id)) || Option.isSome(age)) return Option.none()
						return historyNotice(model.metrics, now)
					})
				)
			: undefined,
		parent: listRoute(model.route, {missing: missingApp(model.route, model.inventory)}),
		reads: [
			model.inventory,
			model.metrics,
			model.appHistory,
			model.starts,
			...(exposuresPage ? [] : Record.values(model.tracks))
		],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		rows,
		scopeOrigin: Option.flatMap(snapshot, Struct.get('scopeOrigin')),
		title: exposuresPage ? 'Exposures' : 'Deploy'
	}
}
