import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'

import {Array, Boolean, Cause, DateTime, Equal, Function, Option, Predicate, Result, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {SelectionMotion, missingSelectionMotion, selectionMotion} from '@deslop/components/navigation'
import {
	OpenUrl,
	observeDetailPane,
	observeRead,
	readState,
	selection,
	shellApp,
	workspaceNavigation
} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {DeployReads, DeployRoute, Execute, Operation, appOf, isDetail} from './reads.ts'

import {ReachInput} from '#exposures/contract.ts'
import {exposeSheet, exposureInput, exposuresDialogs, exposuresMessages, reachAction} from '#exposures/screen.ts'
import {AppId, ItemId} from '#inventory/contract.ts'
import {
	absenceConfirmed,
	actionsOf,
	appDetail,
	failureSheet,
	freePorts,
	inventoryDialogs,
	inventoryFields,
	inventoryMessages,
	listItem,
	listRoute,
	logsSheet,
	ownerOf,
	reachRequest,
	routeDepth,
	rowMenu,
	rowsOf,
	runJob,
	splitAction,
	stopSheet
} from '#inventory/screen.ts'
import type {InventoryRead} from '#inventory/screen.ts'
import {workloadName} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import {MACHINE, loadAverages, machineDetail} from '#machine/screen.ts'
import {historyStatus, gibOf, metricsFields, metricsMessages, restartReason} from '#metrics/screen.ts'
import type {AppRead} from '#metrics/screen.ts'

const LIST_STATUS = {failed: 'Couldn’t load apps', stale: 'Apps may be out of date'} as const
const navigation = workspaceNavigation(DeployRoute, routeDepth, previous => routeDepth(previous) === 0)

// The screen's model and messages: each feature's part, and the route's. The shell owns the session, the clock and the retry.
type Dialog = typeof Dialog.Type
const Dialog = Schema.TaggedUnion({...exposuresDialogs, ...inventoryDialogs})

type Requested = typeof Requested.Type
const Requested = Schema.Struct({id: ItemId, text: Schema.Literals(['Run requested', 'Restart requested'])})
type Acknowledgment = typeof Acknowledgment.Type
const Acknowledgment = Requested.mapFields(fields => ({...fields, until: DateTimeUtcFromFiniteMillis}))

type Model = typeof Model.Type
const Model = Schema.Struct({
	...inventoryFields,
	...metricsFields,
	admin: Schema.Boolean,
	defaultApp: Schema.Option(ItemId),
	dialog: Schema.Option(Dialog),
	effectiveApp: Schema.Option(AppId),
	executing: Schema.Boolean,
	implicitDetailVisible: Schema.Boolean,
	requested: Schema.Array(Acknowledgment),
	route: DeployRoute,
	signOutAccount: Schema.UndefinedOr(Schema.String)
})

const Message = UiSchema.TaggedEnum({
	...exposuresMessages,
	...inventoryMessages,
	...metricsMessages,
	Account: {admin: Schema.Boolean, signOutAccount: Schema.UndefinedOr(Schema.String)},
	Back: {},
	ClosedDialog: {},
	ImplicitDetailVisibility: {visible: Schema.Boolean},
	Logs: {id: AppId, result: inventoryDialogs.Logs.result},
	Operation: {operation: Operation, requested: Requested},
	OperationDone: {requested: Schema.Option(Requested)},
	OperationFailed: {error: Schema.String},
	Route: {motion: Schema.UndefinedOr(SelectionMotion), route: DeployRoute}
})

type Message = typeof Message.Type

function dialogOf(model: Model) {
	return Option.getOrUndefined(
		Option.map(model.dialog, dialog => {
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
	)
}

function rowAction(name: string, row: Row, rows: readonly Row[]) {
	const item = row.item
	if (name === 'run') {
		return Message.Operation({operation: runJob(item), requested: {id: item.id, text: 'Run requested'}})
	}
	return Option.match(reachRequest(name, row, freePorts(rows)), {
		onNone: () =>
			Option.match(ownerOf(item), {
				onNone: Function.constUndefined,
				onSome: id => {
					if (name === 'logs') return Message.OpenedLogs({id, name: workloadName(item)})
					if (name === 'restart') {
						return Message.Operation({
							operation: Operation.cases.Restart.make({id}),
							requested: {id: item.id, text: 'Restart requested'}
						})
					}
					if (name === 'stop') return Message.OpenedStop({id, name: workloadName(item)})
					return undefined
				}
			}),
		onSome: request => Message.OpenedExposure(request)
	})
}

function actionOf(rows: readonly Row[], action?: string) {
	if (action === undefined) return undefined
	if (action === 'close') return Message.ClosedDialog()
	if (action === 'tailnet' || action === 'public') return Message.ExposureKind({kind: action})
	const target = splitAction(action)
	return pipe(
		rows,
		Array.findFirst(candidate => candidate.item.id === target.id),
		Option.match({onNone: Function.constUndefined, onSome: row => rowAction(target.action, row, rows)})
	)
}

// fallow-ignore-next-line unused-export -- Own-logic tests exercise selection without mounting a UI.
export function selectHistory(
	current: {
		readonly appHistory: AppRead
		readonly defaultApp: Option.Option<ItemId>
		readonly effectiveApp: Option.Option<AppId>
	},
	route: DeployRoute,
	inventory: InventoryRead,
	implicitDetailVisible: boolean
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
	const target = appOf(route) ?? Option.getOrUndefined(defaultApp)
	const effectiveApp = Boolean.match(routeDepth(route) !== undefined && (implicitDetailVisible || isDetail(route)), {
		onFalse: Option.none,
		onTrue: () =>
			pipe(
				rows,
				Array.findFirst(row => row.item.id === target),
				Option.flatMap(row => ownerOf(row.item))
			)
	})
	return {
		appHistory: pipe(
			current.effectiveApp,
			Equal.equals(effectiveApp),
			Boolean.match({onFalse: () => AsyncResult.initial(), onTrue: () => current.appHistory})
		),
		defaultApp,
		effectiveApp,
		implicitDetailVisible,
		inventory
	}
}

function openLogs(model: Model) {
	if (!model.admin) return Option.none()
	return Option.filter(model.dialog, Dialog.isAnyOf(['Logs']))
}

function operationError(error: unknown) {
	if (Predicate.isError(error)) return error.message
	return String.String(error)
}

function logResult(result: AsyncResult.AsyncResult<string, unknown>) {
	if (AsyncResult.isFailure(result)) return Option.some(Result.fail(operationError(Cause.squash(result.cause))))
	return Option.map(AsyncResult.value(result), Result.succeed)
}

function liveRequest(ack: Acknowledgment, now: DateTime.Utc) {
	return DateTime.isLessThan(now, ack.until)
}

function withRequest(line: string, request?: string) {
	if (request === undefined) return line
	return pipe([line, request], Array.filter(String.isNonEmpty), Array.join(' · '))
}

function missingApp(route: DeployRoute, inventory: InventoryRead) {
	const id = appOf(route)
	return id !== undefined && id !== MACHINE && absenceConfirmed(inventory, id)
}

function screenOf(model: Model, now: DateTime.Utc) {
	const snapshot = Option.getOrUndefined(AsyncResult.value(model.inventory))
	const history = Option.getOrUndefined(AsyncResult.value(model.metrics))
	const app = Option.getOrUndefined(AsyncResult.value(model.appHistory))
	const rows = rowsOf(model.inventory)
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
		return rowMenu(model.admin, model.executing, entry, free)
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
		dialog: dialogOf(model),
		historyLoading,
		historyStatus: pipe(
			snapshot,
			Option.fromUndefinedOr,
			Option.flatMap(value => Option.fromUndefinedOr(historyStatus(model, value))),
			Option.getOrUndefined
		),
		id,
		inventoryFailed: Option.contains(inventoryState, 'failed'),
		list,
		listStatus: Option.getOrUndefined(Option.map(inventoryState, state => LIST_STATUS[state])),
		load: loadAverages(history),
		loading,
		machine,
		machineSelected: id === MACHINE,
		now,
		pending: model.executing,
		reads: [model.inventory, model.metrics, model.appHistory],
		routeMissing: missingApp(model.route, model.inventory) || DeployRoute.isAnyOf(['NotFound'])(model.route),
		row,
		rows,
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

function execute(operation: Operation, requested?: Requested) {
	return pipe(
		Execute.make({operation}),
		Command.match({
			onFailure: error => Message.OperationFailed({error: operationError(error)}),
			onSuccess: () => Message.OperationDone({requested: Option.fromUndefinedOr(requested)})
		})
	)
}

// fallow-ignore-next-line unused-export private-type-leak -- Own-logic tests exercise the acknowledgement's lifetime and target.
export function acknowledge(previous: readonly Acknowledgment[], requested: Requested, now: DateTime.Utc) {
	return [
		...Array.filter(previous, ack => ack.id !== requested.id && liveRequest(ack, now)),
		{...requested, until: DateTime.add(now, {seconds: 8})}
	]
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Deploy',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: DeployRoute}),
	restore: (model, props) => ({
		...model,
		...selectHistory(model, props.route, model.inventory, false),
		dialog: Option.none(),
		executing: false,
		requested: [],
		route: props.route
	})
}).make({
	init: $ => ({
		admin: false,
		appHistory: AsyncResult.initial(),
		defaultApp: Option.none(),
		dialog: Option.none(),
		effectiveApp: Option.none(),
		executing: false,
		implicitDetailVisible: false,
		inventory: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		requested: [],
		route: $.props.route,
		signOutAccount: undefined
	}),
	parts: (p, model) => {
		const screen = screenOf(model, p.props.now)
		return {
			...screen,
			choose: p.part((el, event: string, id: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, value => actionOf(screen.rows, id(value)))
			),
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmedStop())),
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			hostname: p.part((el, event: string) =>
				el.on(event, value => {
					if (Predicate.hasProperty(value, 'value') && Predicate.isString(value.value)) {
						return Message.Hostname({value: value.value})
					}
					return undefined
				})
			),
			openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenedUrl({url}))),
			selection: selection(p, {
				back: Message.Back(),
				id: appOf(model.route),
				open: isDetail(model.route),
				select: id => Message.Select({id: ItemId.make(id)})
			}),
			signOutAccount: model.signOutAccount,
			submit: p.part((el, event: string) =>
				el.on(
					event,
					Message.Expose(),
					Boolean.match(event === 'submit', {
						onFalse: Function.constUndefined,
						onTrue: () => ({preventDefault: 'always' as const})
					})
				)
			)
		}
	},
	subscriptions: $ => [
		Router.subscription(DeployRoute, $.model.route, route => {
			if (!DeployRoute.isAnyOf(['Home'])(route)) return Message.Route({motion: undefined, route})
			return Message.Route({
				motion: selectionMotion(
					Boolean.match(isDetail(route), {onFalse: Function.constUndefined, onTrue: () => appOf(route)})
				),
				route
			})
		}),
		Subscription.make(
			'detail-pane',
			observeDetailPane(visible => Message.ImplicitDetailVisibility({visible}))
		),
		DeployRoute.isAnyOf(['Home'])($.model.route) &&
			Subscription.make(
				'inventory',
				observeRead(
					DeployReads.useSync(reads => reads.inventory),
					result => Message.Inventory({result})
				)
			),
		DeployRoute.isAnyOf(['Home'])($.model.route) &&
			Subscription.make(
				'metrics',
				observeRead(
					DeployReads.useSync(reads => reads.metrics),
					result => Message.Metrics({result})
				)
			),
		DeployRoute.isAnyOf(['Home'])($.model.route) &&
			Subscription.make(
				'account',
				observeRead(
					DeployReads.useSync(reads => reads.account),
					result => {
						const account = AsyncResult.value(result)
						return Message.Account({
							admin: Option.exists(account, viewer => viewer.admin),
							signOutAccount: Option.getOrUndefined(Option.filter(account, viewer => viewer.signOut))?.name
						})
					}
				)
			),
		Option.getOrUndefined(
			Option.map($.model.effectiveApp, id =>
				Subscription.make('app', id, app =>
					observeRead(
						DeployReads.useSync(reads => reads.app(app)),
						result => Message.AppHistory({id: app, result})
					)
				)
			)
		),
		Option.getOrUndefined(
			Option.map(openLogs($.model), logs =>
				Subscription.make('logs', logs.id, id =>
					observeRead(
						DeployReads.useSync(reads => reads.logs(id)),
						result => Message.Logs({id, result: logResult(result)})
					)
				)
			)
		)
	],
	update: {
		Account: ($, message) =>
			$.evolve({
				admin: message.admin,
				signOutAccount: message.signOutAccount,
				...(!message.admin && {dialog: Option.none(), requested: []})
			}),
		AppHistory: ($, message) => {
			if (!Option.contains($.model.effectiveApp, message.id)) return $.model
			return $.evolve({appHistory: message.result})
		},
		Back: $ =>
			$.run(
				navigation.issue('back', $.model.route, listRoute($.model.route, missingApp($.model.route, $.model.inventory)))
			),
		ClosedDialog: $ => {
			const dialog = Option.getOrUndefined($.model.dialog)
			if (dialog === undefined || ($.model.executing && Dialog.isAnyOf(['Expose', 'Stop'])(dialog))) return $.model
			return $.evolve({dialog: Option.none()})
		},
		ConfirmedStop: $ => {
			const dialog = Option.getOrUndefined($.model.dialog)
			if (!$.model.admin || $.model.executing || dialog === undefined || !Dialog.isAnyOf(['Stop'])(dialog)) {
				return $.model
			}
			return $.evolve({executing: true}).run(execute(Operation.cases.Stop.make({id: dialog.id})))
		},
		Expose: $ => {
			const dialog = Option.getOrUndefined($.model.dialog)
			if (!$.model.admin || $.model.executing || dialog === undefined || !Dialog.isAnyOf(['Expose'])(dialog)) {
				return $.model
			}
			const input = exposureInput($.model.inventory, dialog)
			if (!Schema.is(ReachInput)(input)) return $.model
			return $.evolve({executing: true}).run(execute(Operation.cases.Expose.make({input})))
		},
		ExposureKind: ($, message) =>
			$.evolve({
				dialog: Option.map($.model.dialog, dialog => {
					if (Dialog.isAnyOf(['Expose'])(dialog)) return {...dialog, kind: message.kind}
					return dialog
				})
			}),
		Hostname: ($, message) =>
			$.evolve({
				dialog: Option.map($.model.dialog, dialog => {
					if (Dialog.isAnyOf(['Expose'])(dialog)) return {...dialog, hostname: message.value}
					return dialog
				})
			}),
		ImplicitDetailVisibility: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, $.model.inventory, message.visible)),
		Inventory: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, message.result, $.model.implicitDetailVisible)),
		Logs: ($, message) => {
			const dialog = Option.getOrUndefined(openLogs($.model))
			if (dialog === undefined || dialog.id !== message.id) return $.model
			return $.evolve({dialog: Option.some({...dialog, result: message.result})})
		},
		Metrics: ($, message) => $.evolve({metrics: message.result}),
		OpenedExposure: ($, message) => {
			if (!$.model.admin || $.model.executing) return $.model
			return $.evolve({
				dialog: Option.some(Dialog.cases.Expose.make({hostname: '', kind: message.kind, port: message.port}))
			})
		},
		OpenedLogs: ($, message) => {
			if (!$.model.admin || $.model.executing) return $.model
			return $.evolve({
				dialog: Option.some(Dialog.cases.Logs.make({id: message.id, name: message.name, result: Option.none()}))
			})
		},
		OpenedStop: ($, message) => {
			if (!$.model.admin || $.model.executing) return $.model
			return $.evolve({dialog: Option.some(Dialog.cases.Stop.make({id: message.id, name: message.name}))})
		},
		OpenedUrl: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
		Operation: ($, message) => {
			if (!$.model.admin || $.model.executing) return $.model
			return $.evolve({executing: true}).run(execute(message.operation, message.requested))
		},
		OperationDone: ($, message) =>
			$.evolve({
				dialog: Option.none(),
				executing: false,
				requested: Option.match(message.requested, {
					onNone: () => $.model.requested,
					onSome: request => acknowledge($.model.requested, request, $.props.now)
				})
			}),
		OperationFailed: ($, message) =>
			$.evolve({dialog: Option.some(Dialog.cases.Failure.make({text: message.error})), executing: false}),
		Route: ($, message) => {
			const next = $.set({
				...$.model,
				...selectHistory($.model, message.route, $.model.inventory, $.model.implicitDetailVisible),
				dialog: Option.none(),
				route: message.route
			})
			if (message.motion !== undefined) return next.viewTransition([message.motion])
			if (routeDepth(message.route) !== 0 || !isDetail($.model.route)) return next
			const fade = missingApp($.model.route, $.model.inventory) && missingSelectionMotion()
			if (fade === false || fade === undefined) return next
			return next.viewTransition([fade])
		},
		Select: ($, message) =>
			$.run(navigation.issue('select', $.model.route, DeployRoute.Home({search: {app: message.id, pane: 'process'}})))
	}
})

export type DeployScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const DeployApp = shellApp({
	every: '1 second',
	missing: 'Page not found',
	name: 'Deploy',
	props: Schema.Struct({route: DeployRoute}),
	screen: Screen,
	workspace: navigation.layer
})
