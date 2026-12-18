import {Array, Equal, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component} from 'effect/ui'

import {rangeLabel} from '@deslop/components/format'
import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {RouteIntent} from '@deslop/components/navigation'
import {PaneRead} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import type {PickOptions} from '@deslop/components/range'
import {sectionOf as sectionNamed} from '@deslop/components/sections'
import {freshnessOf, headLine} from '@deslop/components/verdict'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {slide} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	RANGE,
	ScopeRoute,
	appOf,
	keptNotice,
	levelOf,
	paneRead,
	rangeOf,
	sectionOf,
	sectionSearch,
	type Search
} from '#reads'

import {subscriptionsOf} from '#activity/screen.ts'
import {SECTIONS, Section, routeChart} from '#activity/shared.ts'
import {
	appRowsOf,
	defaultSearch,
	linksOf,
	lookOf,
	overviewFacts,
	overviewVerdict,
	routeHeading,
	routeRowsOf,
	shownSearch,
	slowestOf
} from '#directory/screen.ts'
import {chosenMetric, metricReadOf, metricSearch, metricStateOf, metricsUpdate} from '#metrics/screen.ts'
import {
	logSearch,
	appSearch,
	parentSearch,
	routeDepth,
	select,
	Message,
	Model,
	traceReadsOf,
	traceSearch,
	type scopeNavigation
} from '#operations/screen.ts'
import {AppName, OperationKey, TraceRead, type SpanId, type TraceId} from '#telemetry/contract.ts'
import type {LogScope} from '#telemetry/screen.ts'
import {changePage, recordDiagnostic, traceReadState} from '#telemetry/screen.ts'
import {detailOf, detailReadOf, runsOf} from '#traces/screen.ts'

// The pick menu's choice of every app, beside each app by its name.
const ALL_APPS = 'all'

export type AppPick = typeof AppPick.Type
export const AppPick = Schema.Union([Schema.Literal(ALL_APPS), AppName])

// The reads the route needs: a page that is not found reads nothing.
function readsOf(model: Model, route: {readonly notFound: boolean}, traceReads: ReturnType<typeof traceReadState>) {
	if (route.notFound) return []
	return [model.account, model.overview, model.history, ...traceReads.signInReads]
}

// A route's row: its telling run, the route's runs one Back behind it.
function routeRun(row: {readonly key: OperationKey; readonly run: TraceId}) {
	return Message.RouteRun({operation: row.key, trace: row.run})
}

