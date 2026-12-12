import type {DateTime} from 'effect'
import {Array, Cause, Effect, Equal, Function, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, UiSchema} from 'effect/ui'

import {SignOutAccount} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {WriteError} from '@deslop/runtime/client/protocol'
import {readState} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, Execute, appOf, isDetail, rangeOf, Operation} from '#reads'

import {actionsOf, appDetail, freePorts, routeDepth, rowMenu, selectRoute, swipeOf} from '#app-detail/screen.ts'
import {exposeSheet, exposuresDialogs, exposuresMessages} from '#exposures/screen.ts'
import {AppId, ItemId} from '#inventory/contract.ts'
import {
	absenceConfirmed,
	listItem,
	logsSheet,
	ownerOf,
	rowsOf,
	inventoryDialogs,
	inventoryFields,
	inventoryMessages
} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {availablePorts, workloadName} from '#inventory/shared.ts'
import {MACHINE, historyNotice, loadAverages, machineDetail} from '#machine/screen.ts'
import {metricsFields, metricsMessages} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load apps', stale: 'Couldn’t refresh apps'} as const

type Dialog = typeof Dialog.Type

export const Dialog = Schema.TaggedUnion({...exposuresDialogs, ...inventoryDialogs})

export type Requested = typeof Requested.Type

const Requested = Schema.Struct({id: ItemId, text: Schema.Literal('Restart requested')})

export type Acknowledgment = typeof Acknowledgment.Type

// A Restart that landed, said under its service's name until Settled takes it down; `write` tells it from an earlier one on the same service.
const Acknowledgment = Requested.mapFields(fields => ({...fields, write: Schema.Finite}))

export type Failed = typeof Failed.Type
// An operation that failed, kept with what it asked so Retry can ask again, offered only when the operation surely changed nothing; the sheet it came from stays as it was.
const Failed = Schema.Struct({
	error: Schema.String,
	operation: Operation,
	requested: Schema.Option(Requested),
	retry: Schema.Boolean
})

export type Model = typeof Model.Type

export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	admin: Schema.Boolean,
	// The sheet just closed, kept for the web to draw it out.
	closed: Schema.Option(Dialog),
	defaultApp: Schema.Option(ItemId),
	dialog: Schema.Option(Dialog),
	effectiveApp: Schema.Option(AppId),
	executing: Schema.Boolean,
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
	AskRestart: {id: ItemId},
	Back: {},
	CancelRestart: {},
	ClosedDialog: {},
	ClosedFailure: {},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	// A frame of a service's logs: the text read, which a dropped stream keeps, and why it dropped.
	Logs: {id: AppId, problem: Schema.Option(Schema.String), text: Schema.Option(Schema.String)},
	OperationDone: {operation: Operation, requested: Schema.Option(Requested)},
	OperationFailed: Failed.fields,
	Range: {range: TimeFrame},
	Restart: {id: ItemId},
	RetryFailed: {},
	Route: {route: DeployRoute},
	Select: inventoryMessages.Select,
	Services: {},
	Settled: {write: Schema.Finite}
})

export function acknowledge(previous: readonly Acknowledgment[], requested: Requested, write: number) {
	return [...Array.filter(previous, ack => ack.id !== requested.id), {...requested, write}]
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
export function logsFrame(id: AppId, result: AsyncResult.AsyncResult<string, unknown>) {
	const problem = AsyncResult.isFailure(result)
		? pipe(
				Array.head(Cause.prettyErrors(result.cause)),
				Option.map(error => error.message),
				Option.orElseSome(Function.constant('The logs could not be read'))
			)
		: Option.none<string>()
	return Message.Logs({id, problem, text: AsyncResult.value(result)})
}

// How the inventory stands when it isn't live, said under the list's title: a saved view, or the last read kept through an outage.
export function inventoryStatus(inventory: InventoryRead) {
	if (isSavedRead(inventory)) return Option.some(SAVED_VIEW)
	return Option.map(readState([inventory]), state => LIST_STATUS[state])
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
	const defaultApp = pipe(
		current.defaultApp,
		Option.filter(id => !absenceConfirmed(inventory, id)),
		Option.orElse(() =>
			pipe(
				rows,
				Array.findFirst(row => !Option.contains(row.item.scheduled, true)),
				Option.map(row => row.item.id)
			)
		)
	)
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
			return Array.some(
				availablePorts(rowsOf(inventory)),
				current =>
					current.id === dialog.port.id &&
					Equal.equals(current.port, dialog.port.port) &&
					Equal.equals(current.unit, dialog.port.unit) &&
					Equal.equals(current.scope, dialog.port.scope) &&
					Equal.equals(current.process, dialog.port.process) &&
					Equal.equals(current.publicHost, dialog.port.publicHost)
			)
		}),
		restart: AsyncResult.isSuccess(inventory) ? model.restart : Option.none()
	}
}

