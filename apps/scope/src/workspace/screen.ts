import {Array, Option, Predicate, Schema, Struct, pipe} from 'effect'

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

import {Action, CopyTrace, ScopeRoute, keptNotice, paneRead, listedOf, rangeOf, tracePath, type Search} from '#reads'

import {activityRead, readsOnRoute, subscriptionsOf} from '#activity/screen.ts'
import {linksOf, operationHeading} from '#directory/screen.ts'
import {chosenMetric, metricReadOf, metricSearch, metricStateOf, metricsUpdate, selectedRow} from '#metrics/screen.ts'
import {
	logSearch,
	appChoices,
	chosenOperation,
	directorySource,
	operationRows,
	parentSearch,
	routeDepth,
	select,
	sourceSearch,
	COPY_LINK,
	COPY_MENU,
	Message,
	type GroupToggle,
	Model,
	pickedTraceOf,
	searchForRange,
	selectionFor,
	traceReadOf,
	traceReadsOf,
	type scopeNavigation
} from '#operations/screen.ts'
import {
	OperationKey,
	SpanLocator,
	TraceRead,
	type AppName,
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
	if (route.home) return [model.account, model.activity]
	return [model.account, model.overview, ...traceReads.signInReads]
}

export function screenFor(navigation: ReturnType<typeof scopeNavigation>) {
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
			copyFailed: Option.none(),
			diagnostics: {span: Option.none(), trace: Option.none()},
			knownSources: [],
			metric: Option.none(),
			metrics: AsyncResult.initial(),
			opened: Option.none(),
			overview: AsyncResult.initial(),
			route: $.props.route,
			savedSignOut: false,
			toggled: [],
			trace: Option.none()
		}),
		parts: (p, model) => {
			const traced = traceReadsOf(model)
			const directory = directorySource(model.route.search)
			const operations = operationRows(AsyncResult.value(model.overview), directory)
			const active = Option.map(traced.selected.activeKey, OperationKey.id)
			const trace = Option.map(traced.selected.activeTrace, current => `trace:${current.id}`)
			const depth = routeDepth(model.route)
			const opened = (depth ?? 0) > 0
			const traces: readonly OperationTrace[] = Option.match(traced.selected.activeOperation, {
				onNone: Array.empty,
				onSome: value => value.operation.traces
			})
			const timeline = AsyncResult.value(traced.read)
			const traceReads = traceReadState(traced.read, traced.diagnostics)
			const notFound = Predicate.isUndefined(depth)
			const listed = listedOf(model.route.search)
			const home = depth === 0 && !listed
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
				activeTrace: Option.getOrUndefined(trace),
				activity: Option.getOrUndefined(AsyncResult.value(model.activity)),
				// The last activity read failed: said with Retry beside the range, apart from the board it may still hold.
				activityFailed: AsyncResult.isFailure(model.activity),
				activityNotice,
				activityRange: model.activityRange,
				// The board held is of another range, or none is read yet; a board a failed refresh kept is still its range's.
				activityUnread: model.activityRange !== rangeOf(model.route.search) || AsyncResult.isInitial(model.activity),
				apps: appChoices(model.knownSources, directory),
				// The row a native list's selection opens, an operation or a metric, or none after Back.
				chosen: p.part(
					chooseRow<Message>({
						back: Message.Action({id: 'dismissed'}),
						open: id =>
							Option.orElse(chosenOperation(id, operations), () => chosenMetric(id, AsyncResult.value(model.metrics)))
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
				copyFailed: Option.exists(model.copyFailed, id => Option.contains(traced.id, id)),
				copyTrace: p.part((el, event: string) => el.on(event, Message.Action({id: 'copy-trace'}))),
				defaultId: Option.getOrUndefined(active),
				depth: depth ?? 0,
				detail,
				// The web header's one action on a read trace: Copy link.
				detailActions: pipe(
					timeline,
					Option.filter(TraceRead.isAnyOf(['Present'])),
					Option.map(() => COPY_LINK),
					Option.toArray
				),
				detailNotice:
					keptNotice(traced.read, 'this trace') ??
					(Option.isSome(traced.selected.activeOperation) ? (overviewNotice ?? activityNotice) : undefined),
				detailRead: detailReadOf(detail, {listRead, opened, stale: Predicate.isNotUndefined(overviewNotice)}),
				detailToolbar: pipe(
					timeline,
					Option.filter(TraceRead.isAnyOf(['Present'])),
					Option.map(() => COPY_MENU),
					Option.toArray
				),
				directorySource: directory,
				// A native disclosure's own open state, toggled in the same `toggled` as the web's disclosure when it differs from what the list drew.
				expand: p.part((el, event: string, app: AppName, open: boolean) =>
					el.on(event, payload =>
						Predicate.hasProperty(payload, 'isExpanded') &&
						Predicate.isBoolean(payload.isExpanded) &&
						payload.isExpanded !== open
							? Message.Group({id: app})
							: undefined
					)
				),
				inspecting: Option.isSome(traced.selected.pickedSpan),
				links: linksOf(model.route.search, traced.selected.activeKey),
				listRead,
				// The next page of a scope's entries: the web's More, the iPhone's last row coming on screen.
				logPage: p.part((el, event: string, scope: LogScope) => el.on(event, Message.LogPage({scope}))),
				logTarget: p.part((el, event: string, id: TraceId, span: Option.Option<SpanId>) =>
					el.on(event, Message.LogTarget({span, trace: id}))
				),
				overviewNotice,
				...metricStateOf(model),
				openLink: p.part((el, event: string, url: string) => el.on(event, Message.OpenLink({url}))),
				openMetric: p.part((el, event: string, key: {app: AppName; name: string}) =>
					el.on(event, Message.Metric({app: key.app, name: key.name}))
				),
				openOperation: p.part((el, event: string, key: OperationKey) =>
					el.on(event, Message.Operation({operation: key}))
				),
				operationHeading: operationHeading(traced.selected.activeOperation),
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
				selectSpan: p.part((el, event: string, locator: SpanLocator) => el.on(event, Message.Span({locator}))),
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
				// One app's disclosure, its More row or the waterfall's shorter spans, toggled.
				toggleGroup: p.part((el, event: string, id: GroupToggle) => el.on(event, Message.Group({id}))),
				toggled: model.toggled,
				toolbar: {actions: [], choose: p.part(chooseToolbar(Action, Message.Action))}
			}
		},
		subscriptions: $ => subscriptionsOf($.model),
		update: {
			Account: ($, message) => $.evolve({account: message.result, savedSignOut: message.savedSignOut}),
			Action: ($, message) => {
				if (message.id === 'copy-trace') {
					return pipe(
						AsyncResult.value(traceReadOf($.model)),
						Option.filter(TraceRead.isAnyOf(['Present'])),
						Option.match({
							onNone: () => $.model,
							onSome: read =>
								$.run(
									Command.match(CopyTrace.make({path: tracePath(read.trace.id)}), {
										onFailure: () => Message.Copied({failed: true, id: read.trace.id}),
										onSuccess: () => Message.Copied({failed: false, id: read.trace.id})
									})
								)
						})
					)
				}
				if (message.id === 'dismissed') return back($, {dismissed: true})
				if (message.id === 'all-apps') {
					return navigate($, sourceSearch($.model.route.search, Option.none()))
				}
				const chosen = message.id
				if (chosen[0] === 'app:') return navigate($, sourceSearch($.model.route.search, Option.some(chosen[1])))
				if (chosen[0] === 'range:') return navigate($, searchForRange($.model, chosen[1], $.props.now))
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
			Back: $ => back($, {dismissed: false}),
			Copied: ($, message) => {
				if (!Option.contains(pickedTraceOf($.model), message.id)) return $.model
				return $.evolve({copyFailed: message.failed ? Option.some(message.id) : Option.none()})
			},
			Diagnostic: ($, message) =>
				Option.match(recordDiagnostic($.model.diagnostics, traceReadsOf($.model).diagnostics, message), {
					onNone: () => $.model,
					onSome: diagnostics => $.evolve({diagnostics})
				}),
			Group: ($, message) =>
				$.evolve({
					toggled: Array.contains($.model.toggled, message.id)
						? Array.filter($.model.toggled, id => id !== message.id)
						: Array.append($.model.toggled, message.id)
				}),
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
					return $.evolve({knownSources: [], opened: Option.none(), overview: message.result})
				}
				return $.evolve({
					knownSources: Option.match(AsyncResult.value(message.result), {
						onNone: () => $.model.knownSources,
						onSome: current => Array.map(current.apps, Struct.get('name'))
					}),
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
					$.evolve({...readsOnRoute($.model, message.route), copyFailed: Option.none(), route: message.route}),
					route => (routeDepth(route) ?? 0) > 0,
					$.model.route,
					message.route
				),
			Span: ($, message) =>
				Option.match(pickedTraceOf($.model), {
					onNone: () => $.model,
					onSome: trace => selectTrace($, trace, Option.some(message.locator))
				}),
			Trace: ($, message) => selectTrace($, message.id, Option.none()),
			TraceRead: ($, message) => {
				if (!Option.contains(pickedTraceOf($.model), message.id)) return $.model
				return $.evolve({trace: Option.some({id: message.id, result: message.result})})
			}
		}
	})
}
