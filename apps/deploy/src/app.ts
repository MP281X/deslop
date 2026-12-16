import {Equal, Option, Predicate, Schema, Stream, pipe} from 'effect'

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

import {type AppId, ItemId} from '#inventory/contract.ts'
import {rowsOf} from '#inventory/screen.ts'
import {serviceNotifications} from '#push/screen.ts'

// A job returns to the service it opened from, anything else to the list.
const navigation = workspaceNavigation(DeployRoute, routeDepth, (previous, target) => {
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
		context: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		route: props.route,
		starts: AsyncResult.initial(),
		tracks: AsyncResult.initial()
	})
}).make({
	init: $ => ({
		appHistory: AsyncResult.initial(),
		context: AsyncResult.initial(),
		defaultApp: Option.none(),
		effectiveApp: Option.none(),
		expanded: Option.none(),
		implicitDetailVisible: false,
		inventory: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		processDays: AsyncResult.initial(),
		route: $.props.route,
		signOutAccount: Option.none(),
		starts: AsyncResult.initial(),
		tracks: AsyncResult.initial()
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
		expand: p.part((el, id: AppId) => el.on('click', Message.Expand({id}))),
		expanded: model.expanded,
		openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenedUrl({url}))),
		selection: selection(p, {
			back: Message.Back(),
			id: appOf(model.route),
			open: isDetail(model.route),
			select: id => Message.Select({id: ItemId.make(id)})
		}),
		signOutAccount: model.signOutAccount,
		tracks: model.tracks
	}),
	subscriptions: $ => [
		serviceNotifications,
		Option.getOrUndefined(
			pipe(
				$.model.expanded,
				Option.filter(() => DeployRoute.isAnyOf(['Home'])($.model.route) && Option.isNone($.model.route.search.page)),
				Option.map(id =>
					Subscription.make('tracks', id, app =>
						observeRead(
							DeployReads.useSync(reads => reads.app(app)),
							result => Message.Tracks({id: app, result})
						)
					)
				)
			)
		),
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
			Subscription.make(
				'metrics',
				observeRead(
					DeployReads.useSync(reads => reads.metrics),
					result => Message.Metrics({result})
				)
			),
		DeployRoute.isAnyOf(['Home'])($.model.route) &&
			Subscription.make(
				'starts',
				observeRead(
					DeployReads.useSync(reads => reads.starts),
					result => Message.Starts({result})
				)
			),
		// Ten days only while a detail is on screen.
		DeployRoute.isAnyOf(['Home'])($.model.route) &&
			($.model.implicitDetailVisible || isDetail($.model.route)) &&
			Subscription.make(
				'context',
				observeRead(
					DeployReads.useSync(reads => reads.context),
					result => Message.Context({result})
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
				Subscription.make('processDays', id, app =>
					observeRead(
						DeployReads.useSync(reads => reads.processDays(app)),
						result => Message.ProcessDays({id: app, result})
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
		Context: ($, message) => $.evolve({context: message.result}),
		Expand: ($, message) =>
			$.evolve({
				expanded: Option.liftPredicate(message.id, id => !Option.contains($.model.expanded, id)),
				tracks: AsyncResult.initial()
			}),
		ImplicitDetailVisibility: ($, message) =>
			$.evolve(selectHistory($.model, $.model.route, $.model.inventory, {implicitDetailVisible: message.visible})),
		Inventory: ($, message) =>
			$.evolve(
				selectHistory($.model, $.model.route, message.result, {implicitDetailVisible: $.model.implicitDetailVisible})
			),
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
		Starts: ($, message) => $.evolve({starts: message.result}),
		Tracks: ($, message) =>
			Option.contains($.model.expanded, message.id) ? $.evolve({tracks: message.result}) : $.model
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
