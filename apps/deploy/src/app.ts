import {Effect, Option, Predicate, Schema, Stream, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import {missingSelectionMotion} from '@deslop/components/navigation'
import type {RouteIntent} from '@deslop/components/navigation'
import {Range} from '@deslop/components/range'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {OpenUrl, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {DeployReads, DeployRoute, RANGE, appOf, navigation, rangeOf} from './reads.ts'
import {Model, Message, missingApp, screenOf} from './workspace/screen.ts'

import {ItemId} from '#inventory/contract.ts'
import {openedOn} from '#overview/screen.ts'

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
			)
	]
}

class CopyError extends Schema.TaggedError<CopyError, {readonly brand: unique symbol}>()('CopyError', {
	cause: Schema.Option(Schema.Defect()),
	message: Schema.String
}) {}

const CopyAddress = Command.make('CopyAddress', {args: {url: Schema.String}}, address =>
	Effect.ignore(
		Effect.tryPromise({
			catch: cause => CopyError.make({cause: Option.some(cause), message: 'The clipboard refused the address'}),
			try: () => navigator.clipboard.writeText(address.url)
		}),
		{log: 'Warn', message: 'The address could not be copied'}
	)
)

// Another item or span in the address, with no jump in the scroll. An item opened from the list is a step in the history; one opened from another item takes its place.
function patchHome(
	intent: RouteIntent,
	route: DeployRoute,
	search: Partial<Extract<DeployRoute, {readonly _tag: 'Home'}>['search']>
) {
	const now = DeployRoute.isAnyOf(['Home'])(route) ? route.search : {}
	return navigation.issue(intent, route, DeployRoute.Home({search: {...now, ...search}}))
}

const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Deploy',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: DeployRoute}),
	restore: (model, props) => ({
		...model,
		failures: Option.some([]),
		inventory: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		opened: Option.none(),
		route: props.route,
		settled: false,
		starts: AsyncResult.initial()
	})
}).make({
	init: $ => ({
		failures: Option.some([]),
		inventory: AsyncResult.initial(),
		metrics: AsyncResult.initial(),
		opened: Option.none(),
		route: $.props.route,
		settled: false,
		signedIn: Option.none(),
		starts: AsyncResult.initial()
	}),
	parts: (p, model) => ({
		...screenOf(model, p.props.now),
		// A tap on a row or a stop of the sidebar: an address opens outside the app, anything else is the item to show.
		chosen: p.part(
			chooseRow<Message>({
				open: id =>
					Option.some(
						URL.canParse(id) && String.includes(id, '://')
							? Message.OpenedUrl({url: id})
							: Message.Show({id: ItemId.make(id)})
					)
			})
		),
		// What a web row's menu asks beyond its links: its address, copied.
		copyAddress: p.part(chooseToolbar(Schema.String, act => Message.CopyAddress({url: act.id}))),
		openItem: p.part((el, event: string, id: ItemId) => el.on(event, Message.Show({id}))),
		// Another span from the iPhone's segmented switch: every chart and figure reads it.
		pickRange: p.part(chooseToolbar(Range, choice => Message.PickRange({range: choice.id}))),
		// Another span from a web segment's press.
		pickSpan: p.part((el, event: string, range: Range) => el.on(event, Message.PickRange({range}))),
		// An act of a row, such as an address of its app to open.
		rowAct: p.part(chooseToolbar(Schema.String, act => Message.OpenedUrl({url: act.id}))),
		selection: {back: p.part((el, event: string) => el.on(event, Message.ShowPage()))},
		signedIn: model.signedIn
	}),
	subscriptions: $ => subscriptions($.model),
	update: {
		Account: ($, message) => $.evolve({signedIn: message.signedIn}),
		// The write starts inside the press, which the browser asks for; a refusal leaves the clipboard as it was.
		CopyAddress: ($, message) => $.run(Command.asNoop(CopyAddress.make({url: message.url}))),
		Failures: ($, message) =>
			message.range === rangeOf($.model.route) ? $.evolve({failures: message.counts}) : $.model,
		Inventory: ($, message) =>
			$.evolve({
				...openedOn($.model, {inventory: message.result, now: $.props.now, starts: $.model.starts}),
				inventory: message.result
			}),
		// An answer over another span than the one chosen never stands under its name.
		Metrics: ($, message) => (message.range === rangeOf($.model.route) ? $.evolve({metrics: message.result}) : $.model),
		OpenedUrl: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
		PickRange: ($, message) =>
			$.run(patchHome('change', $.model.route, {range: Option.liftPredicate(message.range, range => range !== RANGE)})),
		Route: ($, message) => {
			const next = $.evolve({
				...(rangeOf($.model.route) !== rangeOf(message.route) && {
					failures: Option.some([]),
					metrics: AsyncResult.initial()
				}),
				route: message.route
			})
			if (Option.isSome(appOf(message.route)) || !missingApp($.model.route, $.model.inventory)) return next
			const fade = missingSelectionMotion()
			return Predicate.isUndefined(fade) ? next : next.viewTransition([fade])
		},
		Show: ($, message) => $.run(patchHome('select', $.model.route, {app: Option.some(message.id)})),
		// Back to the list, over the same span.
		ShowPage: $ => $.run(patchHome('back', $.model.route, {app: Option.none()})),
		Starts: ($, message) =>
			$.evolve({
				...openedOn($.model, {inventory: $.model.inventory, now: $.props.now, starts: message.result}),
				starts: message.result
			})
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
