import {Array, Equal, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {RouteIntent} from '@deslop/components/navigation'
import {PaneRead} from '@deslop/components/panes'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {signOutAccount} from '@deslop/runtime/client/sign-out'
import {slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Action, ScopeRoute, appPageOf, keptNotice, paneRead, rangeOf, runsHome, toggleView, type Search} from '#reads'

import {activityRead, readsOnRoute, subscriptionsOf} from '#activity/screen.ts'
import {INCIDENT_PAGE, incidentOf, incidentPage, incidentRows, linesOf, replayTitle} from '#activity/shared.ts'
import {linksOf, operationHeading} from '#directory/screen.ts'
import {chosenMetric, metricReadOf, metricSearch, metricStateOf, metricsUpdate, selectedRow} from '#metrics/screen.ts'
import {
	logSearch,
	SIDES,
	appSearch,
	chosenOperation,
	directorySource,
	operationRows,
	parentSearch,
	routeDepth,
	select,
	Message,
	Model,
	pickedTraceOf,
	hourFirst,
	incidentSearch,
	incidentTrace,
	selectionFor,
	shownIncident,
	traceReadsOf,
	type scopeNavigation
} from '#operations/screen.ts'
import {
	AppName,
	OperationKey,
	SpanLocator,
	TraceRead,
	type OperationTrace,
	type SpanId,
	type TraceId
} from '#telemetry/contract.ts'
import type {LogScope} from '#telemetry/screen.ts'
import {changePage, recordDiagnostic, traceReadState} from '#telemetry/screen.ts'
import {detailOf, detailReadOf, resize, runRow} from '#traces/screen.ts'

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

// The hour the home draws: the read of the hour it wants, else nothing until that one lands, so a replay never shows another hour's lines.
function hourOf(model: Model, first: Option.Option<number>, now: Parameters<typeof replayTitle>[1]) {
	const read = Equal.equals(model.hour.first, first) ? model.hour.result : AsyncResult.initial()
	return {
		lines: read.pipe(AsyncResult.value, Option.map(linesOf), Option.getOrUndefined),
		live: Option.isNone(model.route.search.incident),
		read: paneRead(read, 'Runs'),
		// The replayed hour as a clock reads it, while the incident's own hour is not yet known the live one.
		title: Option.getOrUndefined(Option.map(first, minute => replayTitle(minute, now)))
	}
}

export function screenFor(navigation: ReturnType<typeof scopeNavigation>, platform: {readonly web: boolean}) {
	type Step = Component.Step<Model, Message, never>
	function navigate($: Step, search: Search, intent: RouteIntent = 'change') {
		return $.run(navigation.issue(intent, $.model.route, ScopeRoute.Home({search})))
	}
	function back($: Step, request: {readonly dismissed: boolean}) {
		return navigate($, parentSearch($.model.route.search, request), 'back')
	}
	function selectTrace($: Step, trace: TraceId, span: Option.Option<SpanLocator>) {
		const pane = Option.isNone(span) ? ('Trace' as const) : ('Span' as const)
		return navigate(
			$,
			Option.match(selectionFor($.model).activeKey, {
				onNone: () => ({...$.model.route.search, pane: Option.some(pane), span, trace: Option.some(trace)}),
				onSome: operation => select($.model.route.search, {operation, spanId: span, traceId: Option.some(trace)}, pane)
			}),
			'select'
		)
	}

	return Component.define({
		message: Message,
		model: Model,
		name: 'Scope',
		props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: ScopeRoute})
	}).make({
		init: $ => ({
			account: AsyncResult.initial(),
			activity: AsyncResult.initial(),
			activityRange: rangeOf($.props.route.search),
			chartWidth: 0,
			diagnostics: {span: Option.none(), trace: Option.none()},
			hour: {first: Option.none(), result: AsyncResult.initial()},
			incidents: AsyncResult.initial(),
			incidentsShown: INCIDENT_PAGE,
			metric: Option.none(),
			metrics: AsyncResult.initial(),
			opened: Option.none(),
			overview: AsyncResult.initial(),
			route: $.props.route,
			savedSignOut: false,
			spans: false,
			trace: Option.none()
		}),
		parts: (p, model) => {
			const traced = traceReadsOf(model)
			const directory = directorySource(model.route.search)
			const operations = operationRows(AsyncResult.value(model.overview), directory)
			const active = Option.map(traced.selected.activeKey, OperationKey.id)
			const activeRow = Option.map(traced.selected.activeTrace, current => `trace:${current.id}`)
			const depth = routeDepth(model.route)
			const opened = (depth ?? 0) > 0
			const traces: readonly OperationTrace[] = Option.match(traced.selected.activeOperation, {
				onNone: Array.empty,
				onSome: value => value.operation.traces
			})
			const timeline = AsyncResult.value(traced.read)
			const traceReads = traceReadState(traced.read, traced.diagnostics)
			const notFound = Predicate.isUndefined(depth)
			const home = !notFound && runsHome(model.route.search)
			const incidents = pipe(
				AsyncResult.value(model.incidents),
				Option.map(Struct.get('incidents')),
				Option.getOrElse(Array.empty)
			)
			const shown = incidentOf(incidents, shownIncident(model))
			const listed = incidentPage(incidents, model.incidentsShown, model.route.search.incident)
			const listRead = paneRead(model.overview, 'Operations')
			const overviewNotice = keptNotice(model.overview, 'operations')
			const runsRead = paneRead(model.activity, 'Runs')
			const activityNotice =
				keptNotice(model.activity, 'runs') ?? (PaneRead.is('Failed')(runsRead) ? runsRead.message : undefined)
			const detail = detailOf({
				activeTrace: traced.selected.activeTrace,
				chartWidth: model.chartWidth,
				diagnostics: traced.diagnostics,
				failed: Option.contains(traceReads.traceState, 'failed'),
				loading: PaneRead.is('Loading')(listRead),
				now: p.props.now,
				operation: Option.map(traced.selected.activeKey, Struct.get('name')),
				pickedSpan: traced.selected.pickedSpan,
				read: traced.read,
				unavailable: AsyncResult.isFailure(model.overview)
			})
			return {
				activeTrace: Option.getOrUndefined(activeRow),
				activity: Option.getOrUndefined(AsyncResult.value(model.activity)),
				// The last activity read failed: said with Retry beside the range, apart from the board it may still hold.
				activityFailed: AsyncResult.isFailure(model.activity),
				activityNotice,
				activityRange: model.activityRange,
				// The board held is of another range, or none is read yet; a board a failed refresh kept is still its range's.
				activityUnread: model.activityRange !== rangeOf(model.route.search) || AsyncResult.isInitial(model.activity),
				// The app whose operations the detail lists.
				appPage: Option.getOrUndefined(Option.filter(model.route.search.source, () => appPageOf(model.route.search))),
				// The row a native list's selection opens, an operation or a metric, or none after Back.
				chosen: p.part(
					chooseRow<Message>({
						back: Message.Action({id: 'dismissed'}),
						open: id =>
							pipe(
								chosenOperation(id, operations),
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
				// The run or span the detail's list selects: a run draws its waterfall, a span its failure and logs.
				chosenTrace: p.part(
					chooseRow<Message>({
						open: id =>
							pipe(
								traces,
								Array.findFirst(item => `trace:${item.id}` === id),
								Option.map(item => Message.Trace({id: item.id})),
								Option.orElse(() =>
									pipe(
										timeline,
										Option.filter(TraceRead.isAnyOf(['Present'])),
										Option.flatMap(found => Array.findFirst(found.trace.spans, span => SpanLocator.key(span) === id)),
										Option.map(span => Message.Span({locator: SpanLocator.of(span)}))
									)
								)
							)
					})
				),
				defaultId: Option.getOrUndefined(active),
				depth: depth ?? 0,
				detail,
				detailNotice:
					keptNotice(traced.read, 'this trace') ??
					(Option.isSome(traced.selected.activeOperation) ? (overviewNotice ?? activityNotice) : undefined),
				detailRead: detailReadOf(detail, {listRead, opened, stale: Predicate.isNotUndefined(overviewNotice)}),
				directorySource: directory,
				// The hour of every app, the newest failure first.
				hour: hourOf(model, hourFirst(model, p.props.now), p.props.now),
				// The last ten days' incidents, the newest few and Show older for a page more, the chosen one pressed; a press replays its hour, a second one returns to the live hour.
				incidents: {
					chosen: Option.getOrUndefined(model.route.search.incident),
					live: p.part((el, event: string) => el.on(event, Message.Incident({trace: Option.none()}))),
					more: listed.more,
					notice: keptNotice(model.incidents, 'incidents'),
					older: listed.older,
					press: p.part((el, event: string, trace: TraceId) =>
						el.on(event, platform.web ? Message.OpenIncident({trace}) : Message.Incident({trace: Option.some(trace)}))
					),
					read: paneRead(model.incidents, 'Incidents'),
					rows: incidentRows(listed.rows, p.props.now),
					showOlder: p.part((el, event: string) => el.on(event, Message.OlderIncidents({shown: listed.rows.length})))
				},
				links: linksOf(model.route.search, traced.selected.activeKey),
				listRead,
				// The next page of a scope's entries: the web's More, the iPhone's last row coming on screen.
				logPage: p.part((el, event: string, scope: LogScope) => el.on(event, Message.LogPage({scope}))),
				logTarget: p.part((el, event: string, id: TraceId, span: Option.Option<SpanId>) =>
					el.on(event, Message.LogTarget({span, trace: id}))
				),
				overviewNotice,
				...metricStateOf(model),
				openApp: p.part((el, event: string, app: AppName) => el.on(event, Message.App({app}))),
				openLink: p.part((el, event: string, url: string) => el.on(event, Message.OpenLink({url}))),
				openMetric: p.part((el, event: string, key: {app: AppName; name: string}) =>
					el.on(event, Message.Metric({app: key.app, name: key.name}))
				),
				openOperation: p.part((el, event: string, key: OperationKey) =>
					el.on(event, Message.Operation({operation: key}))
				),
				// The operation open, else beside the home the incident it shows.
				operationHeading: Option.orElse(operationHeading(traced.selected.activeOperation), () =>
					pipe(
						shown,
						Option.filter(() => home),
						Option.map(incident => ({
							app: incident.app,
							key: {app: incident.app, name: incident.name, runtime: incident.runtime},
							name: incident.name,
							side: SIDES[incident.runtime]
						}))
					)
				),
				operations,
				range: rangeOf(model.route.search),
				reads: readsOf(model, {home, notFound}, traceReads),
				resize: p.part((el, event: string) =>
					el.on(event, payload => Option.getOrUndefined(Option.map(resize(payload), width => Message.Resize({width}))))
				),
				// The route the search changes its view on, and back to the list from.
				route: model.route,
				routeMissing: notFound || Option.exists(timeline, TraceRead.isAnyOf(['Missing'])),
				runs: Array.map(traces, item => runRow(item, p.props.now)),
				searchOwner: Option.map(AsyncResult.value(model.account), Struct.get('id')),
				selection: {
					back: p.part((el, event: string) => el.on(event, Message.Back())),
					id: selectedRow(model.route.search, {active, opened}),
					select: p.part((el, event: string, id: string) =>
						el.on(event, () =>
							pipe(
								Array.findFirst(traces, item => `trace:${item.id}` === id),
								Option.map(item => Message.Trace({id: item.id})),
								Option.getOrUndefined
							)
						)
					)
				},
				signOutAccount: signOutAccount({account: model.account, saved: model.savedSignOut}),
				spans: model.spans,
				// The waterfall's shorter spans, opened or folded.
				toggleSpans: p.part((el, event: string) => el.on(event, Message.Spans())),
				toolbar: {actions: [], choose: p.part(chooseToolbar(Action, Message.Action))}
			}
		},
		subscriptions: $ => subscriptionsOf($.model, $.props.now, platform),
		update: {
			Account: ($, message) => $.evolve({account: message.result, savedSignOut: message.savedSignOut}),
			Action: ($, message) => {
				if (message.id === 'dismissed') return back($, {dismissed: true})
				const chosen = message.id
				if (chosen[0] === 'toggle:') return navigate($, toggleView($.model.route.search, chosen[1]))
				return pipe(
					selectionFor($.model).activeOperation,
					Option.flatMap(active => Array.findFirst(active.operation.traces, current => current.id === chosen[1])),
					Option.match({onNone: () => $.model, onSome: item => selectTrace($, item.id, Option.none())})
				)
			},
			Activity: ($, message) => {
				if (message.range !== rangeOf($.model.route.search)) return $.model
				return $.evolve(activityRead($.model, message))
			},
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
			OlderIncidents: ($, message) => $.evolve({incidentsShown: message.shown + INCIDENT_PAGE}),
			OpenIncident: ($, message) => navigate($, incidentTrace($.model.route.search, message.trace), 'select'),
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
			Resize: ($, message) => {
				if (message.width === $.model.chartWidth) return $.model
				return $.evolve({chartWidth: message.width})
			},
			Route: ($, message) =>
				slide(
					$.evolve({...readsOnRoute($.model, message.route), route: message.route}),
					route => (routeDepth(route) ?? 0) > 0,
					$.model.route,
					message.route
				),
			Span: ($, message) =>
				Option.match(pickedTraceOf($.model), {
					onNone: () => $.model,
					onSome: trace => selectTrace($, trace, Option.some(message.locator))
				}),
			Spans: $ => $.evolve({spans: !$.model.spans}),
			Trace: ($, message) => selectTrace($, message.id, Option.none()),
			TraceRead: ($, message) => {
				const traced = traceReadsOf($.model)
				if (
					!Option.contains(traced.id, message.query.id) ||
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
