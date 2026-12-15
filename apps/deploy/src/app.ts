import {Equal, Option, Predicate, Schema, Stream} from 'effect'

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

import {listRoute, routeDepth, selectRoute} from './app-detail/screen.ts'
import {DeployReads, DeployRoute, appOf, isDetail, rangeOf, selectedRange} from './reads.ts'
import {Model, Message, missingApp, screenOf, selectHistory} from './workspace/screen.ts'

import {ItemId} from '#inventory/contract.ts'
import {rowsOf} from '#inventory/screen.ts'
import {heldOnRoute, metricsOnRoute} from '#metrics/screen.ts'
import {serviceNotifications} from '#push/screen.ts'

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
		held: Option.none(),
		metrics: AsyncResult.initial(),
		route: props.route
	})
}).make({
	init: $ => ({
		appHistory: AsyncResult.initial(),
		defaultApp: Option.none(),
		effectiveApp: Option.none(),
		held: Option.none(),
		implicitDetailVisible: false,
		inventory: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		route: $.props.route,
		signOutAccount: Option.none()
	}),
	parts: (p, model) => ({
		...screenOf(model, p.props.now),
		choose: p.part((el, event: string, id: Parameters<ToolbarOptions['choose']>[2]) =>
			el.on(event, value => {
				const action = Option.getOrUndefined(id(value))
				if (Predicate.isUndefined(action)) return undefined
				if (Schema.is(TimeFrame)(action)) return Message.Range({range: action})
				if (action === 'resources' || action === 'exposures') {
					return Message.ShowPage({exposures: action === 'exposures'})
				}
				return undefined
			})
		),
		chosen: p.part(
			chooseRow<Message>({back: Message.Back(), open: id => Option.some(Message.Select({id: ItemId.make(id)}))})
		),
		openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenedUrl({url}))),
		selection: selection(p, {
			back: Message.Back(),
			id: appOf(model.route),
			open: isDetail(model.route),
			select: id => Message.Select({id: ItemId.make(id)})
		}),
		signOutAccount: model.signOutAccount
	}),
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
							Message.Account({signOutAccount: signOutAccount({account: result, saved: reads.savedSignOut()})})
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
		)
	],
	update: {
		Account: ($, message) => $.evolve({signOutAccount: message.signOutAccount}),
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
		ImplicitDetailVisibility: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, $.model.inventory, {implicitDetailVisible: message.visible})),
		Inventory: ($, message) =>
			$.evolve(
				selectHistory($.model, $.model.route, message.result, {implicitDetailVisible: $.model.implicitDetailVisible})
			),
		Metrics: ($, message) => {
			if (message.range !== rangeOf($.model.route)) return $.model
			return $.evolve({metrics: message.result})
		},
		OpenedUrl: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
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
		Route: ($, message) => {
			const next = $.set({
				...$.model,
				...selectHistory($.model, message.route, $.model.inventory, {
					implicitDetailVisible: $.model.implicitDetailVisible
				}),
				held: heldOnRoute($.model, message.route),
				metrics: metricsOnRoute($.model, message.route),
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
