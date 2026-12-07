import {Array, Cause, Function, Option, Result, Schema, Stream, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import type {ToolbarOptions} from '@deslop/components/model'
import {missingSelectionMotion, selectionMotion} from '@deslop/components/navigation'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {OpenUrl, observeDetailPane, observeRead} from '@deslop/runtime/client/shell'
import {selection, workspaceNavigation} from '@deslop/runtime/client/workspace'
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
	screenOf,
	selectHistory
} from './workspace/screen.ts'

import {ReachInput} from '#exposures/contract.ts'
import {exposureInput} from '#exposures/screen.ts'
import {ItemId} from '#inventory/contract.ts'
import {ownerOf, rowsOf} from '#inventory/screen.ts'
import {workloadName} from '#inventory/shared.ts'
import {heldOnRoute, metricsOnRoute} from '#metrics/screen.ts'
import {serviceNotifications} from '#push/screen.ts'

// A job returns to the service it opened from, anything else to the list.
const navigation = workspaceNavigation(
	DeployRoute,
	route => Option.fromUndefinedOr(routeDepth(route)),
	(previous, target) => {
		if (selectedRange(previous) !== selectedRange(target)) return false
		if (!isDetail(target)) return routeDepth(previous) === 0
		return routeDepth(previous) === 1 && appOf(previous) === appOf(target)
	}
)

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Deploy',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: DeployRoute}),
	restore: (model, props) => ({
		...model,
		...selectHistory(model, props.route, model.inventory, {implicitDetailVisible: false}),
		dialog: Option.none(),
		executing: false,
		held: heldOnRoute(model, props.route),
		metrics: metricsOnRoute(model, props.route),
		process: Option.none(),
		requested: [],
		route: props.route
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
		metrics: AsyncResult.initial(),
		process: Option.none(),
		requested: [],
		route: $.props.route,
		signOutAccount: undefined
	}),
	parts: (p, model) => {
		const screen = screenOf(model, p.props.now)
		return {
			...screen,
			choose: p.part((el, event: string, id: Parameters<ToolbarOptions['choose']>[2], native?: true) =>
				el.on(event, value => {
					const action = Option.getOrUndefined(id(value))
					if (action === undefined) return undefined
					if (Schema.is(TimeFrame)(action)) return Message.Range({...(native && {native}), range: action})
					if (action === 'close') return Message.ClosedDialog()
					if (action === 'services') return Message.Services()
					if (action === 'tailnet' || action === 'public') return Message.ExposureKind({kind: action})
					const target = splitAction(action)

					const row = Option.getOrUndefined(Array.findFirst(screen.rows, candidate => candidate.item.id === target.id))
					if (row === undefined) return undefined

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
					return undefined
				})
			),
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			// Picks a process in the service's tree for the charts; picked again, the charts return to the whole service.
			focusProcess: p.part((el, event: string, track: string) =>
				el.on(event, Message.Process({track}), event === 'click' ? {preventDefault: 'always' as const} : undefined)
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
				el.on(event, Message.Expose(), event === 'submit' ? {preventDefault: 'always' as const} : undefined)
			)
		}
	},
	subscriptions: $ => [
		serviceNotifications,
		Router.subscription(DeployRoute, $.model.route, route => {
			if (!isDetail(route) || (isDetail($.model.route) && appOf(route) === appOf($.model.route))) {
				return Message.Route({motion: undefined, route})
			}
			return Message.Route({
				motion: Option.getOrUndefined(selectionMotion(Option.flatten(Option.fromUndefinedOr(appOf(route))))),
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
				Option.map(id =>
					Subscription.make('logs', id, target =>
						observeRead(
							DeployReads.useSync(reads => reads.logs(target)),
							result => {
								if (AsyncResult.isFailure(result)) {
									return Message.Logs({
										id: target,
										result: Option.some(
											Result.fail(
												Option.match(Array.head(Cause.prettyErrors(result.cause)), {
													onNone: Function.constant('The logs could not be read'),
													onSome: error => error.message
												})
											)
										)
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
				...(!message.admin && {dialog: Option.none(), requested: []})
			}),
		AppHistory: ($, message) => {
			if (!Option.contains($.model.effectiveApp, message.id)) return $.model
			return $.evolve({appHistory: message.result})
		},
		Back: $ =>
			$.run(
				navigation.issue(
					'back',
					$.model.route,
					listRoute($.model.route, {missing: missingApp($.model.route, $.model.inventory)})
				)
			),
		ClosedDialog: $ => {
			const dialog = Option.getOrUndefined($.model.dialog)
			if (dialog === undefined || ($.model.executing && Dialog.isAnyOf(['Expose'])(dialog))) return $.model
			return $.evolve({closed: $.model.dialog, dialog: Option.none()})
		},
		Expose: $ => {
			const dialog = Option.getOrUndefined($.model.dialog)
			if (!$.model.admin || $.model.executing || dialog === undefined || !Dialog.isAnyOf(['Expose'])(dialog)) {
				return $.model
			}
			const input = exposureInput(dialog)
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
		ImplicitDetailVisibility: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, $.model.inventory, {implicitDetailVisible: message.visible})),
		Inventory: ($, message) =>
			$.evolve(
				selectHistory($.model, $.model.route, message.result, {implicitDetailVisible: $.model.implicitDetailVisible})
			),
		Logs: ($, message) => {
			const dialog = Option.getOrUndefined(openLogs($.model))
			if (dialog?.id !== message.id) return $.model
			return $.evolve({dialog: Option.some({...dialog, result: message.result})})
		},
		Metrics: ($, message) => {
			if (message.range !== rangeOf($.model.route)) return $.model
			return $.evolve({metrics: message.result})
		},
		OpenedExposure: ($, message) => {
			if (!$.model.admin || $.model.executing) return $.model
			return $.evolve({dialog: Option.some(Dialog.cases.Expose.make({kind: message.kind, port: message.port}))})
		},
		OpenedLogs: ($, message) => {
			if (!$.model.admin || $.model.executing) return $.model
			return $.evolve({
				dialog: Option.some(Dialog.cases.Logs.make({id: message.id, name: message.name, result: Option.none()}))
			})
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
				requested: Option.match(message.requested, {
					onNone: () => $.model.requested,
					onSome: request => acknowledge($.model.requested, request, $.props.now)
				})
			}),
		OperationFailed: ($, message) =>
			$.evolve({dialog: Option.some(Dialog.cases.Failure.make({text: message.error})), executing: false}),
		Process: ($, message) =>
			$.evolve({process: Option.filter(Option.some(message.track), track => !Option.contains($.model.process, track))}),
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
				...selectHistory($.model, message.route, $.model.inventory, {
					implicitDetailVisible: $.model.implicitDetailVisible
				}),
				dialog: Option.none(),
				held: heldOnRoute($.model, message.route),
				metrics: metricsOnRoute($.model, message.route),
				process: Option.filter($.model.process, () => appOf(message.route) === appOf($.model.route)),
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
			// Picking the service again returns its charts from a picked process to the whole service.
			return $.evolve({...(message.native && {interactiveHistory: true}), process: Option.none()}).run(
				navigation.issue('select', $.model.route, selectRoute($.model.route, message.id, rowsOf($.model.inventory)))
			)
		},
		Services: $ => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			// The inventory opens over the home, so Back returns to the home as it was; asked again, it closes.
			if ($.model.route.search.pane === 'apps') {
				return $.run(navigation.issue('back', $.model.route, listRoute($.model.route, {missing: true})))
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
