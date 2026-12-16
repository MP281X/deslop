import {Array, Equal, Option, Predicate, Record, Schema, Stream, Tuple, pipe} from 'effect'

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
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {listRoute, routeDepth, selectRoute} from './app-detail/screen.ts'
import {DeployReads, DeployRoute, appOf, isDetail} from './reads.ts'
import {Model, Message, missingApp, screenOf, selectHistory} from './workspace/screen.ts'

import {type Metric, inventoryHistory, nextSort, toggleCollapsed} from '#home/screen.ts'
import {type AppId, ItemId} from '#inventory/contract.ts'
import {rowsOf} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'
import {serviceNotifications} from '#push/screen.ts'

// A job returns to the service it opened from, anything else to the list.
const navigation = workspaceNavigation(DeployRoute, routeDepth, (previous, target) => {
	if (!isDetail(target)) return Option.contains(routeDepth(previous), 0)
	return Option.contains(routeDepth(previous), 1) && Equal.equals(appOf(previous), appOf(target))
})

function subscriptions(model: Model) {
	// Collapsing changes presentation only. The same read keeps its history across a fold or outage.
	const overviewApps =
		DeployRoute.isAnyOf(['Home'])(model.route) && Option.isNone(model.route.search.page)
			? pipe(
					rowsOf(model.inventory),
					Array.filter(
						row =>
							!Option.contains(row.item.scheduled, true) && row.item.kind !== 'port' && row.item.kind !== 'exposure'
					),
					Array.flatMap(row => Option.toArray(historyApp(row.item))),
					Array.dedupe
				)
			: Array.empty<AppId>()
	return [
		serviceNotifications,
		...Array.map(overviewApps, id =>
			Subscription.make(`tracks:${id}`, id, app =>
				observeRead(
					DeployReads.useSync(reads => reads.app(app)),
					result => Message.Tracks({id: app, result})
				)
			)
		),
		Router.subscription(DeployRoute, model.route, route => Message.Route({route})),
		Subscription.make(
			'detail-pane',
			observeDetailPane(visible => Message.ImplicitDetailVisibility({visible}))
		),
		DeployRoute.isAnyOf(['Home'])(model.route) &&
			Subscription.make(
				'inventory',
				observeRead(
					DeployReads.useSync(reads => reads.inventory),
					result => Message.Inventory({result})
				)
			),
		DeployRoute.isAnyOf(['Home'])(model.route) &&
			Subscription.make(
				'metrics',
				observeRead(
					DeployReads.useSync(reads => reads.metrics),
					result => Message.Metrics({result})
				)
			),
		DeployRoute.isAnyOf(['Home'])(model.route) &&
			Subscription.make(
				'starts',
				observeRead(
					DeployReads.useSync(reads => reads.starts),
					result => Message.Starts({result})
				)
			),
		DeployRoute.isAnyOf(['Home'])(model.route) &&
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
			Option.map(model.effectiveApp, id =>
				Subscription.make('app', id, app =>
					observeRead(
						DeployReads.useSync(reads => reads.app(app)),
						result => Message.AppHistory({id: app, result})
					)
				)
			)
		)
	]
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Deploy',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: DeployRoute}),
	restore: (model, props) => ({
		...model,
		...selectHistory(model, props.route, AsyncResult.initial(), {implicitDetailVisible: false}),
		context: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		route: props.route,
		starts: AsyncResult.initial(),
		tracks: {}
	})
}).make({
	init: $ => ({
		appHistory: AsyncResult.initial(),
		collapsed: [],
		context: AsyncResult.initial(),
		defaultApp: Option.none(),
		effectiveApp: Option.none(),
		implicitDetailVisible: false,
		inventory: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		processDays: AsyncResult.initial(),
		route: $.props.route,
		signOutAccount: Option.none(),
		sort: Option.none(),
		starts: AsyncResult.initial(),
		tracks: {}
	}),
	parts: (p, model) => ({
		...screenOf(model, p.props.now),
		choose: p.part((el, event: string, id: Parameters<ToolbarOptions['choose']>[2]) =>
			el.on(event, value => {
				const action = Option.getOrUndefined(id(value))
				if (Predicate.isUndefined(action)) return undefined
				if (action === 'resources' || action === 'exposures') {
					return Message.ShowPage({exposures: action === 'exposures'})
				}
				return undefined
			})
		),
		chosen: p.part(
			chooseRow<Message>({back: Message.Back(), open: id => Option.some(Message.Select({id: ItemId.make(id)}))})
		),
		collapsed: model.collapsed,
		openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenedUrl({url}))),
		order: p.part((el, event: string, metric: Metric) => el.on(event, Message.Sort({metric}))),
		selection: selection(p, {
			back: Message.Back(),
			id: appOf(model.route),
			open: isDetail(model.route),
			select: id => Message.Select({id: ItemId.make(id)})
		}),
		signOutAccount: model.signOutAccount,
		sort: model.sort,
		toggleCollapse: p.part((el, event: string, id: AppId) => el.on(event, Message.ToggleCollapse({id}))),
		// Exposures keeps only the selected app's subscription alive.
		track: (id: AppId) =>
			Option.contains(model.effectiveApp, id) ? Option.some(model.appHistory) : Option.fromUndefinedOr(model.tracks[id])
	}),
	subscriptions: $ => subscriptions($.model),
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
		Context: ($, message) => $.evolve({context: message.result}),
		ImplicitDetailVisibility: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, $.model.inventory, {implicitDetailVisible: message.visible})),
		Inventory: ($, message) => {
			const tracks = pipe(
				rowsOf(message.result),
				Array.flatMap(row => {
					if (row.item.kind !== 'service' && row.item.kind !== 'container') return []
					if (Option.contains(row.item.scheduled, true)) return []
					const id = itemOwner(row.item)
					const previous = Record.get($.model.tracks, id)
					return Option.toArray(
						Option.map(Option.isSome(historyApp(row.item)) ? previous : inventoryHistory(row.item, previous), result =>
							Tuple.make(id, result)
						)
					)
				}),
				Record.fromEntries
			)
			return $.evolve({
				...selectHistory($.model, $.model.route, message.result, {
					implicitDetailVisible: $.model.implicitDetailVisible
				}),
				tracks
			})
		},
		Metrics: ($, message) => $.evolve({metrics: message.result}),
		OpenedUrl: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
		ProcessDays: ($, message) => {
			if (!Option.contains($.model.effectiveApp, message.id)) return $.model
			return $.evolve({processDays: message.result})
		},
		Route: ($, message) => {
			const next = $.set({
				...$.model,
				...selectHistory($.model, message.route, $.model.inventory, {
					implicitDetailVisible: $.model.implicitDetailVisible
				}),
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
		},
		Sort: ($, message) => $.evolve({sort: nextSort($.model.sort, message.metric)}),
		Starts: ($, message) => $.evolve({starts: message.result}),
		ToggleCollapse: ($, message) => $.evolve({collapsed: toggleCollapsed($.model.collapsed, message.id)}),
		Tracks: ($, message) => $.evolve({tracks: {...$.model.tracks, [message.id]: message.result}})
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
