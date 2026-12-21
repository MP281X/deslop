import {Array, Predicate, Layer, Option, Record, Schema, Stream, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
import {missingSelectionMotion} from '@deslop/components/navigation'
import {Range} from '@deslop/components/range'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {OpenUrl, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {DeployReads, DeployRoute, Page, RANGE, appOf, rangeOf} from './reads.ts'
import {Model, Message, heldAfter, missingApp, screenOf, selectHistory} from './workspace/screen.ts'

import type {Metric} from '#home/screen.ts'
import {inventoryHistory, nextSort, toggleRoot} from '#home/screen.ts'
import type {ItemId, AppId} from '#inventory/contract.ts'
import {rowsOf} from '#inventory/screen.ts'
import {historyApp, itemOwner} from '#inventory/shared.ts'

function subscriptions(model: Model) {
	return [
		Router.subscription(DeployRoute, model.route, route => Message.Route({route})),
		DeployRoute.isAnyOf(['Home'])(model.route) &&
			Option.exists(AsyncResult.value(model.inventory), watch => Option.isSome(watch.scopeOrigin)) &&
			Subscription.make('failures', rangeOf(model.route), range =>
				observeRead(
					DeployReads.useSync(reads => reads.failures(range)),
					result => {
						const empty = AsyncResult.isFailure(result) ? Option.none() : Option.some([])
						return Message.Failures({counts: AsyncResult.isSuccess(result) ? result.value : empty, range})
					}
				)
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
			Subscription.make('metrics', rangeOf(model.route), range =>
				observeRead(
					DeployReads.useSync(reads => reads.metrics(range)),
					result => Message.Metrics({range, result})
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
		...selectHistory(model, props.route, AsyncResult.initial()),
		awaitRanking: Option.isNone(appOf(props.route)),
		context: AsyncResult.initial(),
		failures: Option.some([]),
		metrics: AsyncResult.initial(),
		route: props.route,
		starts: AsyncResult.initial(),
		tracks: {}
	})
}).make({
	init: $ => ({
		appHistory: AsyncResult.initial(),
		awaitRanking: Option.isNone(appOf($.props.route)),
		context: AsyncResult.initial(),
		effectiveApp: Option.none(),
		expanded: [],
		failures: Option.some([]),
		held: [],
		inventory: AsyncResult.initial(),
		jumpKey: false,
		metrics: AsyncResult.initial(),
		processDays: AsyncResult.initial(),
		query: '',
		route: $.props.route,
		signedIn: Option.none(),
		sort: Option.none(),
		starts: AsyncResult.initial(),
		tracks: {}
	}),
	parts: (p, model) => {
		const screen = screenOf(model, p.props.now)
		return {
			...screen,

			choose: p.part(chooseToolbar(Page, () => Message.ShowPage())),
			expandApp: p.part((el, event: string, id: ItemId) =>
				el.on(
					event,
					Message.ExpandApp({
						held: heldAfter(
							model.held,
							Array.map(screen.usage, entry => entry.app.id),
							screen.id,
							id
						),
						id
					})
				)
			),
			expanded: model.expanded,
			// This field only jumps. A retained query would sit over the range switch after a jump.
			jumpField: p.part(el => el.on('focusout', Message.CloseJump())),
			jumpKey: model.jumpKey ? 'jump' : 'find',
			openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenedUrl({url}))),
			order: p.part((el, event: string, metric: Metric) => el.on(event, Message.Sort({metric}))),
			// Another span from the iPhone's segmented switch: every chart and figure reads it.
			pickRange: p.part(chooseToolbar(Range, choice => Message.PickRange({range: choice.id}))),
			// Another span from a web segment's press.
			pickSpan: p.part((el, event: string, range: Range) => el.on(event, Message.PickRange({range}))),
			selection: {back: p.part((el, event: string) => el.on(event, Message.ShowPage()))},
			signedIn: model.signedIn,
			sort: model.sort,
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
		CloseJump: $ => $.evolve({jumpKey: !$.model.jumpKey}),
		Context: ($, message) => $.evolve({context: message.result}),
		ExpandApp: ($, message) => {
			const route = $.model.route
			if (!DeployRoute.isAnyOf(['Home'])(route)) return $.model
			return $.evolve({held: message.held}).run(
				Command.asNoop(
					Router.patchSearch(
						DeployRoute,
						route,
						{app: Option.liftPredicate(message.id, id => !Option.contains(route.search.app, id))},
						{history: 'replace', scroll: false}
					)
				)
			)
		},
		Failures: ($, message) =>
			message.range === rangeOf($.model.route) ? $.evolve({failures: message.counts}) : $.model,
		Inventory: ($, message) => {
			const tracks = pipe(
				rowsOf(message.result),
				Array.flatMap(row => {
					if (row.item.kind !== 'service' && row.item.kind !== 'container') return []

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
			const selection = selectHistory($.model, $.model.route, message.result)
			// A direct link has no disclosure press to capture the initial order.
			const held =
				Option.isSome(appOf($.model.route)) && Array.isReadonlyArrayEmpty($.model.held)
					? Array.map(rowsOf(message.result), row => row.item.id)
					: $.model.held
			// A second scan releases the list even when the history stream is stalled.
			const awaitRanking = $.model.awaitRanking && !AsyncResult.isSuccess($.model.inventory)
			return $.evolve({...selection, awaitRanking, held, tracks})
		},
		// An answer over another span than the one chosen never stands under its name.
		Metrics: ($, message) =>
			message.range === rangeOf($.model.route)
				? $.evolve({
						awaitRanking: $.model.awaitRanking && AsyncResult.isInitial(message.result),
						metrics: message.result
					})
				: $.model,
		OpenedUrl: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
		PickRange: ($, message) => {
			if (!DeployRoute.isAnyOf(['Home'])($.model.route)) return $.model
			return $.run(
				Command.asNoop(
					Router.patchSearch(
						DeployRoute,
						$.model.route,
						{range: Option.liftPredicate(message.range, range => range !== RANGE)},
						{history: 'replace', scroll: false}
					)
				)
			)
		},
		ProcessDays: ($, message) => {
			if (!Option.contains($.model.effectiveApp, message.id)) return $.model
			return $.evolve({processDays: message.result})
		},
		Route: ($, message) => {
			const next = $.evolve({
				...selectHistory($.model, message.route, $.model.inventory),
				...(rangeOf($.model.route) !== rangeOf(message.route) && {
					failures: Option.some([]),
					metrics: AsyncResult.initial()
				}),
				...(Option.isNone(appOf(message.route)) && {held: []}),
				route: message.route
			})
			if (Option.isSome(appOf(message.route)) || !missingApp($.model.route, $.model.inventory)) return next
			const fade = missingSelectionMotion()
			return Predicate.isUndefined(fade) ? next : next.viewTransition([fade])
		},
		ShowPage: $ => $.run(Command.asNoop(Router.Replace.make({route: DeployRoute.Home({search: {}})}))),
		Sort: ($, message) => $.evolve({sort: nextSort($.model.sort, message.metric)}),
		Starts: ($, message) => $.evolve({starts: message.result}),
		ToggleRoot: ($, message) => $.evolve({expanded: toggleRoot($.model.expanded, message.key)})
	}
})

export type DeployScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

export const DeployApp = shellApp({
	every: '15 seconds',
	name: 'Deploy',
	props: Schema.Struct({route: DeployRoute}),
	screen: Screen,
	workspace: Layer.empty
})
