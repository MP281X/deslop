import {Array, Filter, Number, Option, Predicate, Record, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {READING, inZone, middle, rangeLabel} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {sectionOf} from '@deslop/components/sections'
import {Spark} from '@deslop/components/web/chart'
import {Block, BlockLabel} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {quantity} from '@deslop/components/web/status'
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
	Text
} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {SECTIONS, appTitle} from '#activity/shared.ts'
import {foundOf, operationFacesOf} from '#directory/screen.ts'
import type {AppRow, RouteFace, RouteRow} from '#directory/screen.ts'
import {metricRows, failingName} from '#metrics/screen.ts'
import type {OperationsAnswer} from '#search/contract.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'
import {logSummary} from '#telemetry/shared.ts'
import {TRACE_WORDS} from '#traces/screen.ts'
import type {runRow} from '#traces/screen.ts'
import {logTable, type LogTarget} from '#traces/web.ts'

// The Overview's rows: a name with its line, the range's bars where the row has room, and the figure it answers with.
const ROW = {
	figure: {end: true, label: 'p95', width: '72px'},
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

const COLUMNS = [ROW.name, ROW.figure]

// One route face for the live overview and the MCP view.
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
	// Ends keeps a short suffix. For a single long token there is no separator to cut at.
	const ends = Ends(h, row.name)
	const name = Predicate.isString(ends) ? middle(ends, 22) : row.name
	return TableRow(h, {key: options.key ?? row.id, lines: 2, wrap: true}).children(
		Cell(h, ROW.name, {code: true, depth: options.depth ?? 0, name: true}).children(
			Predicate.isNotUndefined(options.depth) && RowFoldGap(h),
			Predicate.isUndefined(options.target)
				? Text(h, {ends: true, full: row.name, text: name})
				: RowTarget(h, options.target, {current: options.current, label: row.label})
						.attr('title', row.name)
						.children(Ends(h, name)),
			Meta(h, row.line, Option.none(), {tone: row.failing ? row.tone : undefined})
		),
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

// Stack the coloured part above the base, leaving missing slots blank.
function historySpark(h: WebHost, bars: AppRow['bars'], label: string, options: {readonly tall?: boolean} = {}) {
	const points = Array.makeBy(SLOTS, at => Array.findFirst(bars, bar => bar.at === at))
	return Spark(h, {
		bars: true,
		excess: Array.map(points, Option.map(Struct.get('excess'))),
		label,
		max: 1,
		points: Array.map(points, Option.map(Struct.get('base'))),
		tall: options.tall
	}).attr('data-failures', options.tall === true ? '' : undefined)
}

// An app's row: its routes open under it on a press and close on a second; a quiet app opens to say it ran nothing, so every app stays choosable.
function appRows(h: WebHost, screen: ScopeScreen, app: AppRow) {
	const expanded = Option.contains(screen.openApp, app.app)
	return [
		TableRow(h, {key: app.id, lines: 1, wrap: true}).children(
			Cell(h, ROW.name, {name: true}).children(
				screen.toggleApp(
					RowFold(h, {expanded, label: `${expanded ? 'Hide' : 'Show'} the routes of ${app.name}`}),
					'click',
					app.app
				),
				// The name is the row's own link, so the keys and the command bar reach the app as they reach a route.
				RowTarget(
					h,
					{href: screen.links.fold(app.app), open: link => screen.toggleApp(link, ROW_OPEN, app.app)},
					{label: app.label}
				).children(app.name),
				Meta(h, expanded ? app.expandedLine : app.line)
			),
			// Its slots as bars, each slot's slowest run over its usual in the warning ink.
			Cell(h, ROW.figure).children(
				Text(h, {text: app.figure}),
				Array.isReadonlyArrayNonEmpty(app.bars) &&
					historySpark(h, app.bars, `${app.name}, slowest runs over the last ${rangeLabel(screen.range)}`)
			)
		),
		...(expanded
			? Array.match(app.routes, {
					onEmpty: () => [
						TableRow(h, {key: `${app.id}:none`}).children(
							Cell(h, ROW.name, {depth: 1}).children(
								RowFoldGap(h),
								Meta(h, app.pinned ?? TRACE_WORDS.noRuns(screen.range))
							),
							Cell(h, ROW.figure)
						)
					],
					onNonEmpty: routes =>
						Array.map(routes, route => pageRoute(h, screen, route, {depth: 1, key: `${app.id}:${route.id}`}))
				})
			: [])
	]
}

function searchRows(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const symbol = sectionOf(SECTIONS, 'overview').symbol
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

// Failed routes stay above healthy routes and the complete app directory.
export function overviewRows(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const loading = PaneRead.is('Loading')(screen.overviewRead)
	if (!loading && String.isNonEmpty(String.trim(filter.value))) return searchRows(h, screen, filter)

	const heat = Option.getOrElse(screen.heat, () => ({bars: [], label: 'Peak'}))
	const waitingForApps =
		loading || (PaneRead.is('Loading')(screen.historyRead) && Array.isReadonlyArrayEmpty(screen.apps))
	return [
		Block(h, {key: 'heat'}).children(
			BlockLabel(h, {label: heat.label}),
			historySpark(h, heat.bars, Option.isNone(screen.heat) ? READING : heat.label, {tall: true})
		),
		Table(h, {
			columns: loading ? [ROW.name] : COLUMNS,
			groups: [
				loading
					? TableGroup(h, {key: 'attention', rows: [bones(h, 'attention', 1, {twoLine: true})], title: 'Routes'})
					: Array.isReadonlyArrayNonEmpty(screen.look) &&
						TableGroup(h, {
							count: screen.look.length,
							key: 'attention',
							rows: Array.map(screen.look, row => pageRoute(h, screen, row)),
							title: 'Routes'
						}),
				loading
					? TableGroup(h, {key: 'slowest', rows: [bones(h, 'slowest', 3, {twoLine: true})], title: 'Slowest routes'})
					: Array.isReadonlyArrayNonEmpty(screen.slowest) &&
						TableGroup(h, {
							key: 'slowest',
							rows: Array.map(screen.slowest, row => pageRoute(h, screen, row, {key: `slowest:${row.id}`})),
							title: 'Slowest routes'
						}),
				// The apps land with their history, which can come after the routes: until then their rows hold their place.
				waitingForApps
					? TableGroup(h, {key: 'apps', rows: [bones(h, 'apps', 4, {twoLine: true})], title: 'Apps'})
					: Array.isReadonlyArrayNonEmpty(screen.apps) &&
						TableGroup(h, {
							count: screen.apps.length,
							key: 'apps',
							rows: Array.flatMap(screen.apps, app => appRows(h, screen, app)),
							title: 'Apps'
						})
			],
			headless: true,
			key: loading ? 'waiting' : 'overview',
			label: 'Routes and apps'
		})
	]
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
						current: Option.contains(screen.log, log.id),
						href: screen.links.log(trace, log.span),
						open: (link, event) => screen.logTarget(link, event, log.id, trace, log.span)
					}) satisfies LogTarget
			),
			text: `${filter.prefix(log)}${logSummary(log.message, log.level)}`,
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

// The list_operations view keeps failures first across apps.
export function operationsView(h: WebHost, answer: {readonly apps: OperationsAnswer['apps']}, since: string) {
	const routes = operationFacesOf(answer)
	const [failing, rest] = Array.partition(
		routes,
		Filter.fromPredicate(row => row.failing)
	)
	if (Array.isReadonlyArrayEmpty(routes)) return noRuns(h, since)
	return Table(h, {
		columns: COLUMNS,
		headless: true,
		key: 'routes',
		label: 'Routes',
		rows: Array.map([...failing, ...rest], row => routeRow(h, row))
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
			text: logSummary(log.message, log.level),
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
		return TableRow(h, {key: item.id, lines: 2, wrap: true}).children(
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