// The line under a section's title: how current it is, then what it holds.
function freshness(model: Model) {
	return freshnessOf({
		live: AsyncResult.isSuccess(model.overview) && !isSavedRead(model.overview),
		updated: model.overviewAt
	})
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
			history: AsyncResult.initial(),
			lookOpen: true,
			metric: Option.none(),
			metrics: AsyncResult.initial(),
			overview: AsyncResult.initial(),
			overviewAnswered: false,
			overviewAt: Option.none(),
			route: $.props.route,
			savedSignOut: false,
			trace: Option.none(),
			tracePageIndex: 0
		}),
		parts: (p, model) => {
			const traced = traceReadsOf(model, shownSearch(model))
			const section = sectionOf(model.route.search)
			const depth = routeDepth(model.route)
			const notFound = Predicate.isUndefined(depth)
			const overview = AsyncResult.value(model.overview)
			const routes = routeRowsOf(overview, {saved: isSavedRead(model.overview)})
			const look = lookOf(routes)
			const apps = appRowsOf(AsyncResult.value(model.history), overview, routes)
			const openApp = appOf(model.route.search)
			const timeline = AsyncResult.value(traced.read)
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
				// The route's other runs, from the end of the run shown.
				allRuns: p.part((el, event: string) => el.on(event, Message.AllRuns())),
				// An app's logs or metrics.
				appSection: p.part((el, event: string, target: {app: AppName; section: Section}) =>
					el.on(event, Message.AppSection(target))
				),
				apps,
				// The section chosen in the iPhone's section menu, by its id.
				chooseSection: p.part(chooseToolbar(Section, choice => Message.Section({section: choice.id}))),
				// The row a native list's selection opens: a route's run, an app's routes in place, or a metric; none after Back.
				chosen: p.part(
					chooseRow<Message>({
						back: Message.Action({id: 'dismissed'}),
						open: id =>
							pipe(
								Array.findFirst(routes, row => row.id === id),
								Option.map(routeRun),
								Option.orElse(() =>
									pipe(
										apps,
										Array.findFirst(app => app.id === id),
										Option.map(app => Message.ToggleApp({app: app.app}))
									)
								),
								Option.orElse(() => chosenMetric(id, AsyncResult.value(model.metrics)))
							)
					})
				),
				// Whether the Overview has a route to show beside it before a tap.
				defaultReady: section === 'overview' && (depth ?? 0) === 0 && Array.isReadonlyArrayNonEmpty(look),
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
				// The Overview's line under its title: `Live · last 1 h · 7 apps · 4,812 runs`.
				headLine: headLine(freshness(model), overviewFacts(apps, routes, rangeOf(model.route.search))),
				historyRead: paneRead(model.history, 'runs'),
				links: linksOf(model.route.search),
				// The next page of a scope's entries: the web's last line coming into view, the iPhone's last row coming on screen.
				logPage: p.part((el, event: string, scope: LogScope) => el.on(event, Message.LogPage({scope}))),
				logTarget: p.part((el, event: string, id: TraceId, span: Option.Option<SpanId>) =>
					el.on(event, Message.LogTarget({span, trace: id}))
				),
				look,
				lookOpen: model.lookOpen,
				notice:
					keptNotice(traced.read) ??
					Option.getOrUndefined(Option.map(traced.diagnostics.trace, page => keptNotice(page.result))) ??
					(section === 'metrics'
						? (Option.getOrUndefined(metrics.metric)?.notice ?? metrics.metricsNotice)
						: (overviewNotice ?? keptNotice(model.history))),
				overviewAnswered: model.overviewAnswered,
				overviewRead: listRead,
				// What Logs and Metrics narrow to, beside the range: every app, or one.
				pick:
					section === 'overview'
						? undefined
						: ({
								choices: pipe(
									apps,
									Array.map(app => ({id: app.app, label: app.name})),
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
							} satisfies PickOptions),
				// Another span from the range menu, on the web and the iPhone.
				pickRange: p.part(chooseToolbar(Range, choice => Message.PickRange({range: choice.id}))),
				...metrics,
				// The open app's routes, under its row on the Overview; on Logs and Metrics the one app they list.
				openApp,
				openLink: p.part((el, event: string, url: string) => el.on(event, Message.OpenLink({url}))),
				openMetric: p.part((el, event: string, key: {app: AppName; name: string}) =>
					el.on(event, Message.Metric({app: key.app, name: key.name}))
				),
				// A route's row: its telling run.
				openRoute: p.part((el, event: string, row: {readonly key: OperationKey; readonly run: TraceId}) =>
					el.on(event, routeRun(row))
				),
				range: rangeOf(model.route.search),
				reads: readsOf(model, {notFound}, traceReads),
				// The route open, with its runs: the failed first, then the slowest.
				route: model.route,
				routeDetail: Option.map(Option.all({operation: traced.selected.activeOperation, row: activeRow}), found => ({
					...routeHeading(found.row, found.operation.operation),
					// Its p95 in each slot of the range against its usual, in a surface's own inks.
					chart: (palette: {readonly progress: string; readonly warning: string}) =>
						routeChart(AsyncResult.value(model.history), found.row.key, palette),
					row: found.row,
					runs: runsOf(found.operation.operation.traces, p.props.now, model.route.search.operation)
				})),
				routeMissing: notFound || Option.exists(timeline, TraceRead.isAnyOf(['Missing'])),
				routes,
				searchOwner: Option.map(AsyncResult.value(model.account), Struct.get('id')),
				section,
				// The other sections' line: how current, and the app they narrow to.
				sectionLine: headLine(freshness(model), [
					`last ${rangeLabel(rangeOf(model.route.search))}`,
					...Option.toArray(
						Option.map(openApp, app =>
							pipe(
								apps,
								Array.findFirst(row => row.app === app),
								Option.map(Struct.get('name')),
								Option.getOrElse(() => app)
							)
						)
					)
				]),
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
				slowest: slowestOf(routes),
				// The section's large title.
				title: sectionNamed(SECTIONS, section).label,
				toggleApp: p.part((el, event: string, app: AppName) => el.on(event, Message.ToggleApp({app}))),
				toggleLook: p.part((el, event: string) => el.on(event, Message.ToggleLook())),
				toolbar: {actions: [], choose: p.part(chooseToolbar(Action, Message.Action))},
				turnTrace: p.part((el, event: string, page: number) => el.on(event, Message.TracePage({page}))),
				verdict: overviewVerdict(look)
			}
		},
		subscriptions: $ => subscriptionsOf($.model),
		update: {
			Account: ($, message) => $.evolve({account: message.result, savedSignOut: message.savedSignOut}),
			Action: $ => back($, {dismissed: true}),
			// From a run the URL opened, its route's runs are one Back up; from the run shown beside the Overview, they open.
			AllRuns: $ =>
				levelOf($.model.route.search) === 2
					? back($, {dismissed: false})
					: navigate($, {...shownSearch($.model), span: Option.none(), trace: Option.none()}, 'select'),
			AppSection: ($, message) =>
				navigate($, {...sectionSearch(message.section, $.model.route.search.range), app: Option.some(message.app)}),
			Back: $ => back($, {dismissed: false}),
			BesideShown: ($, message) => $.evolve({besideShown: message.visible}),
			Diagnostic: ($, message) =>
				Option.match(
					recordDiagnostic($.model.diagnostics, traceReadsOf($.model, shownSearch($.model)).diagnostics, message),
					{onNone: () => $.model, onSome: diagnostics => $.evolve({diagnostics})}
				),
			// An answer over another span than the one chosen never stands under its name.
			History: ($, message) =>
				message.range === rangeOf($.model.route.search) ? $.evolve({history: message.result}) : $.model,
			LogPage: ($, message) =>
				Option.match(
					changePage($.model.diagnostics, traceReadsOf($.model, shownSearch($.model)).diagnostics, message),
					{onNone: () => $.model, onSome: diagnostics => $.evolve({diagnostics})}
				),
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
			Overview: ($, message) => {
				// An answer over another span than the one chosen never stands under its name.
				if (message.range !== rangeOf($.model.route.search)) return $.model
				// A live answer says when it was read, which the header keeps once the stream stops; a refusal keeps nothing.
				if (AsyncResult.isFailure(message.result) && isDeniedCause(message.result.cause)) {
					return $.evolve({overview: message.result, overviewAt: Option.none()})
				}
				const live = AsyncResult.isSuccess(message.result) && !isSavedRead(message.result)
				return $.evolve({
					overview: message.result,
					overviewAnswered: $.model.overviewAnswered || !AsyncResult.isInitial(message.result),
					overviewAt: live ? Option.some($.props.now) : $.model.overviewAt
				})
			},
			PickApp: ($, message) =>
				navigate($, {...sectionSearch(sectionOf($.model.route.search), $.model.route.search.range), app: message.app}),
			PickRange: ($, message) =>
				navigate($, {...$.model.route.search, range: Option.liftPredicate(message.range, range => range !== RANGE)}),
			Route: ($, message) => {
				// The run read stays while the detail still shows it, the URL's own or the one beside an Overview with nothing chosen: its read does not start again.
				const shown = shownSearch({...$.model, route: message.route}).trace
				return slide(
					$.evolve({
						// Another span reads its figures afresh: the last span's never stand under the new one's name.
						...(rangeOf($.model.route.search) !== rangeOf(message.route.search) && {
							history: AsyncResult.initial(),
							metrics: AsyncResult.initial(),
							overview: AsyncResult.initial(),
							overviewAt: Option.none()
						}),
						route: message.route,
						trace: Option.filter($.model.trace, trace => Option.contains(shown, trace.id)),
						tracePageIndex: Equal.equals(shownSearch($.model).trace, shown) ? $.model.tracePageIndex : 0
					}),
					route => (routeDepth(route) ?? 0) > 0,
					$.model.route,
					message.route
				)
			},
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
			// Another section opens with nothing in it; the section shown again lists every app.
			Section: ($, message) => navigate($, sectionSearch(message.section, $.model.route.search.range)),
			ToggleApp: ($, message) => navigate($, appSearch($.model.route.search, message.app)),
			ToggleLook: $ => $.evolve({lookOpen: !$.model.lookOpen}),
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
				return $.evolve({trace: Option.some({id: message.query.id, result: message.result})})
			}
		}
	})
}
