import {Number, Array, Equal, Option, Predicate, Record, Schema, Stream, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {missingSelectionMotion} from '@deslop/components/navigation'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {OpenUrl, observeDetailPane, observeRead} from '@deslop/runtime/client/shell'
import {signOutAccount} from '@deslop/runtime/client/sign-out'
import {selection, workspaceNavigation} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {exposeRequest, freePorts, listRoute, routeDepth, selectRoute, splitAction} from './app-detail/screen.ts'
import {DeployReads, DeployRoute, Operation, appOf, isDetail, rangeOf, selectedRange} from './reads.ts'
import {
	Dialog,
	Failed,
	Model,
	Message,
	Requested,
	Settle,
	acknowledge,
	canExpose,
	canManage,
	canRetry,
	execute,
	logsFrame,
	missingApp,
	openLogs,
	refreshedInventory,
	screenOf,
	selectHistory
} from './workspace/screen.ts'

import {exposureInput} from '#exposures/screen.ts'
import {ItemId} from '#inventory/contract.ts'
import {rowsOf} from '#inventory/screen.ts'
import type {Foldable} from '#inventory/screen.ts'
import {ownerOf, workloadName} from '#inventory/shared.ts'
import {heldOnRoute, metricsOnRoute} from '#metrics/screen.ts'
import {AskForAlerts, serviceNotifications} from '#push/screen.ts'

// A job returns to the service it opened from, anything else to the list.
const navigation = workspaceNavigation(DeployRoute, routeDepth, (previous, target) => {
	if (!Equal.equals(selectedRange(previous), selectedRange(target))) return false
	if (!isDetail(target)) return Option.contains(routeDepth(previous), 0)
	return Option.contains(routeDepth(previous), 1) && Equal.equals(appOf(previous), appOf(target))
})

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Deploy',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: DeployRoute}),
	restore: (model, props) => ({
		...model,
		...selectHistory(model, props.route, AsyncResult.initial(), {implicitDetailVisible: false}),
		admin: false,
		canAskAlerts: false,
		closed: Option.none(),
		dialog: Option.none(),
		executing: Option.none(),
		failure: Option.none(),
		held: Option.none(),
		metrics: AsyncResult.initial(),
		requested: [],
		restart: Option.none(),
		route: props.route
	})
}).make({
	init: $ => ({
		admin: false,
		appHistory: AsyncResult.initial(),
		canAskAlerts: false,
		closed: Option.none(),
		defaultApp: Option.none(),
		dialog: Option.none(),
		effectiveApp: Option.none(),
		executing: Option.none(),
		expanded: {},
		failure: Option.none(),
		held: Option.none(),
		implicitDetailVisible: false,
		inventory: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		requested: [],
		restart: Option.none(),
		route: $.props.route,
		signOutAccount: Option.none(),
		writes: {count: 0, feedback: 'success' as const}
	}),
	parts: (p, model) => {
		const screen = screenOf(model, p.props.now)
		return {
			...screen,
			canAskAlerts: model.canAskAlerts,
			choose: p.part((el, event: string, id: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, value => {
					const action = Option.getOrUndefined(id(value))
					if (Predicate.isUndefined(action)) return undefined
					if (Schema.is(TimeFrame)(action)) return Message.Range({range: action})
					if (action === 'show-page') return Message.ShowPage({exposures: !screen.exposuresPage})
					if (action === 'ask-alerts') return Message.AskAlerts()
					if (action === 'close') return Message.ClosedDialog()
					if (action === 'expose') return Message.Expose()
					if (action === 'tailnet' || action === 'public') return Message.ExposureKind({kind: action})
					const target = splitAction(action)

					const row = Option.getOrUndefined(Array.findFirst(screen.rows, candidate => candidate.item.id === target.id))
					if (Predicate.isUndefined(row)) return undefined

					const port = Option.getOrUndefined(exposeRequest(target.action, row, freePorts(screen.rows)))
					if (Predicate.isNotUndefined(port)) return Message.OpenedExposure({port})
					const app = Option.getOrUndefined(ownerOf(row.item))
					if (Predicate.isUndefined(app)) return undefined
					if (target.action === 'logs') return Message.OpenedLogs({id: app, name: workloadName(row.item)})
					if (target.action === 'restart') return Message.AskRestart({id: row.item.id})
					return undefined
				})
			),
			chosen: p.part(
				chooseRow<Message>({back: Message.Back(), open: id => Option.some(Message.Select({id: ItemId.make(id)}))})
			),
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			dismissFailure: p.part((el, event: string) => el.on(event, Message.ClosedFailure())),
			expand: p.part((el, event: string, group: Foldable) =>
				el.on(event, payload => {
					if (Predicate.hasProperty(payload, 'isExpanded') && Predicate.isBoolean(payload.isExpanded)) {
						return Message.Expanded({group, open: payload.isExpanded})
					}
					return undefined
				})
			),
			expanded: (group: Foldable) => Record.get(model.expanded, group),
			openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenedUrl({url}))),
			page: p.part((el, event: string, exposures: boolean) => el.on(event, Message.ShowPage({exposures}))),
			restartCancel: p.part((el, event: string) => el.on(event, Message.CancelRestart())),
			restartConfirm: p.part((el, event: string, id: ItemId) => el.on(event, Message.Restart({id}))),
			retryFailure: p.part((el, event: string) => el.on(event, Message.RetryFailed())),
			selection: selection(p, {
				back: Message.Back(),
				id: appOf(model.route),
				open: isDetail(model.route),
				select: id => Message.Select({id: ItemId.make(id)})
			}),
			signOutAccount: model.signOutAccount,
			submit: p.part(el => el.on('submit', Message.Expose(), {preventDefault: 'always'}))
		}
	},
	subscriptions: $ => [
		serviceNotifications,
		Router.subscription(DeployRoute, $.model.route, route => Message.Route({route})),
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
			Subscription.make('metrics', rangeOf($.model.route), range =>
				observeRead(
					DeployReads.useSync(reads => reads.metrics(range)),
					result => Message.Metrics({range, result})
				)
			),
		DeployRoute.isAnyOf(['Home'])($.model.route) &&
			Subscription.make(
				'account',
				Stream.unwrap(
					DeployReads.useSync(reads =>
						observeRead(reads.account, result =>
							Message.Account({
								admin: AsyncResult.isSuccess(result) && result.value.admin,
								signOutAccount: signOutAccount({account: result, saved: reads.savedSignOut()})
							})
						)
					)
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
			pipe(
				openLogs($.model),
				Option.map(Struct.get('id')),
				Option.map(id =>
					Subscription.make('logs', id, target =>
						observeRead(
							DeployReads.useSync(reads => reads.logs(target)),
							result => logsFrame(target, result)
						)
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
				...(!message.admin && {dialog: Option.none(), failure: Option.none(), requested: [], restart: Option.none()})
			}),
		AlertsAvailable: ($, message) => $.evolve({canAskAlerts: message.canAsk}),
		AppHistory: ($, message) => {
			if (!Option.contains($.model.effectiveApp, message.id)) return $.model
			return $.evolve({appHistory: message.result})
		},
		AskAlerts: $ => ($.model.canAskAlerts ? $.run(Command.asNoop(AskForAlerts.make({}))) : $.model),
		AskRestart: ($, message) => {
			if (!canManage($.model, $.props.now) || Option.isSome($.model.executing)) return $.model
			return $.evolve({restart: Option.some({id: message.id})})
		},
		Back: $ =>
			$.run(
				navigation.issue(
					'back',
					$.model.route,
					listRoute($.model.route, {missing: missingApp($.model.route, $.model.inventory)})
				)
			),
		CancelRestart: $ => $.evolve({restart: Option.none()}),
		// A sheet always closes, even while its Expose is in flight: the operation goes on, and a failure is said over the page.
		ClosedDialog: $ => {
			if (Option.isNone($.model.dialog)) return $.model
			return $.evolve({closed: $.model.dialog, dialog: Option.none()})
		},
		ClosedFailure: $ => $.evolve({failure: Option.none()}),
		Expanded: ($, message) => $.evolve({expanded: Record.set($.model.expanded, message.group, message.open)}),
		Expose: $ => {
			const dialog = Option.getOrUndefined($.model.dialog)
			if (
				!canExpose($.model, $.props.now) ||
				Option.isSome($.model.executing) ||
				Predicate.isUndefined(dialog) ||
				!Dialog.isAnyOf(['Expose'])(dialog)
			) {
				return $.model
			}
			const input = Option.getOrUndefined(exposureInput(dialog))
			if (Predicate.isUndefined(input)) return $.model
			const operation = Operation.cases.Expose.make({input})
			return $.evolve({executing: Option.some(operation)}).run(execute(operation, Option.none()))
		},
		ExposureKind: ($, message) =>
			$.evolve({
				dialog: Option.map($.model.dialog, dialog => {
					if (Dialog.isAnyOf(['Expose'])(dialog)) return {...dialog, kind: message.kind}
					return dialog
				})
			}),
		ImplicitDetailVisibility: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, $.model.inventory, {implicitDetailVisible: message.visible})),
		Inventory: ($, message) => $.evolve(refreshedInventory($.model, message.result)),
		Logs: ($, message) => {
			const dialog = Option.getOrUndefined(openLogs($.model))
			if (dialog?.id !== message.id) return $.model
			return $.evolve({
				dialog: Option.some({
					...dialog,
					lines: Option.orElse(message.lines, () => dialog.lines),
					problem: message.problem
				})
			})
		},
		Metrics: ($, message) => {
			if (message.range !== rangeOf($.model.route)) return $.model
			return $.evolve({metrics: message.result})
		},
		OpenedExposure: ($, message) => {
			if (!canExpose($.model, $.props.now) || Option.isSome($.model.executing)) return $.model
			return $.evolve({dialog: Option.some(Dialog.cases.Expose.make({kind: 'tailnet', port: message.port}))})
		},
		// Logs open while a Restart is in flight too: that is when they are read.
		OpenedLogs: ($, message) => {
			if (!$.model.admin) return $.model
			return $.evolve({
				dialog: Option.some(
					Dialog.cases.Logs.make({id: message.id, lines: Option.none(), name: message.name, problem: Option.none()})
				)
			})
		},
		OpenedUrl: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
		// Only the Expose sheet closes when its operation lands; logs opened meanwhile stay.
		OperationDone: ($, message) => {
			const exposed =
				Operation.isAnyOf(['Expose'])(message.operation) && Option.exists($.model.dialog, Dialog.isAnyOf(['Expose']))
			const write = Number.increment($.model.writes.count)
			const done = $.evolve({
				...(exposed && {closed: $.model.dialog, dialog: Option.none()}),
				executing: Option.none(),
				requested: Option.match(message.requested, {
					onNone: () => $.model.requested,
					onSome: request => acknowledge($.model.requested, request, write)
				}),
				writes: {count: write, feedback: 'success'}
			})
			return Option.isSome(message.requested) ? done.run(Settle.make({write})) : done
		},
		// The sheet the operation came from stays as it was, so the port and reach chosen survive the failure.
		OperationFailed: ($, message) =>
			$.evolve({
				executing: Option.none(),
				failure: Option.some(
					Failed.make({
						error: message.error,
						operation: message.operation,
						requested: message.requested,
						retry: message.retry
					})
				),
				writes: {count: Number.increment($.model.writes.count), feedback: 'error'}
			}),
		Range: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route) || Option.contains($.model.route.search.range, message.range)) {
				return $.model
			}
			return $.run(
				Command.asNoop(
					Router.patchSearch(
						DeployRoute,
						$.model.route,
						{range: Option.some(message.range)},
						{history: 'replace', scroll: false}
					)
				)
			)
		},
		Restart: ($, message) => {
			if (
				!Option.exists($.model.restart, asked => asked.id === message.id) ||
				!canManage($.model, $.props.now) ||
				Option.isSome($.model.executing)
			) {
				return $.evolve({restart: Option.none()})
			}
			return pipe(
				rowsOf($.model.inventory),
				Array.findFirst(candidate => candidate.item.id === message.id),
				Option.flatMap(found => ownerOf(found.item)),
				Option.match({
					onNone: () => $.evolve({restart: Option.none()}),
					onSome: id => {
						const operation = Operation.cases.Restart.make({id})
						return $.evolve({executing: Option.some(operation), restart: Option.none()}).run(
							execute(operation, Option.some(Requested.restart(message.id, id)))
						)
					}
				})
			)
		},
		RetryFailed: $ => {
			const failed = Option.getOrUndefined($.model.failure)
			if (
				Predicate.isUndefined(failed) ||
				!canRetry($.model, failed, $.props.now) ||
				Option.isSome($.model.executing)
			) {
				return $.evolve({failure: Option.none()})
			}
			return $.evolve({executing: Option.some(failed.operation), failure: Option.none()}).run(
				execute(failed.operation, failed.requested)
			)
		},
		Route: ($, message) => {
			const next = $.set({
				...$.model,
				...selectHistory($.model, message.route, $.model.inventory, {
					implicitDetailVisible: $.model.implicitDetailVisible
				}),
				dialog: Option.none(),
				held: heldOnRoute($.model, message.route),
				metrics: metricsOnRoute($.model, message.route),
				restart: Option.none(),
				route: message.route
			})
			if (!Option.contains(routeDepth(message.route), 0) || !isDetail($.model.route)) return next
			const fade = missingApp($.model.route, $.model.inventory) && missingSelectionMotion()
			if (fade === false || Predicate.isUndefined(fade)) return next
			return next.viewTransition([fade])
		},
		Select: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.run(
				navigation.issue('select', $.model.route, selectRoute($.model.route, message.id, rowsOf($.model.inventory)))
			)
		},
		Settled: ($, message) => $.evolve({requested: Array.filter($.model.requested, ack => ack.write !== message.write)}),
		ShowPage: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.run(
				Command.asNoop(
					Router.patchSearch(
						DeployRoute,
						$.model.route,
						{
							app: Option.none(),
							from: Option.none(),
							page: message.exposures ? Option.some('exposures' as const) : Option.none(),
							pane: Option.none()
						},
						{history: 'push', scroll: false}
					)
				)
			)
		}
	}
})

export type DeployScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const DeployApp = shellApp({
	every: '15 seconds',
	name: 'Deploy',
	props: Schema.Struct({route: DeployRoute}),
	screen: Screen,
	workspace: navigation.layer
})
