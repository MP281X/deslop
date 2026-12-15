import {Array, Cause, DateTime, Duration, Effect, Equal, Function, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, UiSchema} from 'effect/ui'

import {inZone} from '@deslop/components/format'
import {SignOutAccount} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {WriteError} from '@deslop/runtime/client/protocol'
import {readState} from '@deslop/runtime/client/shell'
import {savedNotice, isSavedRead} from '@deslop/runtime/client/snapshot'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, Execute, appOf, isDetail, rangeOf, Operation} from '#reads'

import {actionsOf, appDetail, freePorts, routeDepth, rowMenu, selectRoute, swipeOf} from '#app-detail/screen.ts'
import {exposeSheet, exposureRows, exposuresDialogs, exposuresMessages} from '#exposures/screen.ts'
import {AppId, ItemId, LogLine} from '#inventory/contract.ts'
import {
	absenceConfirmed,
	listItem,
	logsSheet,
	restartStatus,
	rowsOf,
	inventoryDialogs,
	inventoryFields,
	inventoryMessages
} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {availablePorts, ownerOf, workloadName} from '#inventory/shared.ts'
import {MACHINE, historyNotice, loadAverages, machineDetail} from '#machine/screen.ts'
import {metricsFields, metricsMessages} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load apps', stale: 'Couldn’t refresh apps'} as const

export type Dialog = typeof Dialog.Type
export const Dialog = Schema.TaggedUnion({...exposuresDialogs, ...inventoryDialogs})

// A Restart asked of a row, and what its row says once it lands.
export class Requested extends Schema.Class<Requested, {readonly brand: unique symbol}>('deploy/Requested')({
	id: ItemId,
	text: Schema.Literals(['Restart requested', 'Restart completed'])
}) {
	// Deploy restarting itself can only say it was asked: the reply that would confirm it ends with the old process.
	static restart(row: ItemId, app: AppId) {
		return Requested.make({
			id: row,
			text: app === 'service:user:deslop-deploy.service' ? 'Restart requested' : 'Restart completed'
		})
	}
}

// A Restart that landed, said under its service's name until Settled takes it down; `write` tells it from an earlier one on the same service.
export class Acknowledgment extends Requested.extend<Acknowledgment>('deploy/Acknowledgment')({write: Schema.Finite}) {}

// An operation that failed, kept with what it asked so Retry can ask again, offered only when the operation surely changed nothing; the sheet it came from stays as it was.
export class Failed extends Schema.Class<Failed, {readonly brand: unique symbol}>('deploy/Failed')({
	error: Schema.String,
	operation: Operation,
	requested: Schema.Option(Requested),
	retry: Schema.Boolean
}) {}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve and restore copy field by field.
export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	admin: Schema.Boolean,
	canAskAlerts: Schema.Boolean,
	// The sheet just closed, kept for the web to draw it out.
	closed: Schema.Option(Dialog),
	defaultApp: Schema.Option(ItemId),
	dialog: Schema.Option(Dialog),
	effectiveApp: Schema.Option(AppId),
	executing: Schema.Option(Operation),
	failure: Schema.Option(Failed),
	implicitDetailVisible: Schema.Boolean,
	requested: Schema.Array(Acknowledgment),
	// The service a Restart waits on him to confirm.
	restart: Schema.Option(Schema.Struct({id: ItemId})),
	route: DeployRoute,
	signOutAccount: Schema.OptionFromUndefinedOr(SignOutAccount),
	// How many operations have ended and how the last one did, which the iPhone plays as one haptic each.
	writes: Schema.Struct({count: Schema.Finite, feedback: Schema.Literals(['error', 'success'])})
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...exposuresMessages,
	...inventoryMessages,
	...metricsMessages,
	Account: {admin: Schema.Boolean, signOutAccount: Schema.OptionFromUndefinedOr(SignOutAccount)},
	AlertsAvailable: {canAsk: Schema.Boolean},
	AskAlerts: {},
	AskRestart: {id: ItemId},
	Back: {},
	CancelRestart: {},
	ClosedDialog: {},
	ClosedFailure: {},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	// A frame of a service's logs: the text read, which a dropped stream keeps, and why it dropped.
	Logs: {id: AppId, lines: Schema.Option(Schema.Array(LogLine)), problem: Schema.Option(Schema.String)},
	OperationDone: {operation: Operation, requested: Schema.Option(Requested)},
	OperationFailed: Failed.fields,
	Range: {range: TimeFrame},
	Restart: {id: ItemId},
	RetryFailed: {},
	Route: {route: DeployRoute},
	Select: inventoryMessages.Select,
	Settled: {write: Schema.Finite},
	ShowPage: {exposures: Schema.Boolean}
})

