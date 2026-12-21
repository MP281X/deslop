import {Option, Predicate, Stream} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'

import {observeDetailPane, observeRead} from '@deslop/runtime/client/shell'

import {ScopeReads, ScopeRoute, rangeOf, appOf, routeQueryOf} from '#reads'

import {shownSearch} from '#directory/screen.ts'
import {MetricQuery} from '#metrics/contract.ts'
import {Message, routeDepth, traceReadsOf} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import {OperationKey, SourceLogQuery, SpanLocator, TimelineQuery} from '#telemetry/contract.ts'
import {diagnosticSubscriptions} from '#telemetry/screen.ts'

export function subscriptionsOf(model: Model) {
	const traced = traceReadsOf(model, shownSearch(model))
	const trace = Option.getOrUndefined(
		Option.map(traced.id, id => TimelineQuery.make({id, page: model.tracePageIndex, span: traced.selected.pickedSpan}))
	)
	const watching = Predicate.isNotUndefined(routeDepth(model.route))
	const range = rangeOf(model.route.search)
	const errors = SourceLogQuery.make({app: appOf(model.route.search), range})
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
		// Whether the detail column stands beside the list, so the Overview shows what needs a look before a tap.
		Subscription.make(
			'Scope/Beside',
			observeDetailPane(visible => Message.BesideShown({visible}))
		),
		// Each expanded span owns its diagnostic subscription.
		...diagnosticSubscriptions(traced.diagnostics, Message.Diagnostic),
		watching &&
			Subscription.make('Scope/Overview', range, () =>
				observeRead(
					ScopeReads.useSync(reads => reads.overview(range)),
					result => Message.Overview({range, result})
				)
			),
		watching &&
			Subscription.make('Scope/Errors', [range, ...Option.toArray(errors.app)], () =>
				observeRead(
					ScopeReads.useSync(reads => reads.sourceLogs(errors)),
					result => Message.Errors({query: errors, result})
				)
			),
		watching &&
			Subscription.make('Scope/Metrics', range, () =>
				observeRead(
					ScopeReads.useSync(reads => reads.metrics(range)),
					result => Message.Metrics({range, result})
				)
			),
		...Option.toArray(
			Option.map(Option.all({app: model.route.search.source, name: model.route.search.metric}), query =>
				Subscription.make('Scope/Metric', [query.app, query.name, range], () =>
					observeRead(
						ScopeReads.useSync(reads => reads.metric(MetricQuery.make({app: query.app, name: query.name, range}))),
						result => Message.MetricRead({app: query.app, name: query.name, range, result})
					)
				)
			)
		),
		// The runs of the route the URL names, which stay one Back behind a run of it.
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
			Subscription.make(
				'Scope/Trace',
				[trace.id, trace.page, ...Option.toArray(Option.map(trace.span, SpanLocator.key))],
				() =>
					observeRead(
						ScopeReads.useSync(reads => reads.trace(trace)),
						result => Message.TraceRead({query: trace, result})
					)
			),
		Router.subscription(ScopeRoute, model.route, route => Message.Route({route}))
	]
}
