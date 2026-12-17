import {Array, Function, Number, Option, Order, Predicate, Record, String, Struct, pipe} from 'effect'

import {NEEDS_LOOK, countFormat, durationOf, inZone} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {Spark} from '@deslop/components/web/chart'
import {Block, Readouts} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Chip, quantity} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'

import type {ScopeScreen} from '#app'

import {
	ALL_APPS,
	APPS,
	FIGURE_WORDS,
	STATE_INFO,
	appFigures,
	appTitle,
	figuresLine,
	operationFigures
} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {metricRows, failingName} from '#metrics/screen.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {OperationKey, type AppName} from '#telemetry/contract.ts'
import {OPERATION_STATE_RANK} from '#telemetry/shared.ts'
import {TRACE_WORDS} from '#traces/screen.ts'
import {logTable} from '#traces/web.ts'

const METRIC = {
	name: {label: 'Metric', width: 'minmax(0, 1fr)'},
	value: {end: true, label: 'Latest', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

const HOME = {
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	value: {end: true, label: 'Status', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

const OPERATION = {
	calls: {end: true, label: 'Calls', width: 'max-content'},
	name: {label: 'Operation', width: 'minmax(0, 1fr)'},
	p95: {end: true, label: 'p95', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

const RUN = {
	age: {label: 'Started', width: 'max-content'},
	duration: {end: true, label: 'Duration', width: '112px'},
	name: {label: 'Run', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row.
function logResults(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const query = String.trim(filter.value)
	if (Predicate.isNotUndefined(filter.problem)) return Empty(h, {title: filter.problem, tone: 'warning'})
	if (filter.loading) return Empty(h, {busy: true, title: SEARCH_WORDS.searching})
	if (Array.isReadonlyArrayEmpty(filter.rows)) return Empty(h, {title: SEARCH_WORDS.noLogs(query)})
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

// The metrics the range holds, grouped by app, the failing ones first; a row opens its chart, facts and labels.
function metricResults(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (PaneRead.is('Loading')(screen.metricsRead)) return bones(h, 'metrics', 8)
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value, screen.directorySource)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		return Empty(h, {
			title: String.isEmpty(String.trim(filter.value))
				? SEARCH_WORDS.noMetrics(screen.range)
				: SEARCH_WORDS.noMetricsFor(filter.value)
		})
	}
	const chosen = Option.all({app: screen.route.search.source, name: screen.route.search.metric})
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
									{current: Option.exists(chosen, found => found.app === metric.app && found.name === metric.name)}
								).children(
									Text(h, {
										text: failingName(metric.name, {failing: metric.failing}),
										tone: metric.failing ? 'error' : undefined
									})
								),
								metric.series > 1 && Meta(h, `${metric.series} label sets`)
							),
							Cell(h, METRIC.value).children(metric.value)
						)
					),
					title: appTitle(group[0])
				})
			)
		),
		key: 'metrics',
		label: 'Metrics'
	})
}

// What an operation's runs say when it has none in the range.
export function noRuns(h: WebHost, range: string) {
	return Empty(h, {symbol: 'list.bullet', title: TRACE_WORDS.noRuns(range)})
}

// The open operation's runs, newest first: each names its failing span in red, its age, and its duration against the longest. On the page a run opens its trace; an MCP view passes the runs alone and draws them read-only.
export function runsTable(h: WebHost, runs: ScopeScreen['runs'], options: {readonly screen?: ScopeScreen} = {}) {
	const longest = Array.reduce(runs, 1, (most, item) => Number.max(most, item.ms))
	const screen = options.screen
	return Table(h, {
		columns: [RUN.name, RUN.age, RUN.duration],
		key: 'runs',
		label: 'Runs',
		rows: Array.map(runs, item => {
			const title = Text(h, {text: item.title, tone: item.state.tone === 'error' ? 'error' : undefined})
			return TableRow(h, {key: item.id}).children(
				Cell(h, RUN.name, {code: true, name: true}).children(
					Predicate.isUndefined(screen)
						? title
						: RowTarget(
								h,
								{href: screen.links.run(item.id), open: link => screen.selection.select(link, ROW_OPEN, item.id)},
								{current: Option.contains(screen.route.search.trace, item.id), label: item.label}
							).children(title),
					// A failed run says so in words as well as red, so it stands out among runs of the same name.
					item.state.tone === 'error' && Chip(h, {label: item.state.label, tone: 'error'})
				),
				Cell(h, RUN.age).children(item.age),
				Cell(h, RUN.duration).children(
					quantity(h, item.ms / longest, item.figure, item.state.tone === 'error' ? {tone: 'error'} : {})
				)
			)
		})
	})
}