export function acknowledge(previous: readonly Acknowledgment[], requested: Requested, write: number) {
	return [
		...Array.filter(previous, ack => ack.id !== requested.id),
		Acknowledgment.make(Struct.assign(requested, {write}))
	]
}

// A landed Restart is said for eight seconds, timed by itself rather than by a clock that would redraw the whole screen.
export const Settle = Command.make('Deploy/Settle', {args: {write: Schema.Finite}}, request =>
	Effect.as(Effect.sleep('8 seconds'), Message.Settled({write: request.write}))
)

export function execute(operation: Operation, requested: Option.Option<Requested>) {
	return pipe(
		Execute.make({operation}),
		Command.match({
			// Retry is offered only when nothing changed: a lost reply or a server error after the write (Expose saves before it reconciles) may have landed, and Retry could run it twice.
			onFailure: error =>
				Message.OperationFailed({
					error: error.message,
					operation,
					requested,
					retry: Schema.is(WriteError)(error) && error.outcome === 'unchanged'
				}),
			onSuccess: () => Message.OperationDone({operation, requested})
		})
	)
}

// A frame of a service's log stream: one that drops keeps the lines it read and says why it stopped.
export function logsFrame(id: AppId, result: AsyncResult.AsyncResult<readonly LogLine[], unknown>) {
	const problem = AsyncResult.isFailure(result)
		? pipe(
				Array.head(Cause.prettyErrors(result.cause)),
				Option.map(Struct.get('message')),
				Option.orElseSome(Function.constant('The logs could not be read'))
			)
		: Option.none<string>()
	return Message.Logs({id, lines: AsyncResult.value(result), problem})
}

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

