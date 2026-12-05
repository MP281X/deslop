import {Array, Boolean, DateTime, Function, Option, Predicate, String, pipe, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import type {Absent, PaneRead, Press, ToolbarAction} from '@deslop/components/model'
import {SelectionMotion} from '@deslop/components/navigation'
import {readState} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {timeFrameDuration, DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {DeployRoute, appOf, rangeOf, Operation} from '#reads'

import {actionsOf, appDetail, freePorts, rowMenu} from '#app-detail/screen.ts'
import {exposeSheet, reachAction, exposuresDialogs, exposuresMessages} from '#exposures/screen.ts'
import {AppId, ItemId} from '#inventory/contract.ts'
import {
	absenceConfirmed,
	failureSheet,
	listItem,
	logsSheet,
	ownerOf,
	rowsOf,
	stopSheet,
	inventoryDialogs,
	inventoryFields,
	inventoryMessages
} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import type {Row} from '#inventory/shared.ts'
import {MACHINE, loadAverages, machineDetail} from '#machine/screen.ts'
import {gibOf, historyStatus, restartReason, metricsFields, metricsMessages} from '#metrics/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load apps', stale: 'Apps may be out of date'} as const

type Dialog = typeof Dialog.Type

export const Dialog = Schema.TaggedUnion({...exposuresDialogs, ...inventoryDialogs})

export type Requested = typeof Requested.Type

const Requested = Schema.Struct({id: ItemId, text: Schema.Literals(['Run requested', 'Restart requested'])})

export type Acknowledgment = typeof Acknowledgment.Type

const Acknowledgment = Requested.mapFields(fields => ({...fields, until: DateTimeUtcFromFiniteMillis}))

export type Model = typeof Model.Type

export const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	admin: Schema.Boolean,
	defaultApp: Schema.Option(ItemId),
	dialog: Schema.Option(Dialog),
	effectiveApp: Schema.Option(AppId),
	executing: Schema.Boolean,
	implicitDetailVisible: Schema.Boolean,
	interactiveHistory: Schema.optionalKey(Schema.Literal(true)),
	logPane: Schema.Boolean,
	requested: Schema.Array(Acknowledgment),
	route: DeployRoute,
	signOutAccount: Schema.UndefinedOr(Schema.Union([Schema.String, Schema.Literal(true)])),
	tail: Schema.Option(Schema.Struct({id: AppId, result: inventoryDialogs.Logs.result}))
})

export const Message = UiSchema.TaggedEnum({
	...exposuresMessages,
	...inventoryMessages,
	...metricsMessages,
	Account: {
		admin: Schema.Boolean,
		signOutAccount: Schema.UndefinedOr(Schema.Union([Schema.String, Schema.Literal(true)]))
	},
	Back: {},
	ClosedDialog: {},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	LogPane: {visible: Schema.Boolean},
	Logs: {id: AppId, result: inventoryDialogs.Logs.result},
	Operation: {operation: Operation, requested: Requested},
	OperationDone: {requested: Schema.Option(Requested)},
	OperationFailed: {error: Schema.String},
	Range: {native: Schema.optionalKey(Schema.Literal(true)), range: TimeFrame},
	Route: {motion: Schema.UndefinedOr(SelectionMotion), route: DeployRoute},
	Select: {...inventoryMessages.Select, native: Schema.optionalKey(Schema.Literal(true))},
	Services: {}
})

function liveRequest(ack: Acknowledgment, now: DateTime.Utc) {
	return DateTime.isLessThan(now, ack.until)
}

export function acknowledge(previous: readonly Acknowledgment[], requested: Requested, now: DateTime.Utc) {
	return [
		...Array.filter(previous, ack => ack.id !== requested.id && liveRequest(ack, now)),
		{...requested, until: DateTime.add(now, {seconds: 8})}
	]
}

// What the list says about its read: loading, stale or failed with the way to retry it.
export function listRead(screen: {
	readonly inventoryFailed: boolean
	readonly listStatus: string | Absent
	readonly loading: boolean
	readonly retry: Press
}) {
	if (screen.loading) return {state: 'loading'} satisfies PaneRead
	if (screen.listStatus === undefined) return {state: 'ready'} satisfies PaneRead
	return {
		retry: screen.retry,
		state: Boolean.match(screen.inventoryFailed, {
			onFalse: Function.constant('stale'),
			onTrue: Function.constant('failed')
		}),
		text: screen.listStatus
	} satisfies PaneRead
}

export function operationError(error: unknown) {
	if (Predicate.isError(error)) return error.message
	return String.String(error)
}

function withRequest(line: string, request?: string) {
	if (request === undefined) return line
	return pipe([line, request], Array.filter(String.isNonEmpty), Array.join(' · '))
}

export function missingApp(route: DeployRoute, inventory: InventoryRead) {
	const id = appOf(route)
	return id !== undefined && id !== MACHINE && absenceConfirmed(inventory, id)
}

export function tailApp(model: Model) {
	if (
		!DeployRoute.isAnyOf(['Home'])(model.route) ||
		!model.logPane ||
		!model.admin ||
		Option.isSome(model.dialog) ||
		isSavedRead(model.inventory)
	) {
		return Option.none()
	}
	const selected = appOf(model.route) ?? Option.getOrUndefined(model.defaultApp)
	return pipe(
		rowsOf(model.inventory),
		Array.findFirst(row => row.item.id === selected && !Option.contains(row.item.scheduled, true)),
		Option.flatMap(row => ownerOf(row.item))
	)
}

