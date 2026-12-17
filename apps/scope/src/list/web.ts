import {Array, Number, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {Axis, Spark} from '@deslop/components/web/chart'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Chip, quantity} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {STATE_INFO, appOperationHistories, appTitle, type HistoryRow} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {metricRows, failingName} from '#metrics/screen.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {TRACE_WORDS} from '#traces/screen.ts'
import {logTable} from '#traces/web.ts'

const METRIC = {
	name: {label: 'Metric', width: 'minmax(0, 1fr)'},
	value: {end: true, label: 'Latest', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

const RUN = {
	age: {label: 'Started', width: 'max-content'},
	duration: {end: true, label: 'Duration', width: '112px'},
	name: {label: 'Run', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row.
function logResults(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const query = String.trim(filter.value)
	if (String.isEmpty(query)) return Empty(h, {symbol: 'magnifyingglass', title: SEARCH_WORDS.empty})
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
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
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

// A history's last hour as one spark per row: each minute's slowest run, its part over the usual in the warning hue, red where the row fails.
function historySpark(h: WebHost, row: HistoryRow) {
	const slots = Array.makeBy(SLOTS, slot => Array.findFirst(row.bars, bar => bar.at === slot))
	return Spark(h, {
		bars: true,
		excess: Array.map(slots, found =>
			pipe(
				found,
				Option.map(Struct.get('excess')),
				Option.filter(value => value > 0)
			)
		),
		label: row.label,
		max: 1,
		points: Array.map(slots, found => Option.map(found, Struct.get('base'))),
		tall: true,
		tone: row.state === 'failing' ? 'error' : undefined
	})
}

// The apps of the hour, or one app's operations, each with its state after its name where it needs attention and its minutes as a spark; a row opens the app or the operation.
export function timeline(h: WebHost, screen: ScopeScreen) {
	const app = Option.getOrUndefined(Option.map(screen.operationHeading, Struct.get('app'))) ?? screen.appPage
	const history =
		Predicate.isNotUndefined(app) && Predicate.isNotUndefined(screen.hour.data)
			? appOperationHistories(screen.hour.data, app)
			: screen.history
	const rows: readonly HistoryRow[] = history?.rows ?? []
	if (Array.isReadonlyArrayEmpty(rows)) {
		return Empty(h, {symbol: 'waveform.path.ecg', title: TRACE_WORDS.noRuns('1h')})
	}
	const columns = {
		history: {label: 'Last hour', width: 'minmax(96px, 1fr)'},
		name: {label: Predicate.isUndefined(app) ? 'App' : 'Operation', width: 'minmax(0, 1fr)'}
	} satisfies Record<string, ColumnOptions>
	return Table(h, {
		columns: [columns.name, columns.history],
		head: [columns.name.label, Axis(h, history?.axis ?? [])],
		key: Predicate.isUndefined(app) ? 'apps' : `operations:${app}`,
		label: Predicate.isUndefined(app) ? 'Apps' : 'Operations',
		rows: Array.map(rows, row => {
			const state = STATE_INFO[row.state]
			const target = Predicate.hasProperty(row, 'key')
				? ({
						current: Option.exists(
							screen.operationHeading,
							found =>
								found.key.app === row.key.app &&
								found.key.name === row.key.name &&
								found.key.runtime === row.key.runtime
						),
						href: screen.links.operation(row.key),
						open: link => screen.openOperation(link, ROW_OPEN, row.key)
					} satisfies Target<never> & {readonly current: boolean})
				: ({
						current: false,
						href: screen.links.app(row.app),
						open: link => screen.openApp(link, ROW_OPEN, row.app)
					} satisfies Target<never> & {readonly current: boolean})
			return TableRow(h, {key: row.id}).children(
				Cell(h, columns.name, {code: Predicate.isNotUndefined(app), name: true}).children(
					Predicate.isUndefined(app) && appMark(h, row.app),
					RowTarget(h, target, {current: target.current, label: row.label}).children(Text(h, {text: row.name})),
					// A state that needs a look follows the name, as a failed run's does, so a narrow pane keeps it; healthy and quiet stay plain, as on the iPhone.
					state.tone !== 'healthy' && state.tone !== 'inactive' && Chip(h, {label: state.label, tone: state.tone})
				),
				Cell(h, columns.history).children(historySpark(h, row))
			)
		})
	})
}

// The open operation's runs, newest first: each names its failing span in red, its age, and its duration against the longest.
export function runsTable(h: WebHost, screen: ScopeScreen) {
	const longest = Array.reduce(screen.runs, 1, (most, item) => Number.max(most, item.ms))
	return Table(h, {
		columns: [RUN.name, RUN.age, RUN.duration],
		key: 'runs',
		label: 'Runs',
		rows: Array.map(screen.runs, item =>
			TableRow(h, {key: item.id}).children(
				Cell(h, RUN.name, {code: true, name: true}).children(
					RowTarget(
						h,
						{href: screen.links.run(item.id), open: link => screen.selection.select(link, ROW_OPEN, item.id)},
						{current: Option.contains(screen.route.search.trace, item.id), label: item.label}
					).children(Text(h, {text: item.title, tone: item.state.tone === 'error' ? 'error' : undefined})),
					// A failed run says so in words as well as red, so it stands out among runs of the same name.
					item.state.tone === 'error' && Chip(h, {label: item.state.label, tone: 'error'})
				),
				Cell(h, RUN.age).children(item.age),
				Cell(h, RUN.duration).children(
					quantity(h, item.ms / longest, item.figure, item.state.tone === 'error' ? {tone: 'error'} : {})
				)
			)
		)
	})
}

// The list column's rows: the log search, the metrics, an operation's runs beside its trace, or the hour's timeline.
export function listContent(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return logResults(h, screen, filter)
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	if (screen.tracePage && Option.isSome(screen.operationHeading)) return runsTable(h, screen)
	return timeline(h, screen)
}
