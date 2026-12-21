import {Array, Equal, Function, HashSet, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component} from 'effect/ui'

import {SERVICE_NAMES} from '@deslop/components/apps'
import {noneWithin} from '@deslop/components/format'
import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {RouteIntent} from '@deslop/components/navigation'
import {PaneRead} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import type {PickOptions} from '@deslop/components/range'
import {sectionOf} from '@deslop/components/sections'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	RANGE,
	ScopeRoute,
	appOf,
	keptNotice,
	paneRead,
	rangeOf,
	canvasSearch,
	readProblem,
	routeQueryOf,
	type Search
} from '#reads'

import {subscriptionsOf} from '#activity/screen.ts'
import {SECTIONS, Section, appTitle, heatOf, routeChart} from '#activity/shared.ts'
import {canvasRoutes, defaultSearch, linksOf, lookOf, routeHeading, shownSearch, slowestOf} from '#directory/screen.ts'
import {chosenMetric, metricRows, metricReadOf, metricSearch, metricStateOf, metricsUpdate} from '#metrics/screen.ts'
import {
	logSearch,
	parentSearch,
	routeDepth,
	select,
	Message,
	Model,
	traceReadsOf,
	traceSearch,
	type scopeNavigation
} from '#operations/screen.ts'
import {AppName, OperationKey, TraceRead, type LogId, type SpanId, type TraceId} from '#telemetry/contract.ts'
import type {LogScope} from '#telemetry/screen.ts'
import {changePage, recordDiagnostic, traceReadState} from '#telemetry/screen.ts'
import {detailOf, detailReadOf, runsOf} from '#traces/screen.ts'

// The pick menu's choice of every app, beside each app by its name.
const ALL_APPS = 'all'

export type AppPick = typeof AppPick.Type
export const AppPick = Schema.Union([Schema.Literal(ALL_APPS), AppName])

// The runs of the route open, while they are what was asked for.
function runsReadOf(model: Model) {
	return pipe(
		model.runs,
		Option.filter(read =>
			Option.contains(routeQueryOf(AsyncResult.value(model.overview), model.route.search), read.query)
		),
		Option.match({onNone: () => AsyncResult.initial(), onSome: Struct.get('result')})
	)
}

// The reads the route needs: a page that is not found reads nothing.
function readsOf(model: Model, route: {readonly notFound: boolean}, traceReads: ReturnType<typeof traceReadState>) {
	if (route.notFound) return []
	return [
		model.account,
		model.errors,
		model.metrics,
		model.overview,
		model.history,
		runsReadOf(model),
		...traceReads.signInReads
	]
}

// A run no longer shown lets its log lines go, whatever put another in its place.
function linesOf(model: Model, next: Model) {
	if (Equal.equals(shownSearch(model).trace, shownSearch(next).trace)) return {}
	return {diagnostics: {span: Option.none(), trace: Option.none()}}
}

