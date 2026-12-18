import {Array, Equal, Option, Predicate, Record, Schema, Stream, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow, chooseToolbar, searchEdit} from '@deslop/components/model'
import {missingSelectionMotion} from '@deslop/components/navigation'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {OpenUrl, observeDetailPane, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {selection, workspaceNavigation} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {listRoute, routeDepth, selectRoute} from './app-detail/screen.ts'
import {DeployReads, DeployRoute, Page, appOf, isDetail} from './reads.ts'
import {HOME, Model, Message, missingApp, pageOf, pageSearch, screenOf, selectHistory} from './workspace/screen.ts'

import {type Metric, SortChoice, TimelineMetric, inventoryHistory, nextSort, sortBy, toggleRoot} from '#home/screen.ts'
import {type AppId, ItemId} from '#inventory/contract.ts'
import {rowsOf, workloadPage} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'

// A job returns to the service it opened from, anything else to the list.
const navigation = workspaceNavigation(DeployRoute, routeDepth, (previous, target) => {
	if (!isDetail(target)) return Option.contains(routeDepth(previous), 0)
	return Option.contains(routeDepth(previous), 1) && Equal.equals(appOf(previous), appOf(target))
})

function subscriptions(model: Model) {
	// Collapsing changes presentation only. The same read keeps its history across a fold or outage.
	const overviewApps =
		DeployRoute.isAnyOf(['Home'])(model.route) && pageOf(model.route) === 'apps'
			? pipe(
					rowsOf(model.inventory),
					Array.filter(
						row => workloadPage(row.item) === 'apps' && row.item.kind !== 'port' && row.item.kind !== 'exposure'
					),
					Array.flatMap(row => Option.toArray(historyApp(row.item))),
					Array.dedupe
				)
			: Array.empty<AppId>()
	return [
		Router.subscription(DeployRoute, model.route, route => Message.Route({route})),
		...Array.map(overviewApps, id =>
			Subscription.make(`tracks:${id}`, id, app =>
				observeRead(
					DeployReads.useSync(reads => reads.app(app)),
					result => Message.Tracks({id: app, result})
				)
			)
		),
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
							Message.Account({signedIn: signedIn({account: AsyncResult.value(result), saved: reads.savedSignOut()})})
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
		context: AsyncResult.initial(),
		defaultApp: Option.none(),
		effectiveApp: Option.none(),
		expanded: [],
		held: [],
		implicitDetailVisible: false,
		inventory: AsyncResult.initial(),
		lookOpen: false,
		metrics: AsyncResult.initial(),
		processDays: AsyncResult.initial(),
		query: '',
		route: $.props.route,
		signedIn: Option.none(),
		sort: Option.none(),
		starts: AsyncResult.initial(),
		tracks: {},
		usage: 'cpu'
	}),
	parts: (p, model) => {
		const screen = screenOf(model, p.props.now)
		return {
			...screen,
			choose: p.part(chooseToolbar(Page, choice => Message.ShowPage({page: choice.id}))),
			chosen: p.part(
				chooseRow<Message>({back: Message.Back(), open: id => Option.some(Message.Select({id: ItemId.make(id)}))})
			),
			// An app on the home opens or closes its processes, holding the ranking it was pressed in.
			expandApp: p.part((el, event: string, id: string) =>
				el.on(
					event,
					Message.ExpandApp({
						holding: Array.some(screen.usage, entry => Array.contains(model.expanded, itemOwner(entry.app.item))),
						key: id,
						order: Array.map(screen.usage, entry => entry.app.id)
					})
				)
			),
			expanded: model.expanded,
			openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenedUrl({url}))),
			order: p.part((el, event: string, metric: Metric) => el.on(event, Message.Sort({metric}))),
			// The home's CPU · RAM · Disk: a web segment's press, or the iPhone's segmented choice.
			pickUsage: p.part((el, event: string, metric: TimelineMetric) => el.on(event, Message.PickUsage({metric}))),
			pickUsageChoice: p.part(chooseToolbar(TimelineMetric, choice => Message.PickUsage({metric: choice.id}))),
			// The bar's search: each edit's text, as Swift sends it.
			search: p.part(searchEdit(value => Message.SearchText({value}))),
			selection: selection(p, {
				back: Message.Back(),
				id: appOf(model.route),
				open: isDetail(model.route),
				select: id => Message.Select({id: ItemId.make(id)})
			}),
			showPage: p.part((el, event: string, page: Page) => el.on(event, Message.ShowPage({page}))),
			signedIn: model.signedIn,
			sort: model.sort,
			sortBy: p.part(chooseToolbar(SortChoice, choice => Message.SortBy({choice: choice.id}))),
			toggleLook: p.part((el, event: string) => el.on(event, Message.ToggleLook())),
			toggleRoot: p.part((el, event: string, id: string) => el.on(event, Message.ToggleRoot({key: id}))),
			// Exposures keeps only the selected app's subscription alive.
			track: (id: AppId) =>
				Option.contains(model.effectiveApp, id)
					? Option.some(model.appHistory)
					: Option.fromUndefinedOr(model.tracks[id])
		}
	},
	subscriptions: $ => subscriptions($.model),
	update: {
		Account: ($, message) => $.evolve({signedIn: message.signedIn}),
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
		ExpandApp: ($, message) =>
			$.evolve({
				expanded: toggleRoot($.model.expanded, message.key),
				held: message.holding ? $.model.held : message.order
			}),
		ImplicitDetailVisibility: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, $.model.inventory, {implicitDetailVisible: message.visible})),
		Inventory: ($, message) => {
			const tracks = pipe(
				rowsOf(message.result),
				Array.flatMap(row => {
					if (row.item.kind !== 'service' && row.item.kind !== 'container') return []
					if (workloadPage(row.item) !== 'apps') return []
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
		// Another metric re-ranks the apps at once, as the person asked; the processes open under the old ranking close with it.
		PickUsage: ($, message) => $.evolve({expanded: [], held: [], usage: message.metric}),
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
		SearchText: ($, message) => $.evolve({query: message.value}),
		Select: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.run(
				navigation.issue('select', $.model.route, selectRoute($.model.route, message.id, rowsOf($.model.inventory)))
			)
		},
		// A page switch keeps the search; the mark's Home starts over without one.
		ShowPage: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.evolve({query: message.page === HOME ? '' : $.model.query}).run(
				Command.asNoop(
					Router.patchSearch(
						DeployRoute,
						$.model.route,
						{app: Option.none(), from: Option.none(), page: pageSearch(message.page), pane: Option.none()},
						{history: 'push', scroll: false}
					)
				)
			)
		},
		Sort: ($, message) => $.evolve({sort: nextSort($.model.sort, message.metric)}),
		SortBy: ($, message) => $.evolve({sort: sortBy($.model.sort, message.choice)}),
		Starts: ($, message) => $.evolve({starts: message.result}),
		ToggleLook: $ => $.evolve({lookOpen: !$.model.lookOpen}),
		ToggleRoot: ($, message) => $.evolve({expanded: toggleRoot($.model.expanded, message.key)}),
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
