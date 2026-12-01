import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {Mount, View} from '@effect/ui'

import {Array, Boolean, DateTime, Effect, Function, Option, Predicate, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {OpenUrl, Shell, observeRead, readState, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {CopyTrace, ScopeReadFailure, ScopeReads, ScopeRoute, levelOf, rangeOf, tracePath} from '#reads'
import type {Search} from '#reads'

import {
	OperationKey,
	activeOperationId,
	appChoices,
	controls,
	operationRows,
	select,
	selectionOf,
	shownSearch,
	sourceSearch
} from '#operations/screen.ts'
import {AppName, Overview, SpanLocator, TraceId, TraceRead, rangeStart} from '#telemetry/contract.ts'
import {
	DiagnosticStates,
	DiagnosticUpdate,
	LogDirection,
	LogScope,
	changePage,
	detailOf,
	diagnosticReads,
	diagnosticSubscriptions,
	recordDiagnostic,
	traceMenu,
	traceReadState,
	traceRow
} from '#traces/screen.ts'

const COPY_MENU = {
	id: 'trace-menu',
	label: 'Trace options',
	menu: [{id: 'copy-trace', label: 'Copy trace link'}],
	symbol: 'ellipsis'
} satisfies ToolbarAction

const OVERVIEW_NOTICE = {failed: 'Couldn’t load operations', stale: 'Couldn’t refresh operations'}

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
const OverviewRead = AsyncResult.Schema({error: ScopeReadFailure, success: Overview})
const TimelineResult = AsyncResult.Schema({error: ScopeReadFailure, success: TraceRead})

type Model = typeof Model.Type
const Model = Schema.Struct({
	account: AccountRead,
	chartWidth: Schema.Finite,
	copyFeedback: Schema.UndefinedOr(Schema.String),
	diagnostics: DiagnosticStates,
	history: Schema.Array(ScopeRoute),
	historyIndex: Schema.Int,
	knownSources: Schema.Array(AppName),
	opened: Schema.Option(AppName),
	overview: OverviewRead,
	picking: Schema.Boolean,
	route: ScopeRoute,
	trace: Schema.optionalKey(Schema.Struct({id: TraceId, result: TimelineResult}))
})

type Message = typeof Message.Type
const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	Action: {id: Schema.String},
	Back: {},
	CopyFeedback: {text: Schema.optionalKey(Schema.String)},
	Diagnostic: DiagnosticUpdate.fields,
	LogPage: {direction: LogDirection, scope: LogScope},
	OpenLink: {url: Schema.String},
	Operation: {operation: OperationKey},
	Overview: {range: TimeFrame, result: OverviewRead},
	Picker: {open: Schema.Boolean},
	Resize: {width: Schema.Finite},
	Route: {route: ScopeRoute},
	Span: {locator: SpanLocator},
	Trace: {id: TraceId},
	TraceRead: {id: TraceId, result: TimelineResult}
})

type HistoryMode = typeof HistoryMode.Type
const HistoryMode = Schema.Literals(['push', 'replace'])
type Step = Component.Step<Model, Message, never>

const ExpireCopyFeedback = Command.make('Scope/ExpireCopyFeedback', {args: {}}, () =>
	Effect.as(Effect.sleep('3 seconds'), Message.CopyFeedback({}))
)

function selectionFor(model: Model) {
	return selectionOf(AsyncResult.value(model.overview), {
		...model.route.search,
		source: Option.orElse(model.route.search.source, () => model.opened)
	})
}

function pickedTraceOf(model: Model) {
	return Option.map(selectionFor(model).activeTrace, trace => trace.id)
}

function traceReadOf(model: Model) {
	const id = pickedTraceOf(model)
	if (model.trace !== undefined && Option.contains(id, model.trace.id)) return model.trace.result
	return AsyncResult.initial()
}

function diagnosticsFor(model: Model) {
	return diagnosticReads(AsyncResult.value(traceReadOf(model)), selectionFor(model).pickedSpan, model.diagnostics)
}

function openedSearch(model: Model) {
	return shownSearch(model.route.search, selectionFor(model).source)
}

