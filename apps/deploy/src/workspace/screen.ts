import {Array, DateTime, Duration, Equal, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {SignOutAccount} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {readState} from '@deslop/runtime/client/shell'
import {savedNotice, isSavedRead} from '@deslop/runtime/client/snapshot'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, appOf, isDetail, rangeOf} from '#reads'

import {appDetail, routeDepth, selectRoute} from '#app-detail/screen.ts'
import {exposureRows} from '#exposures/screen.ts'
import {AppId, ItemId} from '#inventory/contract.ts'
import {absenceConfirmed, listItem, restartsOf, rowsOf, inventoryFields, inventoryMessages} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {ownerOf} from '#inventory/shared.ts'
import {MACHINE, historyNotice, machineDetail} from '#machine/screen.ts'
import {metricsFields, metricsMessages} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load apps', stale: 'Couldn’t refresh apps'} as const

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve and restore copy field by field.
export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	defaultApp: Schema.Option(ItemId),
	effectiveApp: Schema.Option(AppId),
	implicitDetailVisible: Schema.Boolean,
	route: DeployRoute,
	signOutAccount: Schema.OptionFromUndefinedOr(SignOutAccount)
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...inventoryMessages,
	...metricsMessages,
	Account: {signOutAccount: Schema.OptionFromUndefinedOr(SignOutAccount)},
	Back: {},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	OpenedUrl: {url: Schema.String},
	Range: {range: TimeFrame},
	Route: {route: DeployRoute},
	ShowPage: {exposures: Schema.Boolean}
})

// A stream stays waiting for its next emission, including immediately after a fresh reading.
function staleInventory(time: DateTime.Utc, now: DateTime.Utc) {
	return Duration.toSeconds(DateTime.distance(time, now)) > 30
}

// How the inventory stands when it isn't live, said under the list's title: a saved view, or the last read kept through an outage.
export function inventoryStatus(inventory: InventoryRead, now: DateTime.Utc) {
	if (isSavedRead(inventory)) return savedNotice(inventory)
	if (!AsyncResult.isSuccess(inventory)) return Option.map(readState([inventory]), state => LIST_STATUS[state])
	if (staleInventory(inventory.value.time, now)) {
		return Option.some('Inventory may be out of date')
	}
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
					Option.flatMap(row => ownerOf(row.item))
				)
			: Option.none()
	return {
		appHistory: Equal.equals(current.effectiveApp, effectiveApp) ? current.appHistory : AsyncResult.initial(),
		defaultApp,
		effectiveApp,
		implicitDetailVisible: layout.implicitDetailVisible,
		inventory
	}
}

function currentInventory(inventory: InventoryRead, now: DateTime.Utc, needed: (name: string) => boolean) {
	return (
		AsyncResult.isSuccess(inventory) &&
		!staleInventory(inventory.value.time, now) &&
		!Array.some(inventory.value.sources, source => Option.isSome(source.error) && needed(source.name))
	)
}

export function screenOf(model: Model, now: DateTime.Utc) {
	const denied = Option.exists(blockingFailure(model.inventory), isDeniedCause)
	const snapshot = denied ? Option.none() : AsyncResult.value(model.inventory)
	const failure = blockingFailure(model.metrics)
	const read = Option.isSome(failure) ? Option.none() : AsyncResult.value(model.metrics)
	// While a range just chosen loads, the history of the range left stays on the board.
	const held = AsyncResult.isInitial(model.metrics) ? model.held : Option.none()
	const history = Option.orElse(read, () => Option.map(held, Struct.get('history')))
	const rows = rowsOf(model.inventory)
	const range = rangeOf(model.route)
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	const id = Option.orElse(appOf(model.route), () => model.defaultApp)
	const row = Array.findFirst(rows, candidate => Option.contains(id, candidate.item.id))
	const home = Option.liftPredicate(model.route, DeployRoute.isAnyOf(['Home']))
	const exposuresPage = Option.exists(home, route => Option.isSome(route.search.page))
	const exposures = exposureRows(rows)
	const listStatus = denied ? Option.some('Inventory access denied') : inventoryStatus(model.inventory, now)
	return {
		detail: Option.getOrUndefined(
			Option.map(row, value =>
				appDetail(
					value,
					{latest, now, processesCurrent: currentInventory(model.inventory, now, name => name === 'Processes')},
					model.appHistory
				)
			)
		),
		emptyExposures: exposuresPage && Array.isReadonlyArrayEmpty(exposures) && Option.isNone(id),
		// Every HTTPS address Deploy owns, for the Exposures page.
		exposures,
		// The Exposures page is shown in place of the Overview.
		exposuresPage,
		historyRange: Option.isNone(read) ? Option.match(held, {onNone: () => range, onSome: found => found.range}) : range,
		// The history failed with nothing kept to draw.
		historyRead: Option.match(failure, {
			onNone: () => (AsyncResult.isInitial(model.metrics) && Option.isNone(held) ? LOADING : READY),
			onSome: cause =>
				isDeniedCause(cause)
					? PaneRead.Failed({message: 'History access denied', retry: false})
					: PaneRead.Failed({message: 'Couldn’t load history', retry: false})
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
			Array.map(entry => listItem(entry, now, restartsOf(model, entry.item)))
		),
		machine: Option.map(snapshot, value => machineDetail(value, history)),
		machineSelected: Option.contains(id, MACHINE),
		notice: Option.isSome(snapshot)
			? Option.getOrUndefined(
					Option.orElse(listStatus, () =>
						exposuresPage && Option.isNone(id)
							? Option.none()
							: Option.match(held, {
									onNone: () => Option.map(historyNotice(model.metrics, now), Struct.get('line')),
									onSome: previous => Option.some(`Showing ${previous.range} while ${range} loads`)
								})
					)
				)
			: undefined,
		range,
		reads: [model.inventory, model.metrics, model.appHistory],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		rows,
		scopeOrigin: Option.flatMap(snapshot, Struct.get('scopeOrigin')),
		title: exposuresPage ? 'Exposures' : 'Deploy'
	}
}
