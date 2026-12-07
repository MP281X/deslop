import {Array, DateTime, Equal, Option, Predicate, String, pipe, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, UiSchema} from 'effect/ui'

import type {PaneRead, Press, Status, ToolbarActionOptions} from '@deslop/components/model'
import {SelectionMotion} from '@deslop/components/navigation'
import {readState} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {TIME_FRAME_DURATIONS, DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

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
import type {Row} from '#inventory/shared.ts'
import {MACHINE, loadAverages, machineDetail} from '#machine/screen.ts'
import {gibOf, historyStatus, restartReason, metricsFields, metricsMessages} from '#metrics/screen.ts'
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
	interactiveHistory: Schema.Boolean,
	// The process picked in the service's tree, whose readings the charts show instead of the whole service's.
	process: Schema.Option(Schema.String),
	requested: Schema.Array(Acknowledgment),
	route: DeployRoute,
	signOutAccount: Schema.OptionFromUndefinedOr(Schema.Union([Schema.String, Schema.Literal(true)]))
})

export const Message = UiSchema.TaggedEnum({
	...exposuresMessages,
	...inventoryMessages,
	...metricsMessages,
	Account: {
		admin: Schema.Boolean,
		signOutAccount: Schema.OptionFromUndefinedOr(Schema.Union([Schema.String, Schema.Literal(true)]))
	},
	Back: {},
	ClosedDialog: {},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	Logs: {id: AppId, result: inventoryDialogs.Logs.result},
	Operation: {operation: Operation, requested: Requested},
	OperationDone: {requested: Schema.Option(Requested)},
	OperationFailed: {error: Schema.String},
	Process: {track: Schema.String},
	Range: {native: Schema.Boolean, range: TimeFrame},
	Route: {motion: Schema.OptionFromUndefinedOr(SelectionMotion), route: DeployRoute},
	Select: {...inventoryMessages.Select, native: Schema.Boolean},
	Services: {}
})

export function acknowledge(previous: readonly Acknowledgment[], requested: Requested, now: DateTime.Utc) {
	return [
		...Array.filter(previous, ack => ack.id !== requested.id && DateTime.isLessThan(now, ack.until)),
		{...requested, until: DateTime.add(now, {seconds: 8})}
	]
}

// What the list says about its read: loading, stale or failed with the way to retry it.
export function listRead(screen: {
	readonly inventoryFailed: boolean
	readonly listStatus: Option.Option<string>
	readonly loading: boolean
	readonly retry: Press
}) {
	if (screen.loading) return {state: 'loading'} satisfies PaneRead
	return Option.match(screen.listStatus, {
		onNone: () => ({state: 'ready'}) satisfies PaneRead,
		onSome: text => ({retry: screen.retry, state: screen.inventoryFailed ? 'failed' : 'stale', text}) satisfies PaneRead
	})
}

export function operationError(error: unknown) {
	if (Predicate.isError(error)) return error.message
	return String.String(error)
}

export function execute(operation: Operation, requested: Option.Option<Requested>) {
	return pipe(
		Execute.make({operation}),
		Command.match({
			onFailure: error => Message.OperationFailed({error: operationError(error)}),
			onSuccess: () => Message.OperationDone({requested})
		})
	)
}

function withRequest(line: string, request: string) {
	return pipe([line, request], Array.filter(String.isNonEmpty), Array.join(' · '))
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
	const app = AsyncResult.value(model.appHistory)
	const rows = rowsOf(model.inventory)
	const range = rangeOf(model.route)
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	const id = Option.orElse(appOf(model.route), () => model.defaultApp)
	const row = Option.getOrUndefined(Array.findFirst(rows, candidate => Option.contains(id, candidate.item.id)))
	const machine = Option.map(snapshot, value => machineDetail(value, history))
	const loading = AsyncResult.isInitial(model.inventory)
	const historyLoading = AsyncResult.isInitial(model.metrics)
	const restart = Option.fromUndefinedOr(
		restartReason(Option.match(app, {onNone: Array.empty<DateTime.Utc>, onSome: found => found.restarts}), now)
	)
	const free = freePorts(rows)
	const home = Option.liftPredicate(model.route, DeployRoute.isAnyOf(['Home']))
	function requested(item: Row['item']) {
		return pipe(
			model.requested,
			Array.findFirst(ack => model.admin && ack.id === item.id && DateTime.isLessThan(now, ack.until)),
			Option.map(ack => ack.text)
		)
	}
	function annotate<
		T extends {
			readonly item: Row['item']
			readonly line: string
			readonly problem: Option.Option<{readonly reason: string; readonly status: Status}>
		}
	>(entry: T) {
		return Option.match(requested(entry.item), {
			onNone: () => entry,
			onSome: request => ({
				...entry,
				line: withRequest(entry.line, request),
				problem: Option.map(entry.problem, problem => ({
					reason: withRequest(problem.reason, request),
					status: problem.status
				}))
			})
		})
	}
	function menu(entry: Row) {
		return rowMenu({admin: model.admin && !isSavedRead(model.inventory), pending: model.executing}, entry, free)
	}
	const list = Array.map(rows, entry => ({
		...annotate(listItem(entry, now, entry.item.id === row?.item.id ? restart : Option.none(), history, latest)),
		menu: menu(entry)
	}))
	const detail = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(row), value => {
			const panel = appDetail(value, rows, {free, menu, process: model.process}, now, history, app)
			return {...panel, jobs: Array.map(panel.jobs, annotate), request: requested(value.item)}
		})
	)
	const inventoryState = readState([model.inventory])
	return {
		actions: actionsOf(Option.flatMap(Option.fromUndefinedOr(row), menu)),
		admin: model.admin,
		appFailed: AsyncResult.isFailure(model.appHistory),
		appLoading: Option.isSome(model.effectiveApp) && AsyncResult.isInitial(model.appHistory),
		detail,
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
		duration: TIME_FRAME_DURATIONS[range],
		historyLoading,
		historyRange: Option.isNone(read) ? Option.match(held, {onNone: () => range, onSome: found => found.range}) : range,
		historyStatus: pipe(
			snapshot,
			Option.filter(() => !isSavedRead(model.inventory)),
			Option.flatMap(value => Option.fromUndefinedOr(historyStatus(model, value))),
			Option.getOrUndefined
		),
		// The link a row opens: the route Select goes to.
		href: (target: ItemId) =>
			Option.getOrUndefined(
				Option.map(home, route => DeployRoute.Home.href({search: selectRoute(route, target, rows).search}))
			),
		id,
		interactiveHistory: model.interactiveHistory,
		inventoryFailed: Option.contains(inventoryState, 'failed'),
		list,
		listStatus: isSavedRead(model.inventory)
			? Option.some(SAVED_VIEW)
			: Option.map(inventoryState, state => LIST_STATUS[state]),
		// The full inventory list, which the iPhone's rail opens from the home.
		listed: DeployRoute.isAnyOf(['Home'])(model.route) && Option.contains(model.route.search.pane, 'apps'),
		load: loadAverages(history),
		loading,
		machine,
		machineSelected: Option.contains(id, MACHINE),
		now,
		pending: model.executing,
		range,
		reads: [model.inventory, model.metrics, model.appHistory],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		row,
		rows,
		workerMemory: Option.getOrUndefined(
			Option.map(latest, sample => ({
				progress: sample.memoryTotal > 0 ? (sample.memoryUsed * 100) / sample.memoryTotal : undefined,
				total: gibOf(sample.memoryTotal),
				used: gibOf(sample.memoryUsed)
			}))
		)
	}
}
