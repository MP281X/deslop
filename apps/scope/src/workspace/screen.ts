import {Array, Function, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router} from 'effect/ui'
import type {Mount} from 'effect/ui'

import {chooseToolbar, type ToolbarActionOptions} from '@deslop/components/model'
import type {RouteIntent} from '@deslop/components/navigation'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {OpenUrl, readState} from '@deslop/runtime/client/shell'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {CopyTrace, ScopeRoute, listedOf, rangeOf, tracePath, type Search} from '#reads'

import {activityRead, homeSearch, listSearch, readsOnRoute, subscriptionsOf} from '#activity/screen.ts'
import {linksOf, operationHeading} from '#directory/screen.ts'
import {
	logSearch,
	appChoices,
	controls,
	directorySource,
	operationId,
	operationRows,
	parentSearch,
	routeDepth,
	select,
	sourceSearch,
	ACTIVITY_NOTICE,
	COPY_MENU,
	ExpireCopyFeedback,
	Message,
	Model,
	OVERVIEW_NOTICE,
	type OperationKey,
	diagnosticsFor,
	pickedTraceOf,
	searchForRange,
	selectionFor,
	traceReadOf,
	type scopeNavigation
} from '#operations/screen.ts'
import {TraceRead, type SpanId, type SpanLocator, type TraceId} from '#telemetry/contract.ts'
import type {LogDirection, LogScope} from '#telemetry/screen.ts'
import {changePage, diagnosticReads, recordDiagnostic, traceReadState} from '#telemetry/screen.ts'
import {resize, detailOf, runRow} from '#traces/screen.ts'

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

function traceOutOfDateOf(
	model: Model,
	overviewState: ReturnType<typeof readState>,
	traceReads: ReturnType<typeof traceReadState>
) {
	if (isSavedRead(model.overview)) return SAVED_VIEW
	if (Option.isSome(overviewState)) return undefined
	if (Option.contains(traceReads.traceState, 'stale') || Option.contains(traceReads.diagnosticState, 'stale')) {
		return 'Couldn’t refresh this trace'
	}
	return undefined
}

