import {Array, DateTime, Effect, Equal, Function, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Mount} from 'effect/ui'

import {Control, chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import type {RouteIntent} from '@deslop/components/navigation'
import {Range} from '@deslop/components/range'
import type {BarsTap} from '@deslop/components/web/chart'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {slide} from '@deslop/runtime/client/workspace'
import {AppName} from '@deslop/runtime/shared/activity'
import {DateTimeUtcFromFiniteMillis, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {EVERYTHING, FindRun, ScopeRoute, canvasSearch, deployPath, levelOf, rangeOf, routeQueryOf} from '#reads'
import type {Place, Search} from '#reads'

import {subscriptionsOf} from '#activity/screen.ts'
import type {RouteRow} from '#directory/screen.ts'
import {Message, Model, routeDepth, select, standsIn, traceSearch, tracedOf} from '#operations/screen.ts'
import type {scopeNavigation} from '#operations/screen.ts'
import {
	ALL_STEPS,
	runBehindOf,
	pageAt,
	pageOf,
	placeOfId,
	placeSearch,
	rangeSearch,
	settled,
	shownSearch
} from '#page/screen.ts'

function linkTo(search: Search) {
	return ScopeRoute.print(ScopeRoute.Home({search}))
}

function routeRun(row: RouteRow) {
	return Message.RouteRun({operation: row.key, trace: row.run})
}

// Every app's routes, for the web's search. Worked out once an answer and address: hundreds of links are not written again for each redraw.
const routeJumps = Function.memoize((rows: readonly RouteRow[]) =>
	Function.memoize((route: Model['route']) => {
		const search = canvasSearch(route.search.range)
		return Array.map(rows, row => ({
			app: row.app,
			href: linkTo(select(search, {operation: row.key, spanId: Option.none(), traceId: Option.some(row.run)})),
			label: row.name
		}))
	})
)

// A range starts by the clock: the chart's last slot can end hours from now.
const ReadRange = Command.make('Scope/ReadRange', {args: {range: Range}}, picked =>
	Effect.map(DateTime.now, now =>
		Message.Ranged({from: DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[picked.range]), range: picked.range})
	)
)

function findBehind(model: Model, at: number) {
	return Command.map(FindRun.make({bar: runBehindOf(model, at)}), id => Message.Behind({at, from: model.route, id}))
}

// `detailed`: whether the routes are drawn with their small charts, which are then read.
export function screenFor(navigation: ReturnType<typeof scopeNavigation>, options: {readonly detailed: boolean}) {
	type Step = Component.Step<Model, Message, never>
	function navigate($: Step, search: Search, intent: RouteIntent = 'change') {
		return $.run(navigation.issue(intent, $.model.route, ScopeRoute.Home({search})))
	}

	return Component.define({
		message: Message,
		model: Model,
		name: 'Scope',
		props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: ScopeRoute})
	}).make({
		init: $ => ({
			account: AsyncResult.initial(),
			allSteps: false,
			history: AsyncResult.initial(),
			home: Option.none(),
			order: [],
			overview: AsyncResult.initial(),
			route: $.props.route,
			runs: Option.none(),
			savedSignOut: false,
			slid: Option.none(),
			sought: Option.none(),
			trace: Option.none(),
			trends: Option.none()
		}),
		parts: (p, model) => {
			const page = pageOf(model)
			return {
				// The way out of a route or a run chosen, back to what its place opens on.
				controls: {
					actions:
						levelOf(model.route.search) < 2
							? []
							: [Control.cases.Command.make({id: 'dismissed', label: 'Close this run', symbol: Option.some('xmark')})],
					choose: p.part(chooseToolbar(Schema.Literal('dismissed'), () => Message.Back()))
				} satisfies ToolbarOptions,
				jumps: () => routeJumps(pageAt(model).rows)(model.route),
				links: {
					place: (place: Place) => linkTo(placeSearch(place, model.route.search.range)),
					route: (row: RouteRow) =>
						linkTo(
							select(model.route.search, {operation: row.key, spanId: Option.none(), traceId: Option.some(row.run)})
						)
				},
				openPlace: p.part((el, event: string, place: Place) => el.on(event, Message.Place({place}))),
				openRoute: p.part((el, event: string, row: RouteRow) => el.on(event, routeRun(row))),
				// A row or a stop of the sidebar: an app, every app, a route's run, or the rest of a run's steps.
				openRow: p.part(
					chooseRow<Message>({
						open: id =>
							pipe(
								Option.map(placeOfId(id), place => Message.Place({place})),
								Option.orElse(() =>
									pipe(
										pageAt(model).rows,
										Array.findFirst(row => row.id === id),
										Option.map(routeRun)
									)
								),
								Option.orElse(() => Option.liftPredicate(Message.AllSteps(), () => id === ALL_STEPS))
							)
					})
				),
				opened: levelOf(model.route.search) > 0,
				page,
				// Another span from the time switch, on the web and the iPhone.
				pickRange: p.part(chooseToolbar(Range, choice => Message.PickRange({range: choice.id}))),
				range: rangeOf(model.route.search),
				reads: [
					model.account,
					model.overview,
					model.history,
					tracedOf(model, shownSearch(model)).read,
					...Option.toArray(Option.map(model.runs, Struct.get('result')))
				],
				route: model.route,
				routeMissing: Predicate.isUndefined(routeDepth(model.route)),
				// What a row's menu does: an app opened in Deploy.
				rowAct: p.part(
					chooseToolbar(Schema.TemplateLiteral(['deploy:', AppName]), choice =>
						Message.OpenLink({url: `deploy://${deployPath(AppName.make(String.replace(choice.id, 'deploy:', '')))}`})
					)
				),
				selection: {back: p.part((el, event: string) => el.on(event, Message.Back()))},
				showAllSteps: p.part((el, event: string) => el.on(event, Message.AllSteps())),
				signedIn: signedIn({account: AsyncResult.value(model.account), saved: model.savedSignOut}),
				// The bar of the iPhone's chart under a sliding finger, by its place on it, below zero once the finger lifts.
				slideBar: p.part((el, event: string, first: number) =>
					el.on(event, payload =>
						pipe(
							Schema.decodeUnknownOption(Schema.Struct({scrub: Schema.Int}))(payload),
							Option.map(moved =>
								Message.Slide({at: moved.scrub < 0 ? Option.none() : Option.some(first + moved.scrub)})
							),
							Option.getOrUndefined
						)
					)
				),
				tapBar: p.part((el, mount: Mount.Issued<BarsTap, never, unknown, BarsTap>) =>
					el.onMount(
						Mount.map(mount, tap =>
							Message.PickBar({
								at: tap.index + Option.match(page.chart, {onNone: Function.constant(0), onSome: Struct.get('first')})
							})
						)
					)
				)
			}
		},
		subscriptions: $ => subscriptionsOf($.model, options),
		update: {
			Account: ($, message) => $.evolve({account: message.result, savedSignOut: message.savedSignOut}),
			AllSteps: $ => $.evolve({allSteps: true}),
			Back: $ =>
				navigate(
					$,
					levelOf($.model.route.search) < 2
						? canvasSearch($.model.route.search.range)
						: placeSearch(pageAt($.model).place, $.model.route.search.range),
					'back'
				),
			Behind: ($, message) => {
				const id = Option.getOrUndefined(message.id)
				if (
					Predicate.isUndefined(id) ||
					!Option.contains($.model.sought, message.at) ||
					!Equal.equals(message.from, $.model.route)
				) {
					return $.model
				}
				// A route chosen stays chosen; else the run stands on the place's own chart.
				return navigate(
					$,
					traceSearch(
						Option.isSome($.model.route.search.operation)
							? $.model.route.search
							: placeSearch(pageAt($.model).place, $.model.route.search.range),
						id
					),
					'select'
				)
			},
			History: ($, message) =>
				message.range === rangeOf($.model.route.search) ? $.evolve({history: message.result}) : $.model,
			OpenLink: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
			// An answer over another span than the one chosen never stands under its name.
			Overview: ($, message) =>
				message.range === rangeOf($.model.route.search)
					? $.evolve({...settled($.model, message.result), overview: message.result})
					: $.model,
			PickBar: ($, message) => $.evolve({sought: Option.some(message.at)}).run(findBehind($.model, message.at)),
			PickRange: ($, message) => $.run(ReadRange.make({range: message.range})),
			Place: ($, message) => navigate($, placeSearch(message.place, $.model.route.search.range), 'select'),
			Ranged: ($, message) => navigate($, rangeSearch($.model, message)),
			Route: ($, message) => {
				const before = shownSearch($.model).trace
				const shown = shownSearch({...$.model, route: message.route}).trace
				return slide(
					$.evolve({
						// Another span reads its figures afresh: the last span's never stand under the new one's name.
						...(rangeOf($.model.route.search) !== rangeOf(message.route.search) && {
							history: AsyncResult.initial(),
							overview: AsyncResult.initial(),
							trends: Option.none()
						}),
						allSteps: $.model.allSteps && Equal.equals(before, shown),
						route: message.route,
						// The run read stays while the page still shows it: its read does not start again.
						trace: Option.filter($.model.trace, trace => Option.contains(shown, trace.id))
					}),
					route => (routeDepth(route) ?? 0) > 0,
					$.model.route,
					message.route
				)
			},
			RouteRead: ($, message) =>
				Option.contains(routeQueryOf($.model.route.search), message.query)
					? $.evolve({runs: Option.some({query: message.query, result: message.result})})
					: $.model,
			RouteRun: ($, message) =>
				navigate(
					$,
					select($.model.route.search, {
						operation: message.operation,
						spanId: Option.none(),
						traceId: Option.some(message.trace)
					}),
					'select'
				),
			Slide: ($, message) =>
				pipe(
					$.model.slid,
					Option.filter(() => Option.isNone(message.at)),
					Option.match({
						onNone: () => $.evolve({slid: message.at, sought: Option.none()}),
						onSome: at => $.evolve({slid: Option.none(), sought: Option.some(at)}).run(findBehind($.model, at))
					})
				),
			TraceRead: ($, message) => {
				const traced = tracedOf($.model, shownSearch($.model))
				if (!Option.contains(traced.id, message.query.id) || !Equal.equals(traced.span, message.query.span)) {
					return $.model
				}
				// Keep the steps in place while a different span of the same trace is pinned.
				if (
					AsyncResult.isInitial(message.result) &&
					(Option.isSome(AsyncResult.value(traced.read)) || standsIn($.model, traced.key))
				) {
					return $.model
				}
				return $.evolve({trace: Option.some({id: message.query.id, result: message.result, route: traced.key})})
			},
			Trends: ($, message) => {
				const place = pageAt($.model).place
				return place !== EVERYTHING &&
					message.query.app === place &&
					message.query.range === rangeOf($.model.route.search)
					? $.evolve({trends: Option.some({query: message.query, result: message.result})})
					: $.model
			}
		}
	})
}