// A route's row: its telling run, the route's runs one Back behind it.
function routeRun(row: {readonly key: OperationKey; readonly run: TraceId}) {
	return Message.RouteRun({operation: row.key, trace: Option.some(row.run)})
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
			besideShown: false,
			diagnostics: {span: Option.none(), trace: Option.none()},
			errors: AsyncResult.initial(),
			history: AsyncResult.initial(),
			log: Option.none(),
			metric: Option.none(),
			metrics: AsyncResult.initial(),
			overview: AsyncResult.initial(),
			route: $.props.route,
			runs: Option.none(),
			savedSignOut: false,
			trace: Option.none(),
			tracePageIndex: 0
		}),
		parts: (p, model) => {
			const traced = traceReadsOf(model, shownSearch(model))
			const section = 'overview' as const
			const depth = routeDepth(model.route)
			const notFound = Predicate.isUndefined(depth)

			const routes = canvasRoutes(model)
			const routeNoun = Option.isSome(model.route.search.failures) ? 'failed routes' : 'routes'
			const look = lookOf(routes)
			const slowest = slowestOf(routes)
			const pinned = HashSet.fromIterable(Array.map(slowest, Struct.get('id')))

			const openApp = appOf(model.route.search)
			const runs = runsReadOf(model)
			const traceReads = traceReadState(traced.read, traced.diagnostics)
			const listRead = paneRead(model.overview, 'routes')
			const overviewNotice = keptNotice(model.overview)
			const metrics = metricStateOf(model)
			const activeRow = Option.flatMap(traced.selected.activeKey, key =>
				Array.findFirst(routes, row => OperationKey.id(row.key) === OperationKey.id(key))
			)
			const detail = detailOf({
				activeTrace: traced.selected.activeTrace,
				diagnostics: traced.diagnostics,
				failed: Option.contains(traceReads.traceState, 'failed'),
				loading: PaneRead.is('Loading')(listRead),
				read: traced.read,
				unavailable: AsyncResult.isFailure(model.overview)
			})
			return {
				activeRow,
				// The section chosen in the iPhone's section menu, by its id.
				chooseSection: p.part(chooseToolbar(Section, choice => Message.Section({section: choice.id}))),
				// The row a native list's selection opens: a route’s run or a metric; none after Back.
				chosen: p.part(
					chooseRow<Message>({
						back: Message.Action({id: 'dismissed'}),
						open: id =>
							pipe(
								Array.findFirst(routes, row => row.id === id),
								Option.map(routeRun),
								Option.orElse(() => chosenMetric(id, AsyncResult.value(model.metrics)))
							)
					})
				),
				clearFailures: p.part((el, event: string) => el.on(event, Message.ClearFailures())),
				// Whether the Overview has a route to show beside it before a tap.
				defaultReady: (depth ?? 0) === 0 && (PaneRead.is('Loading')(listRead) || Array.isReadonlyArrayNonEmpty(routes)),
				// Whether the detail shows the first route needing a look, beside an Overview with nothing chosen.
				defaultShown: Option.isSome(defaultSearch(model)),
				depth: depth ?? 0,
				detail,
				detailRead: detailReadOf(detail, {
					listRead,
					opened: (depth ?? 0) > 0,
					stale: Predicate.isNotUndefined(overviewNotice),
					traceRead: paneRead(traced.read, 'this run')
				}),
				errorProblem: Option.isNone(AsyncResult.value(model.errors)) ? readProblem(model.errors) : undefined,
				errors: Option.getOrElse(AsyncResult.value(model.errors), () => []),
				errorsLoading: AsyncResult.isInitial(model.errors),
				failures: Option.isSome(model.route.search.failures),
				heat: Option.map(AsyncResult.value(model.history), history => heatOf(history, openApp)),
				historyRead: paneRead(model.history, 'runs'),
				links: linksOf(model.route.search),
				log: model.log,
				// The next page of a scope's entries: the web's last line coming into view, the iPhone's last row coming on screen.
				logPage: p.part((el, event: string, scope: LogScope) => el.on(event, Message.LogPage({scope}))),
				logTarget: p.part((el, event: string, log: LogId, id: TraceId, span: Option.Option<SpanId>) =>
					el.on(event, Message.LogTarget({log, span, trace: id}))
				),
				look,
				metricProblem: Option.isNone(AsyncResult.value(model.metrics)) ? readProblem(model.metrics) : undefined,
				noRoutes:
					Array.isReadonlyArrayEmpty(routes) && PaneRead.is('Ready')(listRead)
						? noneWithin(routeNoun, rangeOf(model.route.search))
						: undefined,
				notice:
					keptNotice(traced.read) ??
					Option.getOrUndefined(Option.map(traced.diagnostics.trace, page => keptNotice(page.result))) ??
					keptNotice(runs) ??
					overviewNotice ??
					keptNotice(model.history) ??
					keptNotice(model.errors) ??
					Option.getOrUndefined(metrics.metric)?.notice ??
					metrics.metricsNotice,
				overviewRead: listRead,
				// Include quiet apps even before the first history arrives.
				pick: {
					choices: pipe(
						SERVICE_NAMES,
						Array.map(name => ({id: AppName.make(name), label: appTitle(name)})),
						Array.prepend({id: ALL_APPS, label: 'All apps'})
					),
					choose: p.part(
						chooseToolbar(AppPick, choice =>
							Message.PickApp({
								app: Option.filter(Option.some(choice.id), (name): name is AppName => name !== ALL_APPS)
							})
						)
					),
					name: 'App',
					selected: Option.getOrElse(openApp, () => ALL_APPS),
					symbol: 'square.stack.3d.up'
				} satisfies PickOptions,
				// Another span from the time switch, on the web and the iPhone.
				pickRange: p.part(chooseToolbar(Range, choice => Message.PickRange({range: choice.id}))),
				wide: model.besideShown,
				...metrics,
				metricRows: metricRows(Option.fromUndefinedOr(metrics.metrics), openApp),

				openApp,
				openLink: p.part((el, event: string, url: string) => el.on(event, Message.OpenLink({url}))),
				openMetric: p.part((el, event: string, key: {app: AppName; name: string}) =>
					el.on(event, Message.Metric({app: key.app, name: key.name}))
				),
				// A route's row: its telling run.
				openRoute: p.part((el, event: string, row: {readonly key: OperationKey; readonly run: TraceId}) =>
					el.on(event, routeRun(row))
				),
				openRuns: p.part((el, event: string, operation: OperationKey) =>
					el.on(event, Message.RouteRun({operation, trace: Option.none()}))
				),
				other: Array.filter(routes, row => !row.failing && !HashSet.has(pinned, row.id)),
				pendingTitle: pipe(
					activeRow,
					Option.map(row => (Option.isSome(traced.id) ? row.key.name : row.name)),
					Option.orElse(() => model.route.search.operation),
					Option.getOrElse(Function.constant(''))
				),
				range: rangeOf(model.route.search),
				reads: readsOf(model, {notFound}, traceReads),
				// The route open, with its runs: the failed first, then the slowest.
				route: model.route,
				routeDetail: Option.map(Option.all({operation: traced.selected.activeOperation, row: activeRow}), found => ({
					...routeHeading(found.row, found.operation.operation),
					// Its p95 in each slot of the range against its usual, in a surface's own inks.
					chart: (palette: {readonly error: string; readonly progress: string; readonly warning: string}) =>
						routeChart(AsyncResult.value(runs), palette),
					read: paneRead(runs, 'runs'),
					row: found.row,
					runs: runsOf(
						Option.match(AsyncResult.value(runs), {onNone: Array.empty, onSome: Struct.get('traces')}),
						p.props.now,
						model.route.search.operation
					)
				})),
				routeMissing: notFound || Option.exists(AsyncResult.value(traced.read), TraceRead.isAnyOf(['Missing'])),
				routes,

				section,
				selection: {
					back: p.part((el, event: string) => el.on(event, Message.Back())),
					// The list's row whose detail is shown: the route, the metric, or beside the Overview the first route needing a look.
					id: pipe(
						activeRow,
						Option.map(Struct.get('id')),
						Option.orElse(() =>
							Option.map(
								Option.all({app: model.route.search.source, name: model.route.search.metric}),
								metric => `metric:${metric.app}:${metric.name}`
							)
						)
					),
					select: p.part((el, event: string, id: TraceId) => el.on(event, Message.Trace({id})))
				},
				showSection: p.part((el, event: string, chosen: Section) => el.on(event, Message.Section({section: chosen}))),
				signedIn: signedIn({account: AsyncResult.value(model.account), saved: model.savedSignOut}),
				slowest,
				// The section's large title.
				title: sectionOf(SECTIONS, section).label,

				toolbar: {actions: [], choose: p.part(chooseToolbar(Action, Message.Action))},
				turnTrace: p.part((el, event: string, page: number) => el.on(event, Message.TracePage({page})))
			}
		},
		subscriptions: $ => subscriptionsOf($.model),
		update: {
			Account: ($, message) => $.evolve({account: message.result, savedSignOut: message.savedSignOut}),
			Action: $ => back($, {dismissed: true}),
			Back: $ => back($, {dismissed: false}),
			BesideShown: ($, message) =>
				$.evolve({besideShown: message.visible, ...linesOf($.model, {...$.model, besideShown: message.visible})}),
			ClearFailures: $ => navigate($, {...$.model.route.search, failures: Option.none()}),
			Diagnostic: ($, message) =>
				Option.match(
					recordDiagnostic($.model.diagnostics, traceReadsOf($.model, shownSearch($.model)).diagnostics, message),
					{onNone: () => $.model, onSome: diagnostics => $.evolve({diagnostics})}
				),
			// An answer over another span than the one chosen never stands under its name.
			Errors: ($, message) =>
				message.query.range === rangeOf($.model.route.search) &&
				Equal.equals(message.query.app, appOf($.model.route.search))
					? $.evolve({errors: message.result})
					: $.model,
			History: ($, message) =>
				message.range === rangeOf($.model.route.search) ? $.evolve({history: message.result}) : $.model,
			LogPage: ($, message) =>
				Option.match(
					changePage($.model.diagnostics, traceReadsOf($.model, shownSearch($.model)).diagnostics, message),
					{onNone: () => $.model, onSome: diagnostics => $.evolve({diagnostics})}
				),
			LogTarget: ($, message) =>
				navigate($.evolve({log: Option.some(message.log)}), logSearch($.model.route.search, message), 'select'),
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
			Overview: ($, message) => {
				// An answer over another span than the one chosen never stands under its name.
				if (message.range !== rangeOf($.model.route.search)) return $.model
				return $.evolve({overview: message.result, ...linesOf($.model, {...$.model, overview: message.result})})
			},
			PickApp: ($, message) => navigate($, {...canvasSearch($.model.route.search.range), app: message.app}),
			PickRange: ($, message) =>
				navigate($, {...$.model.route.search, range: Option.liftPredicate(message.range, range => range !== RANGE)}),
			Route: ($, message) => {
				// The run read stays while the detail still shows it, the URL's own or the one beside an Overview with nothing chosen: its read does not start again.
				const shown = shownSearch({...$.model, route: message.route}).trace
				return slide(
					$.evolve({
						// Another span reads its figures afresh: the last span's never stand under the new one's name.
						...(rangeOf($.model.route.search) !== rangeOf(message.route.search) && {
							errors: AsyncResult.initial(),
							history: AsyncResult.initial(),
							metrics: AsyncResult.initial(),
							overview: AsyncResult.initial()
						}),
						...(!Equal.equals(appOf($.model.route.search), appOf(message.route.search)) && {
							errors: AsyncResult.initial()
						}),
						...linesOf($.model, {...$.model, route: message.route}),
						log: Option.filter(
							$.model.log,
							() => Option.isSome(message.route.search.trace) && Option.isNone(message.route.search.operation)
						),
						route: message.route,
						trace: Option.filter($.model.trace, trace => Option.contains(shown, trace.id)),
						tracePageIndex: Equal.equals(shownSearch($.model).trace, shown) ? $.model.tracePageIndex : 0
					}),
					route => (routeDepth(route) ?? 0) > 0,
					$.model.route,
					message.route
				)
			},
			RouteRead: ($, message) =>
				Option.contains(routeQueryOf(AsyncResult.value($.model.overview), $.model.route.search), message.query)
					? $.evolve({runs: Option.some({query: message.query, result: message.result})})
					: $.model,
			RouteRun: ($, message) =>
				navigate(
					$,
					select($.model.route.search, {operation: message.operation, spanId: Option.none(), traceId: message.trace}),
					'select'
				),
			// Home returns to all apps over the current range.
			Section: $ => navigate($, canvasSearch($.model.route.search.range)),
			Trace: ($, message) => navigate($, traceSearch($.model.route.search, message.id), 'select'),
			TracePage: ($, message) => $.evolve({tracePageIndex: message.page}),
			TraceRead: ($, message) => {
				const traced = traceReadsOf($.model, shownSearch($.model))
				if (
					!Option.contains(traced.id, message.query.id) ||
					message.query.page !== $.model.tracePageIndex ||
					!Equal.equals(traced.selected.pickedSpan, message.query.span)
				) {
					return $.model
				}
				// Keep the waterfall in place while a different span of the same trace is pinned.
				if (AsyncResult.isInitial(message.result) && Option.isSome(AsyncResult.value(traced.read))) return $.model
				return $.evolve({
					trace: Option.some({id: message.query.id, result: message.result, route: traced.selected.activeKey})
				})
			}
		}
	})
}
