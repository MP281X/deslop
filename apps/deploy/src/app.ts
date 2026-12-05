import {Array, Boolean, Cause, Function, Option, Predicate, Result, Schema, Stream, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'
import type {Mount} from 'effect/ui'

import type {ToolbarOptions} from '@deslop/components/model'
import {missingSelectionMotion, selectionMotion} from '@deslop/components/navigation'
import {
	OpenUrl,
	observeDetailPane,
	observeRead,
	selection,
	shellApp,
	workspaceNavigation
} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {freePorts, listRoute, reachRequest, routeDepth, selectRoute, splitAction} from './app-detail/screen.ts'
import {DeployReads, DeployRoute, Operation, appOf, isDetail, rangeOf, selectedRange} from './reads.ts'
import {
	Dialog,
	Model,
	Message,
	acknowledge,
	execute,
	missingApp,
	openLogs,
	operationError,
	screenOf,
	selectHistory,
	tailApp
} from './workspace/screen.ts'

import {ReachInput} from '#exposures/contract.ts'
import {exposureInput, refusal, retried} from '#exposures/screen.ts'
import {ItemId} from '#inventory/contract.ts'
import {ownerOf, rowsOf, runJob} from '#inventory/screen.ts'
import {workloadName} from '#inventory/shared.ts'
import {heldOnRoute, metricsOnRoute} from '#metrics/screen.ts'
import {serviceNotifications} from '#push/screen.ts'

// A job or a process's history returns to the service it opened from, anything else to the list.
const navigation = workspaceNavigation(DeployRoute, routeDepth, (previous, target) => {
	if (selectedRange(previous) !== selectedRange(target)) return false
	if (!isDetail(target)) return routeDepth(previous) === 0
	return routeDepth(previous) === 1 && appOf(previous) === appOf(target)
})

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
		held: heldOnRoute(model, props.route),
		logPane: false,
		metrics: metricsOnRoute(model, props.route),
		requested: [],
		route: props.route,
		tail: Option.none()
	})
}).make({
	init: $ => ({
		admin: false,
		appHistory: AsyncResult.initial(),
		closed: Option.none(),
		defaultApp: Option.none(),
		dialog: Option.none(),
		effectiveApp: Option.none(),
		executing: false,
		held: undefined,
		implicitDetailVisible: false,
		inventory: AsyncResult.initial(),
		logPane: false,
		metrics: AsyncResult.initial(),
		refused: Option.none(),
		requested: [],
		route: $.props.route,
		signOutAccount: undefined,
		tail: Option.none()
	}),
	parts: (p, model) => {
		const screen = screenOf(model, p.props.now)
		return {
			...screen,
			choose: p.part((el, event: string, id: Parameters<ToolbarOptions['choose']>[2], native?: true) =>
				el.on(event, value => {
					const action = id(value)
					if (action === undefined) return undefined
					if (Schema.is(TimeFrame)(action)) return Message.Range({...(native && {native}), range: action})
					if (action === 'close') return Message.ClosedDialog()
					if (action === 'services') return Message.Services()
					if (action === 'tailnet' || action === 'public') return Message.ExposureKind({kind: action})
					const target = splitAction(action)

					const row = Option.getOrUndefined(Array.findFirst(screen.rows, candidate => candidate.item.id === target.id))
					if (row === undefined) return undefined

					if (target.action === 'run') {
						return Message.Operation({operation: runJob(row.item), requested: {id: row.item.id, text: 'Run requested'}})
					}
					const request = Option.getOrUndefined(reachRequest(target.action, row, freePorts(screen.rows)))
					if (request !== undefined) return Message.OpenedExposure(request)
					const app = Option.getOrUndefined(ownerOf(row.item))
					if (app === undefined) return undefined
					if (target.action === 'logs') return Message.OpenedLogs({id: app, name: workloadName(row.item)})
					if (target.action === 'restart') {
						return Message.Operation({
							operation: Operation.cases.Restart.make({id: app}),
							requested: {id: row.item.id, text: 'Restart requested'}
						})
					}
					if (target.action === 'stop') return Message.OpenedStop({id: app, name: workloadName(row.item)})
					return undefined
				})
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
			selectNative: p.part((el, event: string, id: string) =>
				el.on(event, Message.Select({id: ItemId.make(id), native: true}))
			),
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
			),
			watchLogPane: p.part((el, mount: Mount.Issued<typeof Message.Type, never, unknown, never>) => el.onMount(mount))
		}
	},
	subscriptions: $ => [
		serviceNotifications,
		Router.subscription(DeployRoute, $.model.route, route => {
			if (!isDetail(route) || (isDetail($.model.route) && appOf(route) === appOf($.model.route))) {
				return Message.Route({motion: undefined, route})
			}
			return Message.Route({motion: selectionMotion(appOf(route)), route})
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
						observeRead(reads.account, result => {
							const account = AsyncResult.value(result)
							return Message.Account({
								admin: Option.exists(account, viewer => viewer.admin),
								signOutAccount:
									Option.getOrUndefined(Option.filter(account, viewer => viewer.signOut))?.name ??
									(reads.savedSignOut() || undefined)
							})
						})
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
				Option.map(dialog => dialog.id),
				Option.orElse(() => tailApp($.model)),
				Option.map(id =>
					Subscription.make('logs', id, target =>
						observeRead(
							DeployReads.useSync(reads => reads.logs(target)),
							result => {
								if (AsyncResult.isFailure(result)) {
									return Message.Logs({
										id: target,
										result: Option.some(Result.fail(operationError(Cause.squash(result.cause))))
									})
								}
								return Message.Logs({id: target, result: Option.map(AsyncResult.value(result), Result.succeed)})
							}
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
				...(!message.admin && {dialog: Option.none(), requested: [], tail: Option.none()})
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
			return $.evolve({closed: $.model.dialog, dialog: Option.none()})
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
		LogPane: ($, message) => $.evolve({logPane: message.visible, ...(!message.visible && {tail: Option.none()})}),
		Logs: ($, message) => {
			const dialog = Option.getOrUndefined(openLogs($.model))
			if (dialog?.id === message.id) return $.evolve({dialog: Option.some({...dialog, result: message.result})})
			if (!Option.contains(tailApp($.model), message.id)) return $.model
			return $.evolve({tail: Option.some({id: message.id, result: message.result})})
		},
		Metrics: ($, message) => {
			if (message.range !== rangeOf($.model.route)) return $.model
			return $.evolve({metrics: message.result})
		},
		OpenedExposure: ($, message) => {
			if (!$.model.admin || $.model.executing) return $.model
			return $.evolve({
				dialog: Option.some(
					Dialog.cases.Expose.make({
						hostname: retried($.model.refused, message.port),
						kind: message.kind,
						port: message.port
					})
				)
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
				closed: $.model.dialog,
				dialog: Option.none(),
				executing: false,
				refused: Option.none(),
				requested: Option.match(message.requested, {
					onNone: () => $.model.requested,
					onSome: request => acknowledge($.model.requested, request, $.props.now)
				})
			}),
		OperationFailed: ($, message) =>
			$.evolve({
				dialog: Option.some(Dialog.cases.Failure.make({text: message.error})),
				executing: false,
				refused: pipe($.model.dialog, Option.filter(Dialog.isAnyOf(['Expose'])), Option.map(refusal))
			}),
		Range: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route) || $.model.route.search.range === message.range) return $.model
			return $.evolve({...(message.native && {interactiveHistory: true})}).run(
				Command.asNoop(
					Router.patchSearch(DeployRoute, $.model.route, {range: message.range}, {history: 'replace', scroll: false})
				)
			)
		},
		Route: ($, message) => {
			const next = $.set({
				...$.model,
				...selectHistory($.model, message.route, $.model.inventory, $.model.implicitDetailVisible),
				dialog: Option.none(),
				held: heldOnRoute($.model, message.route),
				metrics: metricsOnRoute($.model, message.route),
				route: message.route
			})
			if (message.motion !== undefined) return next.viewTransition([message.motion])
			if (routeDepth(message.route) !== 0 || !isDetail($.model.route)) return next
			const fade = missingApp($.model.route, $.model.inventory) && missingSelectionMotion()
			if (fade === false || fade === undefined) return next
			return next.viewTransition([fade])
		},
		Select: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.evolve({...(message.native && {interactiveHistory: true})}).run(
				navigation.issue('select', $.model.route, selectRoute($.model.route, message.id, rowsOf($.model.inventory)))
			)
		},
		Services: $ => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			// The inventory opens over the home, so Back returns to the home as it was; asked again, it closes.
			if ($.model.route.search.pane === 'apps') {
				return $.run(navigation.issue('back', $.model.route, listRoute($.model.route, true)))
			}
			return $.run(
				Command.asNoop(Router.patchSearch(DeployRoute, $.model.route, {pane: 'apps'}, {history: 'push', scroll: false}))
			)
		}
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
