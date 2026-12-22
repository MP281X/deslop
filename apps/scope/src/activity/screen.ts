import {Option, Predicate, Stream} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'

import {observeRead} from '@deslop/runtime/client/shell'

import {EVERYTHING, ScopeReads, ScopeRoute, rangeOf, routeQueryOf} from '#reads'

import {Message, routeDepth, tracedOf} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import {pageAt, shownSearch} from '#page/screen.ts'
import {OperationKey, SpanLocator, TimelineQuery, TrendQuery} from '#telemetry/contract.ts'

export function subscriptionsOf(model: Model, options: {readonly detailed: boolean}) {
	const traced = tracedOf(model, shownSearch(model))
	const trace = Option.getOrUndefined(Option.map(traced.id, id => TimelineQuery.make({id, span: traced.span})))
	const watching = Predicate.isNotUndefined(routeDepth(model.route))
	const range = rangeOf(model.route.search)
	const place = pageAt(model).place
	return [
		watching &&
			Subscription.make('Scope/History', range, () =>
				observeRead(
					ScopeReads.useSync(reads => reads.history(range)),
					result => Message.History({range, result})
				)
			),
		Subscription.make(
			'Scope/Account',
			Stream.unwrap(
				ScopeReads.useSync(reads =>
					observeRead(reads.account, result => Message.Account({result, savedSignOut: reads.savedSignOut()}))
				)
			)
		),
		watching &&
			Subscription.make('Scope/Overview', range, () =>
				observeRead(
					ScopeReads.useSync(reads => reads.overview(range)),
					result => Message.Overview({range, result})
				)
			),
		// The small charts beside the routes of the app shown, once it is known.
		watching &&
			options.detailed &&
			place !== EVERYTHING &&
			Option.isSome(AsyncResult.value(model.overview)) &&
			Subscription.make('Scope/Trends', [place, range], () => {
				const query = TrendQuery.make({app: place, range})
				return observeRead(
					ScopeReads.useSync(reads => reads.trends(query)),
					result => Message.Trends({query, result})
				)
			}),
		// The slots of the route the URL names, which its chart draws.
		...Option.toArray(
			Option.map(routeQueryOf(AsyncResult.value(model.overview), model.route.search), query =>
				Subscription.make('Scope/Route', [OperationKey.id(query), range], () =>
					observeRead(
						ScopeReads.useSync(reads => reads.route(query)),
						result => Message.RouteRead({query, result})
					)
				)
			)
		),
		Predicate.isNotUndefined(trace) &&
			Subscription.make('Scope/Trace', [trace.id, ...Option.toArray(Option.map(trace.span, SpanLocator.key))], () =>
				observeRead(
					ScopeReads.useSync(reads => reads.trace(trace)),
					result => Message.TraceRead({query: trace, result})
				)
			),
		Router.subscription(ScopeRoute, model.route, route => Message.Route({route}))
	]
}
