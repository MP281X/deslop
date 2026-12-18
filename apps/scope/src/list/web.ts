import {Array, Number, Option, Predicate, Record, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {NEEDS_LOOK, inZone, rangeLabel} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {sectionOf} from '@deslop/components/sections'
import {Spark} from '@deslop/components/web/chart'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Mark, quantity} from '@deslop/components/web/status'
import {
	Cell,
	Ends,
	Meta,
	RowFold,
	RowFoldGap,
	RowTarget,
	Table,
	TableGroup,
	TableRow,
	Text,
	VerdictRow
} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'

import type {ScopeScreen} from '#app'

import {SECTIONS, appTitle} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {foundOf, operationFacesOf} from '#directory/screen.ts'
import type {AppRow, RouteFace, RouteRow} from '#directory/screen.ts'
import {metricRows, failingName} from '#metrics/screen.ts'
import type {OperationsAnswer} from '#search/contract.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'
import {TRACE_WORDS} from '#traces/screen.ts'
import type {runRow} from '#traces/screen.ts'
import {logTable} from '#traces/web.ts'

// The Overview's rows: a name with its line, the range's bars where the row has room, and the figure it answers with.
const ROW = {
	figure: {end: true, label: 'p95', width: 'minmax(64px, max-content)'},
	history: {label: 'History', optional: true, width: 'minmax(80px, 120px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const METRIC = {
	name: {label: 'Metric', width: 'minmax(0, 1fr)'},
	value: {end: true, label: 'Latest', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

const RUN = {
	duration: {end: true, label: 'Duration', width: 'minmax(104px, 168px)'},
	name: {label: 'Run', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const COLUMNS = [ROW.name, ROW.history, ROW.figure]

// A route as every list and the list_operations view draw it: its app's mark, its name, its state word and figures on the line under it, why it fails, one line long while it fails, and its p95. On the page a press opens its telling run, the failing or slowest span already open.
export function routeRow(
	h: WebHost,
	row: RouteFace,
	options: {
		readonly current?: boolean
		readonly depth?: number
		readonly key?: string
		readonly target?: Target<never>
	} = {}
) {
	// A failing route's line keeps to one line, its whole text in its label: clipping a wrapped line to a fixed height costs the list's next press a frame of paint.
	return TableRow(h, {key: options.key ?? row.id, lines: row.failing ? 1 : undefined, wrap: true}).children(
		Cell(h, ROW.name, {code: true, depth: options.depth ?? 0, name: true}).children(
			Predicate.isNotUndefined(options.depth) && RowFoldGap(h),
			appMark(h, row.app),
			Predicate.isUndefined(options.target)
				? Text(h, {text: row.name})
				: RowTarget(h, options.target, {current: options.current, label: row.label}).children(Ends(h, row.name)),
			Meta(h, row.line)
		),
		Cell(h, ROW.history),
		Cell(h, ROW.figure).children(Text(h, {text: row.figure, tone: row.tone === 'error' ? 'error' : undefined}))
	)
}

// A route's row on the page, opening its telling run.
function pageRoute(
	h: WebHost,
	screen: ScopeScreen,
	row: RouteRow,
	options: {readonly depth?: number; readonly key?: string} = {}
) {
	return routeRow(h, row, {
		...options,
		current: Option.exists(screen.activeRow, active => active.id === row.id),
		target: {href: screen.links.route(row), open: link => screen.openRoute(link, ROW_OPEN, row)}
	})
}

// An app's row: its routes open under it on a press and close on a second; a quiet app opens to say it ran nothing, so every app stays choosable.
function appRows(h: WebHost, screen: ScopeScreen, app: AppRow) {
	const expanded = Option.contains(screen.openApp, app.app)
	return [
		TableRow(h, {key: app.id}).children(
			Cell(h, ROW.name, {name: true}).children(
				screen.toggleApp(
					RowFold(h, {expanded, label: `${expanded ? 'Hide' : 'Show'} the routes of ${app.name}`}),
					'click',
					app.app
				),
				appMark(h, app.app),
				// The name is the row's own link, so the keys and the command bar reach the app as they reach a route.
				RowTarget(
					h,
					{href: screen.links.fold(app.app), open: link => screen.toggleApp(link, ROW_OPEN, app.app)},
					{label: app.label}
				).children(app.name),
				Meta(h, app.line)
			),
			// Its slots as bars, each slot's slowest run over its usual in the warning ink.
			Cell(h, ROW.history).children(
				Spark(h, {
					bars: true,
					excess: Array.makeBy(60, at =>
						pipe(
							Array.findFirst(app.bars, bar => bar.at === at),
							Option.map(Struct.get('excess')),
							Option.filter(value => value > 0)
						)
					),
					label: `${app.name}, slowest runs over the last ${rangeLabel(screen.range)}`,
					max: 1,
					points: Array.makeBy(60, at =>
						pipe(
							app.bars,
							Array.findFirst(bar => bar.at === at),
							Option.map(bar => bar.base + bar.excess)
						)
					)
				})
			),
			Cell(h, ROW.figure).children(app.figure)
		),
		...(expanded
			? [
					...Array.match(app.routes, {
						onEmpty: () => [
							TableRow(h, {key: `${app.id}:none`}).children(
								Cell(h, ROW.name, {depth: 1, name: true}).children(
									RowFoldGap(h),
									Meta(h, TRACE_WORDS.noRuns(screen.range))
								),
								Cell(h, ROW.history),
								Cell(h, ROW.figure)
							)
						],
						onNonEmpty: routes =>
							Array.map(routes, route => pageRoute(h, screen, route, {depth: 1, key: `${app.id}:${route.id}`}))
					}),
					// Then the app's own logs and metrics, the sections narrowed to it.
					...Array.map(['logs', 'metrics'] as const, section =>
						TableRow(h, {key: `${app.id}:${section}`}).children(
							Cell(h, ROW.name, {depth: 1, name: true}).children(
								RowFoldGap(h),
								Mark(h, {symbol: sectionOf(SECTIONS, section).symbol}),
								RowTarget(
									h,
									{
										href: screen.links.app(app.app, section),
										open: link => screen.appSection(link, ROW_OPEN, {app: app.app, section})
									},
									{label: `${sectionOf(SECTIONS, section).label} of ${app.name}`}
								).children(Text(h, {text: sectionOf(SECTIONS, section).label}))
							),
							Cell(h, ROW.history),
							Cell(h, ROW.figure)
						)
					)
				]
			: [])
	]
}

// The Overview: the verdict, always in its place, opening what needs a look under it; then the slowest routes; then every app, each opening its routes in place. A search shows only the routes and apps it finds.
export function overviewRows(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const symbol = sectionOf(SECTIONS, 'overview').symbol
	if (String.isNonEmpty(String.trim(filter.value))) {
		const found = foundOf(filter.value, screen.routes, screen.apps)
		if (Array.isReadonlyArrayEmpty(found.routes) && Array.isReadonlyArrayEmpty(found.apps)) {
			return Empty(h, {symbol, title: SEARCH_WORDS.noRoutesFor(filter.value)})
		}
		return Table(h, {
			columns: COLUMNS,
			groups: [
				Array.isReadonlyArrayNonEmpty(found.routes) &&
					TableGroup(h, {
						count: found.routes.length,
						key: 'routes',
						rows: Array.map(found.routes, row => pageRoute(h, screen, row)),
						title: 'Routes'
					}),
				Array.isReadonlyArrayNonEmpty(found.apps) &&
					TableGroup(h, {
						count: found.apps.length,
						key: 'apps',
						rows: Array.flatMap(found.apps, app => appRows(h, screen, app)),
						title: 'Apps'
					})
			],
			headless: true,
			key: 'found',
			label: filter.label
		})
	}
	return Table(h, {
		columns: COLUMNS,
		groups: [
			VerdictRow(h, {
				expanded: screen.lookOpen,
				rows: Array.map(screen.look, row => pageRoute(h, screen, row)),
				toggle: button => screen.toggleLook(button, 'click'),
				verdict: screen.verdict
			}),
			Array.isReadonlyArrayNonEmpty(screen.slowest) &&
				TableGroup(h, {
					key: 'slowest',
					rows: Array.map(screen.slowest, row => pageRoute(h, screen, row, {key: `slowest:${row.id}`})),
					title: 'Slowest routes'
				}),
			// The apps land with their history, which can come after the routes: until then their rows hold their place.
			PaneRead.is('Loading')(screen.historyRead) && Array.isReadonlyArrayEmpty(screen.apps)
				? TableGroup(h, {key: 'apps', rows: [bones(h, 'apps', 4)], title: 'Apps'})
				: Array.isReadonlyArrayNonEmpty(screen.apps) &&
					TableGroup(h, {
						count: screen.apps.length,
						key: 'apps',
						rows: Array.flatMap(screen.apps, app => appRows(h, screen, app)),
						title: 'Apps'
					})
		],
		headless: true,
		key: 'overview',
		label: NEEDS_LOOK
	})
}

// The log lines the search found, newest first: a line written in a run opens it, the span it was written in open; one without says all it has in its row.
export function logRows(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const symbol = sectionOf(SECTIONS, 'logs').symbol
	if (Predicate.isNotUndefined(filter.problem)) return Empty(h, {symbol, title: filter.problem, tone: 'warning'})
	if (Array.isReadonlyArrayEmpty(filter.rows)) {
		return filter.loading
			? bones(h, 'logs', 8)
			: Empty(h, {symbol, title: SEARCH_WORDS.noLogs(String.trim(filter.value), screen.range)})
	}
	return logTable(h, {
		key: 'logs',
		rows: Array.map(filter.rows, log => ({
			failed: log.level === 'error',
			id: `log:${log.id}`,
			level: log.level,
			target: Option.map(
				log.trace,
				trace =>
					({
						href: screen.links.log(trace, log.span),
						open: link => screen.logTarget(link, ROW_OPEN, trace, log.span)
					}) satisfies Target<never>
			),
			text: log.message,
			time: inZone(log.time, 'second')
		}))
	})
}

// The metrics of the hour, grouped by app, the failing ones first; a row opens its chart and labels.
export function metricList(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const symbol = sectionOf(SECTIONS, 'metrics').symbol
	if (PaneRead.is('Loading')(screen.metricsRead)) return bones(h, 'metrics', 8)
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value, screen.openApp)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		return Empty(h, {
			symbol,
			title: String.isEmpty(String.trim(filter.value))
				? SEARCH_WORDS.noMetrics(screen.range)
				: SEARCH_WORDS.noMetricsFor(filter.value)
		})
	}
	return Table(h, {
		columns: [METRIC.name, METRIC.value],
		groups: pipe(
			metrics,
			Array.groupBy(Struct.get('app')),
			Record.toEntries,
			Array.map(group =>
				TableGroup(h, {
					count: group[1].length,
					key: `metric:${group[0]}`,
					rows: Array.map(group[1], metric =>
						TableRow(h, {key: metric.id}).children(
							Cell(h, METRIC.name, {code: true, name: true}).children(
								RowTarget(
									h,
									{
										href: screen.links.metric(metric),
										open: link => screen.openMetric(link, ROW_OPEN, {app: metric.app, name: metric.name})
									},
									{current: Option.contains(screen.selection.id, metric.id)}
								).children(Ends(h, failingName(metric.name, {failing: metric.failing}))),
								Meta(h, metric.line)
							),
							Cell(h, METRIC.value).children(Text(h, {text: metric.value}))
						)
					),
					title: appTitle(group[0])
				})
			)
		),
		headless: true,
		key: 'metrics',
		label: 'Metrics'
	})
}

// What a route's runs say when it has none in the hour.
export function noRuns(h: WebHost, range: string) {
	return Empty(h, {symbol: sectionOf(SECTIONS, 'overview').symbol, title: TRACE_WORDS.noRuns(range)})
}

// The list_operations view: the routes the model read, under their apps, as the Overview draws them.
export function operationsView(h: WebHost, answer: {readonly apps: OperationsAnswer['apps']}, since: string) {
	const routes = operationFacesOf(answer)
	if (Array.isReadonlyArrayEmpty(routes)) return noRuns(h, since)
	return Table(h, {
		columns: COLUMNS,
		groups: pipe(
			routes,
			Array.groupBy(Struct.get('app')),
			Record.toEntries,
			Array.map(group =>
				TableGroup(h, {
					count: group[1].length,
					key: `routes:${group[0]}`,
					rows: Array.map(group[1], row => routeRow(h, row)),
					title: appTitle(group[0])
				})
			)
		),
		headless: true,
		key: 'routes',
		label: 'Routes'
	})
}

// The search_logs view: the lines the model read, newest first, as the Logs section draws them.
export function logsView(
	h: WebHost,
	logs: readonly {readonly at: DateTime.Utc; readonly id: number; readonly level: LogLevel; readonly message: string}[],
	options: {readonly since: string; readonly text: string}
) {
	if (Array.isReadonlyArrayEmpty(logs)) {
		return Empty(h, {
			symbol: sectionOf(SECTIONS, 'logs').symbol,
			title: SEARCH_WORDS.noLogs(options.text, options.since)
		})
	}
	return logTable(h, {
		key: 'logs',
		rows: Array.map(logs, log => ({
			failed: log.level === 'error',
			id: `log:${log.id}`,
			level: log.level,
			target: Option.none(),
			text: log.message,
			time: inZone(log.at, 'second')
		}))
	})
}

// A route's runs, the failed first, newest first, then the rest, slowest first, each group saying its order: each run says when it started, its state word and why or how long ago, and its duration against the longest. On the page a run opens; an MCP view passes the runs alone and draws them read-only, in the order it found them.
export function runsTable(
	h: WebHost,
	runs: readonly ReturnType<typeof runRow>[],
	options: {readonly screen?: ScopeScreen} = {}
) {
	const longest = Array.reduce(runs, 1, (most, item) => Number.max(most, item.ms))
	const screen = options.screen
	function runOf(item: ReturnType<typeof runRow>) {
		const failed = item.state.tone === 'error'
		const title = Text(h, {text: item.title})
		return TableRow(h, {key: item.id, wrap: true}).children(
			Cell(h, RUN.name, {code: true, name: true}).children(
				Predicate.isUndefined(screen)
					? title
					: RowTarget(
							h,
							{href: screen.links.run(item.id), open: link => screen.selection.select(link, ROW_OPEN, item.id)},
							{current: Option.contains(screen.route.search.trace, item.id), label: item.label}
						).children(title),
				Meta(h, item.line)
			),
			Cell(h, RUN.duration).children(quantity(h, item.ms / longest, item.figure, failed ? {tone: 'error'} : {}))
		)
	}
	if (Predicate.isUndefined(screen)) {
		return Table(h, {
			columns: [RUN.name, RUN.duration],
			headless: true,
			key: 'runs',
			label: 'Runs',
			rows: Array.map(runs, runOf)
		})
	}
	const failed = Array.filter(runs, item => item.state.tone === 'error')
	const passed = Array.filter(runs, item => item.state.tone !== 'error')
	return Table(h, {
		columns: [RUN.name, RUN.duration],
		groups: [
			Array.isReadonlyArrayNonEmpty(failed) &&
				TableGroup(h, {
					count: failed.length,
					key: 'failed',
					rows: Array.map(failed, runOf),
					title: 'Failed · newest first'
				}),
			Array.isReadonlyArrayNonEmpty(passed) &&
				TableGroup(h, {
					count: passed.length,
					key: 'passed',
					rows: Array.map(passed, runOf),
					title: 'Passed · slowest first'
				})
		],
		headless: true,
		key: 'runs',
		label: 'Runs'
	})
}