function navigate($: Step, search: Search, history: HistoryMode = 'replace') {
	const route = {...$.model.route, search}
	if (ScopeRoute.print(route) === ScopeRoute.print($.model.route)) return $.model
	const index = $.model.historyIndex
	const nextHistory = Boolean.match(history === 'push', {
		onFalse: () =>
			Array.map($.model.history, (entry, position) => {
				if (position === index) return route
				return entry
			}),
		onTrue: () => pipe($.model.history, Array.take(index + 1), Array.append(route))
	})
	return $.evolve({history: nextHistory}).run(
		Command.asNoop(Router.patchSearch(ScopeRoute, $.model.route, search, {history}))
	)
}

function selectTrace($: Step, iphone: boolean, trace: TraceId, span: Option.Option<SpanLocator>) {
	const selection = selectionFor($.model)
	const pane = Option.match(span, {
		onNone: Function.constant('Trace' as const),
		onSome: Function.constant('Span' as const)
	})
	const search = Option.match(selection.activeKey, {
		onNone: () => ({...$.model.route.search, pane: Option.some(pane), span, trace: Option.some(trace)}),
		onSome: operation => select($.model.route.search, {operation, spanId: span, traceId: Option.some(trace)}, pane)
	})
	if (levelOf(search, iphone) > levelOf($.model.route.search, iphone)) return navigate($, search, 'push')
	return navigate($, search)
}

function parentSearch(search: Search, iphone: boolean, dismissed: boolean) {
	if (!dismissed) {
		if (Option.isSome(search.span)) return {...search, pane: Option.some('Trace' as const), span: Option.none()}
		if (iphone && Option.isSome(search.trace) && Option.isSome(search.operation)) {
			return {...search, pane: Option.some('Traces' as const), trace: Option.none()}
		}
	}
	return {
		...search,
		operation: Option.none(),
		pane: Option.none(),
		side: Option.none(),
		span: Option.none(),
		trace: Option.none()
	}
}

function back($: Step, iphone: boolean, dismissed = false) {
	const parent = parentSearch($.model.route.search, iphone, dismissed)
	const level = levelOf(parent, iphone)
	const matches = pipe(
		$.model.history,
		Array.get($.model.historyIndex - 1),
		Option.exists(previous => {
			if (rangeOf(previous.search) !== rangeOf(parent) || levelOf(previous.search, iphone) !== level) return false
			const selection = selectionFor({...$.model, route: previous})
			if (!Option.contains(parent.source, Option.getOrUndefined(selection.source))) return false
			if (level === 0) return true
			return (
				Option.exists(
					selection.activeKey,
					key => Option.contains(parent.operation, key.name) && Option.contains(parent.side, key.runtime)
				) &&
				Option.match(parent.trace, {
					onNone: Function.constTrue,
					onSome: trace => Option.contains(pickedTraceOf({...$.model, route: previous}), trace)
				})
			)
		})
	)
	if (matches) return $.run(Command.asNoop(Router.Back.make({})))
	return navigate($, parent)
}

function searchForRange(model: Model, range: TimeFrame, now: DateTime.Utc) {
	const cutoff = rangeStart(range, now)
	const current = openedSearch(model)
	if (Option.isSome(current.trace)) return {...current, range: Option.some(range)}
	const keepTrace = Option.exists(
		selectionFor(model).activeTrace,
		trace => !Option.exists(trace.summary, summary => DateTime.isLessThan(summary.start, cutoff))
	)
	if (keepTrace) return {...current, range: Option.some(range)}
	return {
		...current,
		pane: Option.map(current.pane, Function.constant('Traces' as const)),
		range: Option.some(range),
		span: Option.none(),
		trace: Option.none()
	}
}