export function screenFor(options: {readonly iphone: boolean}, navigation: ReturnType<typeof scopeNavigation>) {
	type Step = Component.Step<Model, Message, never>
	function navigate($: Step, search: Search, intent: RouteIntent = 'change') {
		const command = navigation.issue(intent, $.model.route, ScopeRoute.Home({search}))
		if (!options.iphone) return $.run(command)
		if (rangeOf(search) !== rangeOf($.model.route.search)) {
			return $.evolve({interactiveRange: true, interactiveTrace: true}).run(command)
		}
		if (intent === 'select') return $.evolve({interactiveTrace: true}).run(command)
		return $.run(command)
	}
	function back($: Step, request: {readonly dismissed: boolean}) {
		return navigate(
			$,
			parentSearch($.model.route.search, {dismissed: request.dismissed, iphone: options.iphone}),
			'back'
		)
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
			copyFeedback: Option.none(),
			diagnostics: {span: Option.none(), trace: Option.none()},
			interactiveRange: false,
			interactiveTrace: false,
			knownSources: [],
			opened: Option.none(),
			overview: AsyncResult.initial(),
			picking: false,
			route: $.props.route,
			savedSignOut: false,
			trace: Option.none()
		}),
		parts: (p, model) => {
			const selected = selectionFor(model)
			const directory = directorySource(model.route.search)
			const operations = operationRows(AsyncResult.value(model.overview), directory)
			const active = Option.map(selected.activeKey, operationId)
			const trace = Option.map(selected.activeTrace, current => `trace:${current.id}`)
			const depth = routeDepth(model.route, options)
			const opened = (depth ?? 0) > 0
			const traces = Option.match(selected.activeOperation, {
				onNone: Array.empty,
				onSome: value => value.operation.traces
			})
			const read = traceReadOf(model)
			const timeline = AsyncResult.value(read)
			const diagnostics = diagnosticReads(timeline, selected.pickedSpan, model.diagnostics)
			const source = Option.orElse(selected.source, () => model.route.search.source)
			const actions = controls(rangeOf(model.route.search))
			const backActions: readonly ToolbarActionOptions[] =
				options.iphone && (depth ?? 0) > 1
					? [{id: 'back', label: 'Back', symbol: 'chevron.left'} satisfies ToolbarActionOptions]
					: Array.empty()
			const overviewState = readState([model.overview])
			const traceReads = traceReadState(read, diagnostics)
			const notFound = depth === undefined
			const listed = listedOf(model.route.search)
			const home = depth === 0 && !listed
			// The home draws from its own read and never waits on the operations'.
			const failure = Option.filter(
				overviewState,
				state => state === 'failed' && !home && Option.isNone(model.route.search.trace) && Option.isNone(timeline)
			)
			const placeActionsInDetail = opened && Option.isNone(failure)
			return {
				activeTrace: Option.getOrUndefined(trace),
				activity: Option.getOrUndefined(AsyncResult.value(model.activity)),
				activityLoading: AsyncResult.isInitial(model.activity),
				activityRange: model.activityRange,
				activityStatus: Option.getOrUndefined(Option.map(readState([model.activity]), state => ACTIVITY_NOTICE[state])),
				activityUnread: model.activityRange !== rangeOf(model.route.search) || !AsyncResult.isSuccess(model.activity),
				apps: appChoices(model.knownSources, directory),
				closePicker: p.part((el, event: string) => el.on(event, () => Message.Picker({open: false}))),
				copyFeedback: model.copyFeedback,
				defaultId: Option.getOrUndefined(active),
				depth: depth ?? 0,
				detail: detailOf({
					activeTrace: selected.activeTrace,
					chartWidth: model.chartWidth,
					diagnostics,
					failed: Option.contains(traceReads.traceState, 'failed'),
					loading: AsyncResult.isInitial(model.overview),
					now: p.props.now,
					operation: Option.map(selected.activeKey, key => key.name),
					pickedSpan: selected.pickedSpan,
					read
				}),
				detailToolbar: [
					...backActions,
					...pipe(
						timeline,
						Option.filter(TraceRead.isAnyOf(['Present'])),
						Option.map(() => COPY_MENU),
						Option.toArray
					),
					...(placeActionsInDetail
						? Array.map(actions, action => ({...action, repeatsList: !options.iphone}))
						: Array.empty())
				],
				diagnosticFailure: Option.contains(traceReads.diagnosticState, 'failed'),
				directorySource: directory,
				failure,
				inspecting: Option.isSome(selected.pickedSpan),
				interactiveRange: model.interactiveRange,
				interactiveTrace: model.interactiveTrace,
				links: linksOf(model.route.search, selected.activeKey),
				listed,
				loading: AsyncResult.isInitial(model.overview),
				logPage: p.part((el, event: string, scope: LogScope, direction: LogDirection) =>
					el.on(event, Message.LogPage({direction, scope}))
				),
				logTarget: p.part((el, event: string, id: TraceId, span: Option.Option<SpanId>) =>
					el.on(event, Message.LogTarget({span, trace: id}))
				),
				openLink: p.part((el, event: string, url: string) => el.on(event, Message.OpenLink({url}))),
				openOperation: p.part((el, event: string, key: OperationKey) =>
					el.on(event, Message.Operation({operation: key}))
				),
				openPicker: p.part((el, event: string, _id: string) => el.on(event, () => Message.Picker({open: true}))),
				operationHeading: operationHeading(selected.activeOperation),
				operations,
				outOfDate: isSavedRead(model.overview)
					? SAVED_VIEW
					: Option.getOrUndefined(Option.map(overviewState, state => OVERVIEW_NOTICE[state])),
				pickApp: p.part((el, event: string, id: string) => el.on(event, () => Message.Action({id}))),
				picking: model.picking,
				range: rangeOf(model.route.search),
				reads: readsOf(model, {home, notFound}, traceReads),
				resize: p.part((el, event: string) =>
					el.on(event, payload =>
						Option.getOrUndefined(Option.map(resize(event, payload), width => Message.Resize({width})))
					)
				),
				routeMissing: notFound || Option.exists(timeline, TraceRead.isAnyOf(['Missing'])),
				runs: Array.map(traces, item => runRow(item, p.props.now)),
				selectSpan: p.part((el, event: string, locator: SpanLocator) => el.on(event, Message.Span({locator}))),
				selection: {
					back: p.part((el, event: string) =>
						el.on(event, event === 'dismissed' ? Message.Action({id: 'dismissed'}) : Message.Back())
					),
					id: opened ? Option.orElseSome(active, Function.constant('trace')) : Option.none(),
					select: p.part((el, event: string, id: string) =>
						el.on(event, () => {
							if (String.startsWith(id, 'trace:')) {
								return pipe(
									Array.findFirst(traces, item => `trace:${item.id}` === id),
									Option.map(item => Message.Trace({id: item.id})),
									Option.getOrUndefined
								)
							}
							return pipe(
								Array.findFirst(operations, row => row.item.id === id),
								Option.map(row => Message.Operation({operation: row.key})),
								Option.getOrUndefined
							)
						})
					)
				},
				signOutAccount: pipe(
					AsyncResult.value(model.account),
					Option.filter(viewer => viewer.signOut),
					Option.match({onNone: () => model.savedSignOut || undefined, onSome: viewer => viewer.name})
				),
				source: Option.getOrUndefined(source),
				toolbar: {
					actions: options.iphone && placeActionsInDetail ? Array.empty() : actions,
					choose: p.part(chooseToolbar<Message>(Message.Action))
				},
				// The operations' Retry reaches the trace as well.
				traceOutOfDate: traceOutOfDateOf(model, overviewState, traceReads),
				watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount))
			}
		},
		subscriptions: $ => subscriptionsOf($.model, options),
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
										onFailure: () => Message.CopyFeedback({text: Option.some('Couldn’t copy trace link')}),
										onSuccess: () => Message.CopyFeedback({text: Option.some('Trace link copied')})
									})
								)
						})
					)
				}
				// The list opens over the home, so the overview goes back to the home as it was.
				if (message.id === 'operations') {
					return $.run(
						Command.asNoop(Router.push(ScopeRoute, ScopeRoute.Home({search: listSearch($.model.route.search)})))
					)
				}
				if (message.id === 'overview') return navigate($, homeSearch($.model.route.search), 'back')
				if (message.id === 'back' || message.id === 'dismissed') return back($, {dismissed: message.id === 'dismissed'})
				if (message.id === 'all-apps') {
					return navigate($.evolve({picking: false}), sourceSearch($.model.route.search, Option.none()))
				}
				if (String.startsWith(message.id, 'app:')) {
					return pipe(
						[...$.model.knownSources, ...Option.toArray($.model.route.search.source)],
						Array.findFirst(app => message.id === `app:${app}`),
						Option.match({
							onNone: () => $.model,
							onSome: app => navigate($.evolve({picking: false}), sourceSearch($.model.route.search, Option.some(app)))
						})
					)
				}
				if (String.startsWith(message.id, 'range:')) {
					return pipe(
						TimeFrame.literals,
						Array.findFirst(frame => message.id === `range:${frame}`),
						Option.match({
							onNone: () => $.model,
							onSome: value => navigate($, searchForRange($.model, value, $.props.now))
						})
					)
				}
				return pipe(
					selectionFor($.model).activeOperation,
					Option.flatMap(active =>
						Array.findFirst(active.operation.traces, current => message.id === `trace:${current.id}`)
					),
					Option.match({onNone: () => $.model, onSome: item => selectTrace($, item.id, Option.none())})
				)
			},
			Activity: ($, message) => {
				if (message.range !== rangeOf($.model.route.search)) return $.model
				return $.evolve(activityRead($.model, message))
			},
			Back: $ => back($, {dismissed: false}),
			CopyFeedback: ($, message) => {
				const step = $.evolve({copyFeedback: message.text})
				if (Option.isNone(message.text)) return step.model
				return step.run(ExpireCopyFeedback.make({}))
			},
			Diagnostic: ($, message) =>
				Option.match(recordDiagnostic($.model.diagnostics, diagnosticsFor($.model), message), {
					onNone: () => $.model,
					onSome: diagnostics => $.evolve({diagnostics})
				}),
			LogPage: ($, message) =>
				Option.match(changePage($.model.diagnostics, diagnosticsFor($.model), message), {
					onNone: () => $.model,
					onSome: diagnostics => $.evolve({diagnostics})
				}),
			LogTarget: ($, message) => navigate($, logSearch($.model.route.search, message), 'select'),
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
					return $.evolve({knownSources: [], opened: Option.none(), overview: message.result, picking: false})
				}
				const selection = selectionFor({...$.model, overview: message.result})
				return $.evolve({
					knownSources: Option.match(AsyncResult.value(message.result), {
						onNone: () => $.model.knownSources,
						onSome: current => Array.map(current.apps, app => app.name)
					}),
					opened: Option.isSome($.model.route.search.source)
						? $.model.opened
						: Option.orElse($.model.opened, () => selection.source),
					overview: message.result
				})
			},
			Picker: ($, message) => $.evolve({picking: message.open}),
			Resize: ($, message) => {
				if (message.width === $.model.chartWidth) return $.model
				return $.evolve({chartWidth: message.width})
			},
			Route: ($, message) =>
				slide(
					$.evolve({...readsOnRoute($.model, message.route), route: message.route}),
					route => (routeDepth(route, options) ?? 0) > 0,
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
