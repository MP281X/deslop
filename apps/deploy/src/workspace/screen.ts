import {Array, DateTime, Equal, Function, Option, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, UiSchema} from 'effect/ui'

import {SignOutAccount} from '@deslop/components/model'
import type {ToolbarActionOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {readState} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, Execute, appOf, isDetail, rangeOf, Operation} from '#reads'

import {actionsOf, appDetail, freePorts, routeDepth, rowMenu, selectRoute} from '#app-detail/screen.ts'
import {exposeSheet, reachAction, exposuresDialogs, exposuresMessages} from '#exposures/screen.ts'
import {AppId, ItemId} from '#inventory/contract.ts'
import {
	absenceConfirmed,
	failureSheet,
	listItem,
	logsSheet,
	ownerOf,
	rowsOf,
	inventoryDialogs,
	inventoryFields,
	inventoryMessages
} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {workloadName} from '#inventory/shared.ts'
import {MACHINE, historyNotice, loadAverages, machineDetail} from '#machine/screen.ts'
import {metricsFields, metricsMessages} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load apps', stale: 'Apps may be out of date'} as const

type Dialog = typeof Dialog.Type

export const Dialog = Schema.TaggedUnion({...exposuresDialogs, ...inventoryDialogs})

export type Requested = typeof Requested.Type

const Requested = Schema.Struct({id: ItemId, text: Schema.Literal('Restart requested')})

export type Acknowledgment = typeof Acknowledgment.Type

const Acknowledgment = Requested.mapFields(fields => ({...fields, until: DateTimeUtcFromFiniteMillis}))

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
	implicitDetailVisible: Schema.Boolean,
	requested: Schema.Array(Acknowledgment),
	// The service a Restart waits on him to confirm.
	restart: Schema.Option(Schema.Struct({id: ItemId})),
	route: DeployRoute,
	signOutAccount: Schema.OptionFromUndefinedOr(SignOutAccount)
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
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	Logs: {id: AppId, result: inventoryDialogs.Logs.result},
	Operation: {operation: Operation, requested: Requested},
	OperationDone: {requested: Schema.Option(Requested)},
	OperationFailed: {error: Schema.String},
	Range: {range: TimeFrame},
	Restart: {id: ItemId},
	Route: {route: DeployRoute},
	Select: inventoryMessages.Select,
	Services: {}
})

export function acknowledge(previous: readonly Acknowledgment[], requested: Requested, now: DateTime.Utc) {
	return [
		...Array.filter(previous, ack => ack.id !== requested.id && DateTime.isLessThan(now, ack.until)),
		{...requested, until: DateTime.add(now, {seconds: 8})}
	]
}

export function execute(operation: Operation, requested: Option.Option<Requested>) {
	return pipe(
		Execute.make({operation}),
		Command.match({
			onFailure: error => Message.OperationFailed({error: error.message}),
			onSuccess: () => Message.OperationDone({requested})
		})
	)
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
	const listStatus = isSavedRead(model.inventory)
		? Option.some(SAVED_VIEW)
		: Option.map(inventoryState, state => LIST_STATUS[state])
	return {
		actions: actionsOf(
			Option.flatMap(row, entry =>
				rowMenu({admin: model.admin && !isSavedRead(model.inventory), pending: model.executing}, entry, free)
			)
		),
		detail: Option.getOrUndefined(
			Option.map(row, value =>
				appDetail(
					value,
					{
						free,
						latest,
						now,
						request: pipe(
							model.requested,
							Array.findFirst(ack => model.admin && ack.id === value.item.id && DateTime.isLessThan(now, ack.until)),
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
			Option.map((dialog: Dialog) => {
				const pending = model.executing && Dialog.isAnyOf(['Expose'])(dialog)
				const actions: readonly ToolbarActionOptions[] = [
					{disabled: pending, id: 'close', label: 'Close', symbol: 'xmark'},
					...pipe(
						dialog,
						Option.liftPredicate(Dialog.isAnyOf(['Expose'])),
						Option.map(expose => reachAction(expose, {pending})),
						Option.toArray
					)
				]
				return {
					...Dialog.match(dialog, {
						Expose: expose => exposeSheet(model.inventory, expose, {pending}, actions),
						Failure: failure => failureSheet(failure, {pending}, actions),
						Logs: logs => logsSheet(logs, {pending}, actions)
					}),
					open: Option.isSome(model.dialog)
				}
			}),
			Option.getOrUndefined
		),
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
		list: Array.map(rows, listItem),
		load: loadAverages(history),
		machine: Option.map(snapshot, value => machineDetail(value, history)),
		machineSelected: Option.contains(id, MACHINE),
		range,
		reads: [model.inventory, model.metrics, model.appHistory],
		restart: restartAsk,
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		rows,
		scopeOrigin: Option.flatMap(snapshot, value => value.scopeOrigin)
	}
}