// One screen per host: the iPhone shows an operation's traces, a trace and a span on pages of their own.
function screenFor(iphone: boolean) {
	return Component.define({
		message: Message,
		model: Model,
		name: 'Scope',
		props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: ScopeRoute})
	}).make({
		init: $ => ({
			account: AsyncResult.initial(),
			chartWidth: 0,
			copyFeedback: undefined,
			diagnostics: {},
			history: [$.props.route],
			historyIndex: 0,
			knownSources: [],
			opened: Option.none(),
			overview: AsyncResult.initial(),
			picking: false,
			route: $.props.route
		}),
		parts: (p, model) => {
			const selected = selectionFor(model)
			const operations = operationRows(AsyncResult.value(model.overview), selected.source)
			const active = activeOperationId(selected.activeKey)
			const trace = Option.map(selected.activeTrace, current => `trace:${current.id}`)
			const opened = levelOf(model.route.search, iphone) > 0
			const traces = Option.match(selected.activeOperation, {
				onNone: Array.empty,
				onSome: value => value.operation.traces
			})
			const read = traceReadOf(model)
			const timeline = AsyncResult.value(read)
			const diagnostics = diagnosticReads(timeline, selected.pickedSpan, model.diagnostics)
			const source = Option.orElse(selected.source, () => model.route.search.source)
			const actions = controls(rangeOf(model.route.search))
			const backActions: readonly ToolbarAction[] = Boolean.match(iphone && levelOf(model.route.search, iphone) > 1, {
				onFalse: Array.empty,
				onTrue: () => [{id: 'back', label: 'Back', symbol: 'chevron.left'} satisfies ToolbarAction]
			})
			const overviewState = readState([model.overview])
			const traceReads = traceReadState(read, diagnostics)
			const failure = Option.filter(
				overviewState,
				state => state === 'failed' && Option.isNone(model.route.search.trace) && Option.isNone(timeline)
			)
			const notFound = ScopeRoute.isAnyOf(['NotFound'])(model.route)
			const placeActionsInDetail = opened && Option.isNone(failure)
			return {
				activeTrace: Option.getOrUndefined(trace),
				apps: appChoices(model.knownSources, source),
				closePicker: p.part((el, event: string) => el.on(event, () => Message.Picker({open: false}))),
				copyFeedback: model.copyFeedback,
				defaultId: Option.getOrUndefined(active),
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
					...traceMenu(traces, trace, p.props.now),
					...pipe(
						timeline,
						Option.filter(TraceRead.isAnyOf(['Present'])),
						Option.map(() => COPY_MENU),
						Option.toArray
					),
					...Boolean.match(placeActionsInDetail, {
						onFalse: Array.empty,
						onTrue: () => Array.map(actions, action => ({...action, repeatsList: !iphone}))
					})
				],
				diagnosticFailure: Option.contains(traceReads.diagnosticState, 'failed'),
				failure,
				loading: AsyncResult.isInitial(model.overview),
				logPage: p.part((el, event: string, scope: LogScope, direction: LogDirection) =>
					el.on(event, Message.LogPage({direction, scope}))
				),
				openLink: p.part((el, event: string, url: string) => el.on(event, Message.OpenLink({url}))),
				openPicker: p.part((el, event: string, _id: string) => el.on(event, () => Message.Picker({open: true}))),
				operations,
				outOfDate: Option.getOrUndefined(Option.map(overviewState, state => OVERVIEW_NOTICE[state])),
				pickApp: p.part((el, event: string, id: string) => el.on(event, () => Message.Action({id}))),
				picking: model.picking,
				range: rangeOf(model.route.search),
				reads: Boolean.match(notFound, {
					onFalse: () => [model.account, model.overview, ...traceReads.signInReads],
					onTrue: () => []
				}),
				resize: p.part((el, event: string) =>
					el.on(event, payload => {
						if (
							Predicate.hasProperty(payload, 'layout') &&
							Predicate.hasProperty(payload.layout, 'width') &&
							Predicate.isNumber(payload.layout.width)
						) {
							return Message.Resize({width: payload.layout.width})
						}
						return undefined
					})
				),
				routeMissing:
					notFound ||
					(Option.isSome(model.route.search.span) && Option.isNone(model.route.search.trace)) ||
					Option.exists(timeline, TraceRead.isAnyOf(['Missing'])),
				selectSpan: p.part((el, event: string, locator: SpanLocator) => el.on(event, Message.Span({locator}))),
				selection: {
					back: p.part((el, event: string) =>
						el.on(
							event,
							Boolean.match(event === 'dismissed', {
								onFalse: Message.Back,
								onTrue: () => Message.Action({id: 'dismissed'})
							})
						)
					),
					id: Boolean.match(opened, {
						onFalse: Function.constUndefined,
						onTrue: () => Option.getOrElse(active, Function.constant('trace'))
					}),
					select: p.part((el, event: string, id: string) =>
						el.on(event, () => {
							if (String.startsWith('trace:')(id)) {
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
				signOutAccount: Option.getOrUndefined(Option.filter(AsyncResult.value(model.account), viewer => viewer.signOut))
					?.name,
				source: Option.getOrUndefined(source),
				toolbar: {
					actions: Boolean.match(iphone && placeActionsInDetail, {onFalse: () => actions, onTrue: Array.empty}),
					choose: p.part(chooseToolbar<Message>(Message.Action))
				},
				// The operations' Retry reaches the trace as well.
				traceOutOfDate: Boolean.match(
					Option.isNone(overviewState) &&
						(Option.contains(traceReads.traceState, 'stale') || Option.contains(traceReads.diagnosticState, 'stale')),
					{onFalse: Function.constUndefined, onTrue: Function.constant('Couldn’t refresh this trace')}
				),
				traces: Array.map(traces, item => traceRow(item, p.props.now)),
				watch: p.part((el, mount: Mount.Issued<Message, never, unknown, never>) => el.onMount(mount))
			}
		},
		subscriptions: $ => {
			const trace = Option.getOrUndefined(pickedTraceOf($.model))
			return [
				Subscription.make(
					'Scope/Account',
					observeRead(
						Shell.useSync(shell => shell.account),
						result => Message.Account({result})
					)
				),
				...diagnosticSubscriptions(diagnosticsFor($.model), Message.Diagnostic),
				Subscription.make('Scope/Overview', rangeOf($.model.route.search), range =>
					observeRead(
						ScopeReads.useSync(reads => reads.overview(range)),
						result => Message.Overview({range, result})
					)
				),
				trace !== undefined &&
					Subscription.make('Scope/Trace', trace, id =>
						observeRead(
							ScopeReads.useSync(reads => reads.trace(id)),
							result => Message.TraceRead({id, result})
						)
					),
				Router.subscription(ScopeRoute, $.model.route, route => Message.Route({route}))
			]
		},
		update: {
			Account: ($, message) => $.evolve({account: message.result}),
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
										onFailure: () => Message.CopyFeedback({text: 'Couldn’t copy trace link'}),
										onSuccess: () => Message.CopyFeedback({text: 'Trace link copied'})
									})
								)
						})
					)
				}
				if (message.id === 'back' || message.id === 'dismissed') return back($, iphone, message.id === 'dismissed')
				if (String.startsWith('app:')(message.id)) {
					return pipe(
						$.model.knownSources,
						Array.findFirst(app => message.id === `app:${app}`),
						Option.match({
							onNone: () => $.model,
							onSome: app => navigate($.evolve({picking: false}), sourceSearch(openedSearch($.model), app))
						})
					)
				}
				if (String.startsWith('range:')(message.id)) {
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
					Option.match({onNone: () => $.model, onSome: item => selectTrace($, iphone, item.id, Option.none())})
				)
			},
			Back: $ => {
				if (ScopeRoute.isAnyOf(['NotFound'])($.model.route)) {
					return $.run(Command.asNoop(Router.Replace.make({route: ScopeRoute.Home({search: $.model.route.search})})))
				}
				return back($, iphone)
			},
			CopyFeedback: ($, message) => {
				const step = $.evolve({copyFeedback: message.text})
				if (message.text === undefined) return step.model
				return step.run(ExpireCopyFeedback.make({}))
			},
			Diagnostic: ($, message) => {
				const diagnostics = recordDiagnostic($.model.diagnostics, diagnosticsFor($.model), message)
				if (diagnostics === undefined) return $.model
				return $.evolve({diagnostics})
			},
			LogPage: ($, message) => {
				const page = diagnosticsFor($.model)[message.scope]
				if (page === undefined) return $.model
				return $.evolve({diagnostics: {...$.model.diagnostics, [message.scope]: changePage(page, message.direction)}})
			},
			OpenLink: ($, message) => $.run(Command.asNoop(OpenUrl.make({url: message.url}))),
			Operation: ($, message) => {
				const search = select(
					$.model.route.search,
					{operation: message.operation, spanId: Option.none(), traceId: Option.none()},
					'Traces'
				)
				if (levelOf($.model.route.search) === 0) return navigate($, search, 'push')
				return navigate($, search)
			},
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
					opened: Boolean.match(Option.isSome($.model.route.search.source), {
						onFalse: () => Option.orElse($.model.opened, () => selection.source),
						onTrue: () => $.model.opened
					}),
					overview: message.result
				})
			},
			Picker: ($, message) => $.evolve({picking: message.open}),
			Resize: ($, message) => {
				if (message.width === $.model.chartWidth) return $.model
				return $.evolve({chartWidth: message.width})
			},
			Route: ($, message) => {
				const routeUrl = ScopeRoute.print(message.route)
				const history = $.model.history
				const known = Array.findFirstIndex(history, previous => ScopeRoute.print(previous) === routeUrl)

				return slide(
					$.evolve({
						history: Option.match(known, {onNone: () => [message.route], onSome: () => history}),
						historyIndex: Option.getOrElse(known, Function.constant(0)),
						overview: Boolean.match(rangeOf($.model.route.search) === rangeOf(message.route.search), {
							onFalse: () => AsyncResult.initial(),
							onTrue: () => $.model.overview
						}),
						route: message.route
					}),
					route => levelOf(route.search, iphone) > 0,
					$.model.route,
					message.route
				)
			},
			Span: ($, message) =>
				Option.match(pickedTraceOf($.model), {
					onNone: () => $.model,
					onSome: trace => selectTrace($, iphone, trace, Option.some(message.locator))
				}),
			Trace: ($, message) => selectTrace($, iphone, message.id, Option.none()),
			TraceRead: ($, message) => {
				if (!Option.contains(pickedTraceOf($.model), message.id)) return $.model
				return $.evolve({trace: {id: message.id, result: message.result}})
			}
		}
	})
}

