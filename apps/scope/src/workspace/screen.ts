import {Array, DateTime, Equal, Option, Order, Predicate, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {RouteIntent} from '@deslop/components/navigation'
import {PaneRead} from '@deslop/components/panes'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Action, ScopeRoute, appPageOf, keptNotice, paneRead, rangeOf, overviewPageOf, viewOf, type Search} from '#reads'

import {readsOnRoute, subscriptionsOf} from '#activity/screen.ts'
import {appOperationHistories, overviewAppHistories, replayTitle} from '#activity/shared.ts'
import {linksOf, operationHeading, operationRows, operationSidebar, problemsOf} from '#directory/screen.ts'
import {chosenMetric, metricReadOf, metricSearch, metricStateOf, metricsUpdate, selectedRow} from '#metrics/screen.ts'
import {
	logSearch,
	activeAppOf,
	appSearch,
	directorySource,
	overviewSearch,
	parentSearch,
	routeDepth,
	select,
	Message,
	Model,
	hourFirst,
	incidentSearch,
	selectionFor,
	traceReadsOf,
	traceSearch,
	type scopeNavigation
} from '#operations/screen.ts'
import {AppName, OperationKey, TraceRead, type OperationTrace, type SpanId, type TraceId} from '#telemetry/contract.ts'
import type {LogScope} from '#telemetry/screen.ts'
import {changePage, recordDiagnostic, traceReadState} from '#telemetry/screen.ts'
import {detailOf, detailReadOf, runRow} from '#traces/screen.ts'

// The reads the route needs: the home draws from its own, and a page that is not found reads nothing.
function readsOf(
	model: Model,
	route: {readonly home: boolean; readonly notFound: boolean},
	traceReads: ReturnType<typeof traceReadState>
) {
	if (route.notFound) return []
	if (route.home) return [model.account, model.hour.result, model.incidents]
	return [model.account, model.overview, ...traceReads.signInReads]
}

// The hour the home and app views draw: the read of the hour it wants, else nothing until that one lands, so a replay never shows another hour's lines.
function hourOf(model: Model, first: Option.Option<number>, now: Parameters<typeof replayTitle>[1]) {
	const read = Equal.equals(model.hour.first, first) ? model.hour.result : AsyncResult.initial()
	const value = AsyncResult.value(read)
	const app = Option.filter(model.route.search.source, () => appPageOf(model.route.search))
	return {
		appHistory: Option.getOrUndefined(Option.zipWith(value, app, appOperationHistories)),
		appPage: Option.getOrUndefined(app),
		data: Option.getOrUndefined(value),
		live: Option.isNone(model.route.search.incident),
		notice: keptNotice(read, 'runs'),
		overview: value.pipe(Option.map(overviewAppHistories), Option.getOrUndefined),
		read: paneRead(read, 'runs'),
		// The replayed hour as a clock reads it, while the incident's own hour is not yet known the live one.
		title: Option.getOrUndefined(Option.map(first, minute => replayTitle(minute, now)))
	}
}