export function openLogs(model: Model) {
	if (!model.admin) return Option.none()
	return Option.filter(model.dialog, Dialog.isAnyOf(['Logs']))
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

// The same socket can come back with another owner. A new listener needs a new confirmation.
export function refreshedInventory(model: Model, inventory: InventoryRead) {
	return {
		...selectHistory(model, model.route, inventory, {implicitDetailVisible: model.implicitDetailVisible}),
		dialog: Option.filter(model.dialog, dialog => {
			if (Dialog.isAnyOf(['Logs'])(dialog)) return true
			if (!AsyncResult.isSuccess(inventory)) return false
			return inventory.pipe(
				rowsOf,
				availablePorts,
				Array.some(
					current =>
						current.id === dialog.port.id &&
						Equal.equals(current.port, dialog.port.port) &&
						Equal.equals(current.unit, dialog.port.unit) &&
						Equal.equals(current.scope, dialog.port.scope) &&
						Equal.equals(current.process, dialog.port.process) &&
						Equal.equals(current.publicHost, dialog.port.publicHost)
				)
			)
		}),
		restart: Option.filter(
			model.restart,
			asked =>
				AsyncResult.isSuccess(inventory) &&
				Array.some(rowsOf(inventory), row => row.item.id === asked.id && Option.isSome(ownerOf(row.item)))
		)
	}
}

function currentInventory(inventory: InventoryRead, now: DateTime.Utc, needed: (name: string) => boolean) {
	return (
		AsyncResult.isSuccess(inventory) &&
		!staleInventory(inventory.value.time, now) &&
		!Array.some(inventory.value.sources, source => Option.isSome(source.error) && needed(source.name))
	)
}

export function canManage(model: Model, now: DateTime.Utc) {
	return model.admin && currentInventory(model.inventory, now, name => name === 'User services')
}

export function canExpose(model: Model, now: DateTime.Utc) {
	return (
		canManage(model, now) &&
		currentInventory(
			model.inventory,
			now,
			name => name === 'Docker' || name === 'Listening ports' || name === 'Tailscale Serve'
		)
	)
}

export function canRetry(model: Model, failed: Failed, now: DateTime.Utc) {
	if (!failed.retry || !canManage(model, now)) return false
	const operation = failed.operation
	if (Operation.isAnyOf(['Restart'])(operation)) {
		return Array.some(rowsOf(model.inventory), row => Option.contains(ownerOf(row.item), operation.id))
	}
	return (
		canExpose(model, now) &&
		Option.exists(
			model.dialog,
			dialog =>
				Dialog.isAnyOf(['Expose'])(dialog) &&
				dialog.kind === operation.input.kind &&
				Option.contains(dialog.port.port, operation.input.port)
		)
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
	const exposable = canExpose(model, now)
	const free = freePorts(exposable ? rows : [])
	const home = Option.liftPredicate(model.route, DeployRoute.isAnyOf(['Home']))
	const exposuresPage = Option.exists(home, route => Option.isSome(route.search.page))
	const restartAsk = Option.map(model.restart, asked => ({
		...asked,
		name: pipe(
			rows,
			Array.findFirst(candidate => candidate.item.id === asked.id),
			Option.match({onNone: Function.constant(''), onSome: found => workloadName(found.item)})
		)
	}))
	// Only an admin on a live inventory acts on a service; a saved view or one kept through an outage offers nothing, and its rows stay.
	const menuState = {admin: canManage(model, now), pending: Option.isSome(model.executing)}
	const listStatus = denied ? Option.some('Inventory access denied') : inventoryStatus(model.inventory, now)
	return {
		actions: actionsOf(Option.flatMap(row, entry => rowMenu(menuState, entry, free))),
		detail: Option.getOrUndefined(
			Option.map(row, value =>
				appDetail(
					value,
					{
						exposable,
						free,
						latest,
						now,
						processesCurrent: currentInventory(model.inventory, now, name => name === 'Processes'),
						request: restartStatus(model, value.item).request
					},
					model.appHistory
				)
			)
		),
		dialog: pipe(
			model.dialog,
			Option.orElse(() => model.closed),
			Option.map((dialog: Dialog) => ({
				...Dialog.match(dialog, {
					Expose: expose => exposeSheet(model.inventory, expose, {exposable, pending: Option.isSome(model.executing)}),
					Logs: logs => ({...logsSheet(logs), pending: false})
				}),
				open: Option.isSome(model.dialog)
			})),
			Option.getOrUndefined
		),
		// Every HTTPS address Deploy owns, for the Exposures page.
		exposures: exposureRows(rows),
		// The Exposures page is shown in place of the Overview.
		exposuresPage,
		// Why the last operation failed, titled for what it tried, until he answers it.
		failure: Option.map(model.failure, failed => ({
			cause: failed.error,
			retry: canRetry(model, failed, now),
			title: Operation.match(failed.operation, {
				Expose: expose => `Couldn’t Expose Port ${expose.input.port}`,
				Restart: () =>
					pipe(
						failed.requested,
						Option.flatMap(asked => Array.findFirst(rows, candidate => candidate.item.id === asked.id)),
						Option.match({
							onNone: Function.constant('Couldn’t Restart'),
							onSome: found => `Couldn’t Restart ${workloadName(found.item)}`
						})
					)
			})
		})),
		historyNotice: Option.match(held, {
			onNone: () => historyNotice(model.metrics, now),
			onSome: previous => Option.some({line: `Loading ${range} · showing ${previous.range}`, retry: false})
		}),
		historyRange: Option.isNone(read) ? Option.match(held, {onNone: () => range, onSome: found => found.range}) : range,
		// The history failed with nothing kept to draw.
		historyRead: Option.match(failure, {
			onNone: () => (AsyncResult.isInitial(model.metrics) && Option.isNone(held) ? LOADING : READY),
			onSome: cause =>
				isDeniedCause(cause)
					? PaneRead.Failed({message: 'History access denied', retry: false})
					: PaneRead.Failed({message: 'Couldn’t load history', retry: true})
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
			: Option.match(listStatus, {
					onNone: () => LOADING,
					onSome: message => PaneRead.Failed({message, retry: !denied})
				}),
		inventoryTime: Option.match(snapshot, {
			onNone: Function.constant('—'),
			onSome: found => inZone(found.time, 'second')
		}),
		list: pipe(
			rows,
			Array.filter(entry => entry.item.kind !== 'exposure'),
			Array.map(entry =>
				listItem(entry, now, swipeOf(rowMenu(menuState, entry, free)), restartStatus(model, entry.item))
			)
		),
		listStatus,
		load: loadAverages(history),
		machine: Option.map(snapshot, value => machineDetail(value, history)),
		machineSelected: Option.contains(id, MACHINE),
		range,
		reads: [model.inventory, model.metrics, model.appHistory],
		restart: restartAsk,
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		rows,
		scopeOrigin: Option.flatMap(snapshot, Struct.get('scopeOrigin')),
		title: exposuresPage ? 'Exposures' : 'Deploy',
		writes: model.writes
	}
}
