import type {DateTime} from 'effect'
import {Function, Option, Predicate, Stream} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'

import {observeRead} from '@deslop/runtime/client/shell'

import {ScopeReads, ScopeRoute, rangeOf, viewOf} from '#reads'

import {MetricQuery} from '#metrics/contract.ts'
import {Message, hourFirst, routeDepth, traceReadsOf} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import {SpanLocator, TimelineQuery} from '#telemetry/contract.ts'
import {diagnosticSubscriptions} from '#telemetry/screen.ts'

export function readsOnRoute(model: Model, route: ScopeRoute) {
	if (rangeOf(model.route.search) === rangeOf(route.search)) return {overview: model.overview}
	return {metrics: AsyncResult.initial(), overview: AsyncResult.initial()}
}

export function subscriptionsOf(model: Model, now: DateTime.Utc) {
	const traced = traceReadsOf(model)
	const trace = Option.getOrUndefined(
		Option.map(traced.id, id => TimelineQuery.make({id, page: model.tracePageIndex, span: traced.selected.pickedSpan}))
	)
	const watching = Predicate.isNotUndefined(routeDepth(model.route))
	const first = hourFirst(model, now)
	return [
		// The sidebar stays live. Only an explicit replay needs the incident archive.
		watching &&
			Subscription.make('Scope/Hour', Option.getOrElse(first, Function.constant(0)), minute => {
				const asked = Option.filter(Option.some(minute), () => Option.isSome(first))
				return observeRead(
					ScopeReads.useSync(reads => reads.hour(asked)),
					result => Message.Hour({first: asked, result})
				)
			}),
		watching &&
			Option.isSome(model.route.search.incident) &&
			Subscription.make(
				'Scope/Incidents',
				observeRead(
					ScopeReads.useSync(reads => reads.incidents),
					result => Message.Incidents({result})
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
		// Each expanded span owns its diagnostic subscription.
		...diagnosticSubscriptions(traced.diagnostics, Message.Diagnostic),
		watching &&
			Subscription.make('Scope/Overview', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.overview(range)),
					result => Message.Overview({range, result})
				)
			),
		// The metrics are watched only while their view shows them, so a launch on the operations starts no metric work.
		watching &&
			viewOf(model.route.search) === 'metrics' &&
			Subscription.make('Scope/Metrics', rangeOf(model.route.search), range =>
				observeRead(
					ScopeReads.useSync(reads => reads.metrics(range)),
					result => Message.Metrics({range, result})
				)
			),
		...Option.toArray(
			Option.map(Option.all({app: model.route.search.source, name: model.route.search.metric}), query => {
				const range = rangeOf(model.route.search)
				return Subscription.make('Scope/Metric', [range, query.app, query.name], () =>
					observeRead(
						ScopeReads.useSync(reads => reads.metric(MetricQuery.make({app: query.app, name: query.name, range}))),
						result => Message.MetricRead({app: query.app, name: query.name, range, result})
					)
				)
			})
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