// The home: what failed, worst first, each opening its trace with the failing span already open; then every app with its calls and p95, a row opening the app.
export function homeRows(h: WebHost, screen: ScopeScreen) {
	const hour = screen.hour.data
	if (Predicate.isUndefined(hour) || screen.problemsLoading) return bones(h, 'home', 8)
	const apps = screen.hour.overview?.rows ?? []
	if (Array.isReadonlyArrayEmpty(apps) && Array.isReadonlyArrayEmpty(screen.problems)) {
		return Empty(h, {symbol: 'waveform.path.ecg', title: TRACE_WORDS.noRuns('1h')})
	}
	return Table(h, {
		columns: [HOME.name, HOME.value],
		groups: [
			Array.isReadonlyArrayNonEmpty(screen.problems) &&
				TableGroup(h, {
					count: screen.problems.length,
					key: 'look',
					rows: Array.map(screen.problems, problem =>
						TableRow(h, {key: problem.id}).children(
							Cell(h, HOME.name, {code: true, name: true}).children(
								appMark(h, problem.appName),
								RowTarget(
									h,
									{
										href: screen.links.log(problem.trace, Option.none()),
										open: link => screen.logTarget(link, ROW_OPEN, problem.trace, Option.none())
									},
									{
										current: Option.contains(screen.route.search.trace, problem.trace),
										label: `${problem.name}, ${problem.app}, ${problem.state.label}, ${problem.cause}, ${problem.duration}`
									}
								).children(Text(h, {text: problem.name, tone: 'error'})),
								Meta(h, `${problem.app} · ${problem.cause}`)
							),
							Cell(h, HOME.value).children(problem.duration)
						)
					),
					title: NEEDS_LOOK
				}),
			TableGroup(h, {
				key: 'apps',
				rows: Array.map(apps, row => {
					const state = STATE_INFO[row.state]
					return TableRow(h, {key: row.id}).children(
						Cell(h, HOME.name, {name: true}).children(
							appMark(h, row.app),
							RowTarget(
								h,
								{href: screen.links.app(row.app), open: link => screen.openApp(link, ROW_OPEN, row.app)},
								{label: row.label}
							).children(Text(h, {text: row.name})),
							...Option.toArray(Option.map(appFigures(hour, row.app), figures => Meta(h, figuresLine(figures))))
						),
						// A state that needs a look follows, as a failed run's does; healthy and quiet stay plain, as on the iPhone.
						Cell(h, HOME.value).children(
							state.tone !== 'healthy' && state.tone !== 'inactive' && Chip(h, {label: state.label, tone: state.tone})
						)
					)
				}),
				title: APPS
			})
		],
		headless: true,
		key: 'home',
		label: ALL_APPS
	})
}