export function screenFor(navigation: ReturnType<typeof scopeNavigation>) {
	type Step = Component.Step<Model, Message, never>
	function navigate($: Step, search: Search, intent: RouteIntent = 'change') {
		return $.run(navigation.issue(intent, $.model.route, ScopeRoute.Home({search})))
	}
	function back($: Step, request: {readonly dismissed: boolean}) {
		return navigate($, parentSearch($.model.route.search, request), 'back')
	}

	return Component.define({
		message: Message,
		model: Model,
		name: 'Scope',
		props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: ScopeRoute})
	}).make({
		init: $ => ({
			account: AsyncResult.initial(),
			diagnostics: {span: Option.none(), trace: Option.none()},
			hour: {first: Option.none(), result: AsyncResult.initial()},
			incidents: AsyncResult.initial(),
			metric: Option.none(),
			metrics: AsyncResult.initial(),
			opened: Option.none(),
			overview: AsyncResult.initial(),
			route: $.props.route,
			savedSignOut: false,
			trace: Option.none(),
			tracePageIndex: 0
		}),
		parts: (p, model) => {
			const traced = traceReadsOf(model)
			const directory = directorySource(model.route.search)
			const active = Option.map(traced.selected.activeKey, OperationKey.id)
			const tracePage = Option.isSome(traced.id)
			const sidebar = pipe(
				traced.selected.activeOperation,
				Option.filter(() => tracePage && viewOf(model.route.search) === 'operations'),
				Option.map(operationSidebar),
				Option.getOrUndefined
			)
			const depth = routeDepth(model.route)
			const opened = (depth ?? 0) > 0
			const traces: readonly OperationTrace[] = Option.match(traced.selected.activeOperation, {
				onNone: Array.empty,
				onSome: value => value.operation.traces
			})
			const timeline = AsyncResult.value(traced.read)
			const traceReads = traceReadState(traced.read, traced.diagnostics)
			const notFound = Predicate.isUndefined(depth)
			const home = !notFound && (overviewPageOf(model.route.search) || appPageOf(model.route.search))
			const hour = hourOf(model, hourFirst(model, p.props.now), p.props.now)
			const overviewActive = !notFound && overviewPageOf(model.route.search)
			const activeApp = Option.getOrUndefined(activeAppOf(model.route.search))
			const history = Predicate.isUndefined(hour.appPage) ? hour.overview : hour.appHistory
			const listRead = paneRead(model.overview, 'operations')
			const overviewNotice = keptNotice(model.overview, 'operations')
			const metrics = metricStateOf(model)
			const problems = problemsOf(AsyncResult.value(model.overview), p.props.now)
			const notices = {
				logs: undefined,
				metrics: Option.getOrUndefined(metrics.metric)?.notice ?? metrics.metricsNotice,
				operations: (Option.isSome(traced.selected.activeKey) ? overviewNotice : undefined) ?? hour.notice
			}
			const detail = detailOf({
				activeTrace: traced.selected.activeTrace,
				diagnostics: traced.diagnostics,
				failed: Option.contains(traceReads.traceState, 'failed'),
				loading: PaneRead.is('Loading')(listRead),
				read: traced.read,
				unavailable: AsyncResult.isFailure(model.overview)
			})
			return {
				activeApp,
				// The app whose operations the detail lists.
				appPage: hour.appPage,
				// The row a native list's selection opens: All apps overview, an app, an operation or a metric, or none after Back.
				chosen: p.part(
					chooseRow<Message>({
						back: Message.Action({id: 'dismissed'}),
						open: id =>
							pipe(
								Option.liftPredicate(Message.OverviewPage({open: true}), () => id === 'overview'),
								Option.orElse(() =>
									pipe(
										problems,
										Array.findFirst(problem => problem.id === id),
										Option.map(problem => Message.LogTarget({span: Option.none(), trace: problem.trace}))
									)
								),
								Option.orElse(() =>
									pipe(
										Option.fromUndefinedOr(sidebar ?? hour.appHistory),
										Option.flatMap(view =>
											Array.findFirst<{id: string; key: OperationKey}>(view.rows, row => row.id === id)
										),
										Option.map(row => Message.Operation({operation: row.key}))
									)
								),
								// An operation the Runs page's search found in any app.
								Option.orElse(() =>
									pipe(
										operationRows(AsyncResult.value(model.overview), ''),
										Array.findFirst(row => row.id === id),
										Option.map(row => Message.Operation({operation: row.key}))
									)
								),
								Option.orElse(() => chosenMetric(id, AsyncResult.value(model.metrics))),
								Option.orElse(() =>
									pipe(
										id,
										Option.liftPredicate(String.startsWith('app:')),
										Option.map(app => Message.App({app: AppName.make(String.slice(app, 'app:'.length))}))
									)
								)
							)
					})
				),
				defaultId: overviewActive ? 'overview' : Option.getOrUndefined(active),
				depth: depth ?? 0,
				detail,
				detailRead: detailReadOf(detail, {
					listRead,
					opened,
					stale: Predicate.isNotUndefined(overviewNotice),
					traceRead: paneRead(traced.read, 'this trace')
				}),
				directorySource: directory,
				history,
				// The hour of every app, with per-operation two-color histories on the shared axis.
				hour,
				links: linksOf(model.route.search),
				live: p.part((el, event: string) => el.on(event, Message.Incident({trace: Option.none()}))),
				// The next page of a scope's entries: the web's More, the iPhone's last row coming on screen.
				logPage: p.part((el, event: string, scope: LogScope) => el.on(event, Message.LogPage({scope}))),
				logTarget: p.part((el, event: string, id: TraceId, span: Option.Option<SpanId>) =>
					el.on(event, Message.LogTarget({span, trace: id}))
				),
				notice:
					keptNotice(traced.read, 'this trace') ??
					Option.getOrUndefined(Option.map(traced.diagnostics.trace, page => keptNotice(page.result, 'logs'))) ??
					notices[viewOf(model.route.search)],
				overviewActive,
				...metrics,
				openApp: p.part((el, event: string, app: AppName) => el.on(event, Message.App({app}))),
				openLink: p.part((el, event: string, url: string) => el.on(event, Message.OpenLink({url}))),
				openMetric: p.part((el, event: string, key: {app: AppName; name: string}) =>
					el.on(event, Message.Metric({app: key.app, name: key.name}))
				),
				openOperation: p.part((el, event: string, key: OperationKey) =>
					el.on(event, Message.Operation({operation: key}))
				),
				openOverview: p.part((el, event: string, open: boolean) => el.on(event, Message.OverviewPage({open}))),
				// The operation open (never auto-selected at launch).
				operationHeading: operationHeading(traced.selected.activeOperation),
				// The operations of the range whose name or app holds the Runs page's search.
				operationsFor: (query: string) => operationRows(AsyncResult.value(model.overview), query),
				// What failed in the range, which the iPhone's home leads with; held as placeholders until the range is first read.
				problems,
				problemsLoading: AsyncResult.isInitial(model.overview),
				range: rangeOf(model.route.search),
				reads: readsOf(model, {home, notFound}, traceReads),
				// The route the search changes its view on, and back to the list from.
				route: model.route,
				routeMissing: notFound || Option.exists(timeline, TraceRead.isAnyOf(['Missing'])),
				// The overview keeps an operation's slowest runs; the list shows them newest first.
				runs: pipe(
					traces,
					Array.sortWith(Struct.get('start'), Order.flip(DateTime.Order)),
					Array.map(item => runRow(item, p.props.now, model.route.search.operation))
				),
				searchOwner: Option.map(AsyncResult.value(model.account), Struct.get('id')),
				selection: {
					back: p.part((el, event: string) => el.on(event, Message.Back())),
					id: Predicate.isUndefined(sidebar) ? selectedRow(model.route.search, {active, opened}) : active,
					select: p.part((el, event: string, id: TraceId) => el.on(event, Message.Trace({id})))
				},
				sidebar,
				signedIn: signedIn({account: AsyncResult.value(model.account), saved: model.savedSignOut}),
				toolbar: {actions: [], choose: p.part(chooseToolbar(Action, Message.Action))},
				tracePage,
				turnTrace: p.part((el, event: string, page: number) => el.on(event, Message.TracePage({page})))
			}
		},
		subscriptions: $ => subscriptionsOf($.model, $.props.now),
		update: {
			Account: ($, message) => $.evolve({account: message.result, savedSignOut: message.savedSignOut}),
			Action: $ => back($, {dismissed: true}),
			App: ($, message) => navigate($, appSearch($.model.route.search, message.app), 'select'),
			Back: $ => back($, {dismissed: false}),
			Diagnostic: ($, message) =>
				Option.match(recordDiagnostic($.model.diagnostics, traceReadsOf($.model).diagnostics, message), {
					onNone: () => $.model,
					onSome: diagnostics => $.evolve({diagnostics})
				}),
			Hour: ($, message) =>
				Equal.equals(message.first, hourFirst($.model, $.props.now))
					? $.evolve({hour: {first: message.first, result: message.result}})
					: $.model,
			Incident: ($, message) => navigate($, incidentSearch($.model.route.search, message.trace)),
			Incidents: ($, message) => $.evolve({incidents: message.result}),
			LogPage: ($, message) =>
				Option.match(changePage($.model.diagnostics, traceReadsOf($.model).diagnostics, message), {
					onNone: () => $.model,
					onSome: diagnostics => $.evolve({diagnostics})
				}),
			LogTarget: ($, message) => navigate($, logSearch($.model.route.search, message), 'select'),
			Metric: ($, message) => navigate($, metricSearch($.model.route.search, message), 'select'),
			MetricRead: ($, message) => {
				const next = metricReadOf($.model, message)
				return Predicate.isUndefined(next) ? $.model : $.evolve(next)
			},
			Metrics: ($, message) => {
				const next = metricsUpdate($.model, message.range, message.result)
				return Predicate.isUndefined(next) ? $.model : $.evolve(next)
			},
			OpenLink: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
			Operation: ($, message) =>
				navigate(
					$,
					select(
						$.model.route.search,
						{operation: message.operation, spanId: Option.none(), traceId: Option.none()},
						'Traces'
					),
					'select'
				),
			Overview: ($, message) => {
				if (message.range !== rangeOf($.model.route.search)) return $.model
				if (AsyncResult.isFailure(message.result) && isDeniedCause(message.result.cause)) {
					return $.evolve({opened: Option.none(), overview: message.result})
				}
				return $.evolve({
					opened: Option.isSome($.model.route.search.source)
						? $.model.opened
						: Option.orElse($.model.opened, () => selectionFor({...$.model, overview: message.result}).source),
					overview: message.result
				})
			},
			OverviewPage: ($, message) => navigate($, overviewSearch($.model.route.search, {open: message.open}), 'select'),
			Route: ($, message) =>
				slide(
					$.evolve({
						...readsOnRoute($.model, message.route),
						route: message.route,
						trace: Option.filter($.model.trace, trace => Option.contains(message.route.search.trace, trace.id)),
						tracePageIndex: Equal.equals($.model.route.search.trace, message.route.search.trace)
							? $.model.tracePageIndex
							: 0
					}),
					route => (routeDepth(route) ?? 0) > 0,
					$.model.route,
					message.route
				),
			Trace: ($, message) => navigate($, traceSearch($.model.route.search, message.id), 'select'),
			TracePage: ($, message) => $.evolve({tracePageIndex: message.page}),
			TraceRead: ($, message) => {
				const traced = traceReadsOf($.model)
				if (
					!Option.contains(traced.id, message.query.id) ||
					message.query.page !== $.model.tracePageIndex ||
					!Equal.equals(traced.selected.pickedSpan, message.query.span)
				) {
					return $.model
				}
				// Keep the waterfall in place while a different span of the same trace is pinned.
				if (AsyncResult.isInitial(message.result) && Option.isSome(AsyncResult.value(traced.read))) return $.model
				return $.evolve({trace: Option.some({id: message.query.id, result: message.result})})
			}
		}
	})
}