export function screenOf(model: Model, now: DateTime.Utc) {
	const snapshot = Option.getOrUndefined(AsyncResult.value(model.inventory))
	const read = Option.getOrUndefined(AsyncResult.value(model.metrics))
	// While a range just chosen loads, the history of the range left stays on the board.
	const held = Boolean.match(AsyncResult.isInitial(model.metrics), {
		onFalse: Function.constUndefined,
		onTrue: () => model.held
	})
	const history = read ?? held?.history
	const app = Option.getOrUndefined(AsyncResult.value(model.appHistory))
	const rows = rowsOf(model.inventory)
	const range = rangeOf(model.route)
	const latest = Option.getOrUndefined(Array.last(history?.samples ?? []))
	const id = appOf(model.route) ?? Option.getOrUndefined(model.defaultApp)
	const row = Option.getOrUndefined(Array.findFirst(rows, candidate => candidate.item.id === id))
	const machine = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(snapshot), value => machineDetail(value, history))
	)
	const loading = AsyncResult.isInitial(model.inventory)
	const historyLoading = AsyncResult.isInitial(model.metrics)
	const restart = restartReason(app?.restarts ?? [], now)
	const free = freePorts(rows)
	function requested(item: Row['item']) {
		return pipe(
			model.requested,
			Array.findFirst(ack => model.admin && ack.id === item.id && liveRequest(ack, now)),
			Option.map(ack => ack.text),
			Option.getOrUndefined
		)
	}
	function annotate<T extends {readonly item: Row['item']; readonly line: string; readonly problem?: {reason: string}}>(
		entry: T
	) {
		const request = requested(entry.item)
		if (request === undefined) return entry
		return {
			...entry,
			line: withRequest(entry.line, request),
			...(entry.problem !== undefined && {
				problem: {...entry.problem, reason: withRequest(entry.problem.reason, request)}
			})
		}
	}
	function menu(entry: Row) {
		return rowMenu(model.admin && !isSavedRead(model.inventory), model.executing, entry, free)
	}
	const list = Array.map(rows, entry => ({
		...annotate(
			listItem(
				entry,
				now,
				Boolean.match(entry.item.id === row?.item.id, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant(restart)
				}),
				history,
				latest
			)
		),
		menu: menu(entry)
	}))
	const detail = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(row), value => {
			const panel = appDetail(value, rows, {free, menu}, now, history, app)
			return {...panel, jobs: Array.map(panel.jobs, annotate), request: requested(value.item)}
		})
	)
	const inventoryState = readState([model.inventory])
	return {
		actions: actionsOf(Option.flatMap(Option.fromUndefinedOr(row), menu)),
		admin: model.admin,
		detail,
		dialog: Option.getOrUndefined(
			Option.map(model.dialog, (dialog: Dialog) => {
				const pending = model.executing && Dialog.isAnyOf(['Expose', 'Stop'])(dialog)
				const actions: readonly ToolbarAction[] = [
					{disabled: pending, id: 'close', label: 'Close', symbol: 'xmark'},
					...pipe(
						dialog,
						Option.liftPredicate(Dialog.isAnyOf(['Expose'])),
						Option.map(expose => reachAction(expose, pending)),
						Option.toArray
					)
				]
				return Dialog.match(dialog, {
					Expose: expose => exposeSheet(model.inventory, expose, pending, actions),
					Failure: failure => failureSheet(failure, pending, actions),
					Logs: logs => logsSheet(logs, pending, actions),
					Stop: stop => stopSheet(stop, pending, actions)
				})
			})
		),
		duration: timeFrameDuration(range),
		historyLoading,
		historyRange: Boolean.match(read === undefined, {
			onFalse: Function.constant(range),
			onTrue: () => held?.range ?? range
		}),
		historyStatus: pipe(
			snapshot,
			Option.fromUndefinedOr,
			Option.filter(() => !isSavedRead(model.inventory)),
			Option.flatMap(value => Option.fromUndefinedOr(historyStatus(model, value))),
			Option.getOrUndefined
		),
		id,
		interactiveHistory: model.interactiveHistory === true,
		inventoryFailed: Option.contains(inventoryState, 'failed'),
		list,
		listStatus: Boolean.match(isSavedRead(model.inventory), {
			onFalse: () => Option.getOrUndefined(Option.map(inventoryState, state => LIST_STATUS[state])),
			onTrue: Function.constant(SAVED_VIEW)
		}),
		// The full inventory list, which the iPhone's rail opens from the home.
		listed: DeployRoute.isAnyOf(['Home'])(model.route) && model.route.search.pane === 'apps',
		load: loadAverages(history),
		loading,
		machine,
		machineSelected: id === MACHINE,
		now,
		pending: model.executing,
		range,
		reads: [model.inventory, model.metrics, model.appHistory],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		row,
		rows,
		tail: Option.getOrUndefined(
			Option.map(tailApp(model), target => {
				const stored = Option.getOrUndefined(Option.filter(model.tail, logs => logs.id === target))
				return logsSheet(
					Dialog.cases.Logs.make({id: target, name: row?.item.name ?? target, result: stored?.result ?? Option.none()}),
					false,
					[]
				)
			})
		),
		workerMemory: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(latest), sample => ({
				progress: Boolean.match(sample.memoryTotal > 0, {
					onFalse: Function.constUndefined,
					onTrue: () => (sample.memoryUsed * 100) / sample.memoryTotal
				}),
				total: gibOf(sample.memoryTotal),
				used: gibOf(sample.memoryUsed)
			}))
		)
	}
}