export type ScopeScreen = Omit<AppScreen<Component.Headless.Parts<ReturnType<typeof screenFor>>>, 'toolbar'> & {
	readonly toolbar: ToolbarOptions
}

function toolbarOf(screen: ScopeScreen) {
	const toolbar = screen.toolbar
	if (screen.signOutAccount === undefined) return toolbar
	const signOut = screen.accountSignOut
	return {
		actions: [
			{
				id: 'options',
				label: 'Scope controls',
				menu: [
					{disabled: true, id: 'account', label: `@${screen.signOutAccount}`},
					{disabled: signOut.pending, id: 'sign-out', label: 'Sign out', symbol: 'rectangle.portrait.and.arrow.right'}
				],
				symbol: 'ellipsis'
			},
			...toolbar.actions
		],
		choose: (el, event, idOf) =>
			signOut.press(
				toolbar.choose(el, event, payload =>
					Option.getOrUndefined(Option.liftPredicate(idOf(payload), id => id !== 'sign-out'))
				),
				event,
				payload => idOf(payload) === 'sign-out'
			)
	} satisfies ToolbarOptions
}

export function scopeApp(iphone: boolean) {
	const app = shellApp({
		every: '30 seconds',
		missing: 'Page not found',
		name: 'Scope',
		props: Schema.Struct({route: ScopeRoute}),
		screen: screenFor(iphone)
	})
	return function App<V extends View.Elements, R>(
		elements: View.Vocabulary<V>,
		view: (h: View.WithTags<never, unknown, V>, screen: ScopeScreen) => View.Content<never, R>
	) {
		return app(elements, (h, screen) => view(h, {...screen, toolbar: toolbarOf(screen)}))
	}
}

// The page measures the waterfall's width, which sizes its bars.
export function resized(width: number) {
	return Message.Resize({width})
}