export function canManage(model: Model) {
	return model.admin && AsyncResult.isSuccess(model.inventory)
}

export function canRetry(model: Model, failed: Failed) {
	if (!failed.retry || !canManage(model)) return false
	const operation = failed.operation
	if (Operation.isAnyOf(['Restart'])(operation)) return true
	return Option.exists(
		model.dialog,
		dialog =>
			Dialog.isAnyOf(['Expose'])(dialog) &&
			dialog.kind === operation.input.kind &&
			Option.contains(dialog.port.port, operation.input.port)
	)
}

export function screenOf(model: Model, now: DateTime.Utc) {
	const snapshot = AsyncResult.value(model.inventory)
	const read = AsyncResult.value(model.metrics)
	// While a range just chosen loads, the history of the range left stays on the board.
	const held = AsyncResult.isInitial(model.metrics) ? model.held : Option.none()
	const history = Option.orElse(read, () => Option.map(held, found => found.history))
	const rows = rowsOf(model.inventory)
	const range = rangeOf(model.route)
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	const id = Option.orElse(appOf(model.route), () => model.defaultApp)
	const row = Array.findFirst(rows, candidate => Option.contains(id, candidate.item.id))
	const free = freePorts(rows)
	const home = Option.liftPredicate(model.route, DeployRoute.isAnyOf(['Home']))
	const restartAsk = Option.map(model.restart, asked => ({
		...asked,
		name: pipe(
			rows,
			Array.findFirst(candidate => candidate.item.id === asked.id),
			Option.match({onNone: Function.constant(''), onSome: found => workloadName(found.item)})
		)
	}))
	const inventoryState = readState([model.inventory])
	// Only an admin on a live inventory acts on a service; a saved view or one kept through an outage offers nothing, and its rows stay.
	const acting = canManage(model)
	const menuState = {admin: acting, pending: model.executing}
	const listStatus = inventoryStatus(model.inventory)
	return {
		actions: actionsOf(Option.flatMap(row, entry => rowMenu(menuState, entry, free))),
		detail: Option.getOrUndefined(
			Option.map(row, value =>
				appDetail(
					value,
					{
						exposable: acting,
						free,
						latest,
						now,
						request: pipe(
							model.requested,
							Array.findFirst(ack => model.admin && ack.id === value.item.id),
							Option.map(ack => ack.text)
						)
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
					Expose: expose => exposeSheet(model.inventory, expose, {pending: model.executing}),
					Logs: logs => ({...logsSheet(logs), pending: false})
				}),
				open: Option.isSome(model.dialog)
			})),
			Option.getOrUndefined
		),
		// Why the last operation failed, titled for what it tried, until he answers it.
		failure: Option.map(model.failure, failed => ({
			cause: failed.error,
			retry: canRetry(model, failed),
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
		// The history failed with nothing kept to draw.
		historyFailed: Option.contains(readState([model.metrics]), 'failed'),
		historyLoading: AsyncResult.isInitial(model.metrics),
		historyNotice: historyNotice(model.metrics),
		historyRange: Option.isNone(read) ? Option.match(held, {onNone: () => range, onSome: found => found.range}) : range,
		// The link a row opens: the route Select goes to.
		href: (target: ItemId) =>
			Option.getOrUndefined(
				Option.map(home, route => DeployRoute.Home.href({search: selectRoute(route, target, rows).search}))
			),
		id,
		// Until the inventory is read there is nothing to show: its progress, or why it failed.
		inventoryRead: Option.isSome(snapshot)
			? READY
			: ({loading: !Option.contains(inventoryState, 'failed'), problem: listStatus, retry: true} satisfies PaneRead),
		list: Array.map(rows, entry => listItem(entry, now, swipeOf(rowMenu(menuState, entry, free)))),
		listStatus,
		load: loadAverages(history),
		machine: Option.map(snapshot, value => machineDetail(value, history)),
		machineSelected: Option.contains(id, MACHINE),
		range,
		reads: [model.inventory, model.metrics, model.appHistory],
		restart: restartAsk,
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		rows,
		scopeOrigin: Option.flatMap(snapshot, value => value.scopeOrigin),
		writes: model.writes
	}
}