// An app's hour in three figures over their minutes, calls, p95 and failures, then its operations with theirs; an operation opens its runs.
export function appRows(h: WebHost, screen: ScopeScreen, app: AppName) {
	const hour = screen.hour.data
	if (Predicate.isUndefined(hour)) return bones(h, `app:${app}`, 6)
	const operations = pipe(
		hour.apps,
		Array.findFirst(candidate => candidate.name === app),
		Option.match({onNone: () => [], onSome: found => found.operations}),
		Array.sortWith(operation => OPERATION_STATE_RANK[operation.state], Order.Number)
	)
	if (Array.isReadonlyArrayEmpty(operations)) {
		return Empty(h, {symbol: 'waveform.path.ecg', title: TRACE_WORDS.noRuns('1h')})
	}
	const names = Array.groupBy(operations, Struct.get('name'))
	return [
		...Option.toArray(
			Option.map(appFigures(hour, app), figures =>
				Block(h, {key: 'figures', label: appTitle(app)}).children(
					Readouts(h, 'figures', [
						{
							chart: Spark(h, {
								bars: true,
								label: `${FIGURE_WORDS.calls} per minute`,
								max: Array.reduce(Array.getSomes(figures.minutes.calls), 1, Number.max),
								points: figures.minutes.calls
							}),
							label: FIGURE_WORDS.calls,
							value: countFormat.format(figures.calls)
						},
						{
							chart: Spark(h, {
								bars: true,
								label: `${FIGURE_WORDS.p95} per minute`,
								max: Array.reduce(Array.getSomes(figures.minutes.p95), 1, Number.max),
								points: figures.minutes.p95
							}),
							label: FIGURE_WORDS.p95,
							value: Option.match(figures.p95, {onNone: Function.constant('—'), onSome: durationOf})
						},
						{
							chart: Spark(h, {
								bars: true,
								label: `${FIGURE_WORDS.failed} per minute`,
								max: Array.reduce(Array.getSomes(figures.minutes.failed), 1, Number.max),
								points: figures.minutes.failed,
								tone: 'error'
							}),
							label: FIGURE_WORDS.failed,
							tone: figures.failed > 0 ? 'error' : undefined,
							value: countFormat.format(figures.failed)
						}
					])
				)
			)
		),
		Table(h, {
			columns: [OPERATION.name, OPERATION.calls, OPERATION.p95],
			key: `operations:${app}`,
			label: 'Operations',
			rows: Array.map(operations, operation => {
				const key = OperationKey.make({app, name: operation.name, runtime: operation.runtime})
				const figures = operationFigures(hour, operation)
				const failing = operation.state === 'failing' || operation.state === 'partial'
				const state = STATE_INFO[operation.state]
				const name =
					(names[operation.name]?.length ?? 0) > 1 ? `${operation.name} · ${operation.runtime}` : operation.name
				return TableRow(h, {key: OperationKey.id(key)}).children(
					Cell(h, OPERATION.name, {code: true, name: true}).children(
						RowTarget(
							h,
							{href: screen.links.operation(key), open: link => screen.openOperation(link, ROW_OPEN, key)},
							{
								current: Option.exists(
									screen.operationHeading,
									found => found.key.name === key.name && found.key.runtime === key.runtime && found.key.app === app
								),
								label: `${name}, ${STATE_INFO[operation.state].label}, ${figuresLine(figures)}`
							}
						).children(Text(h, {text: name, tone: failing ? 'error' : undefined})),
						// A state that needs a look follows the name, so a narrow pane keeps it; a healthy one stays plain, as on the iPhone.
						state.tone !== 'healthy' && Chip(h, {label: state.label, tone: state.tone})
					),
					Cell(h, OPERATION.calls).children(
						figures.failed > 0
							? `${countFormat.format(figures.calls)} · ${countFormat.format(figures.failed)} ${FIGURE_WORDS.failed}`
							: countFormat.format(figures.calls)
					),
					Cell(h, OPERATION.p95).children(
						Option.match(figures.p95, {onNone: Function.constant('—'), onSome: durationOf})
					)
				)
			})
		})
	]
}

// The list column's rows: the log search, the metrics, an operation's runs beside its trace, an app's figures and operations, or the home.
export function listContent(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return logResults(h, screen, filter)
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	if (screen.tracePage && Option.isSome(screen.operationHeading)) return runsTable(h, screen.runs, {screen})
	const app = Option.getOrUndefined(Option.map(screen.operationHeading, Struct.get('app'))) ?? screen.appPage
	return Predicate.isUndefined(app) ? homeRows(h, screen) : appRows(h, screen, app)
}
