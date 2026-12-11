import {Array, Filter, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

import {compactCountFormat, inZone} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {chartCell, linkRow, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {appTile, boardChart, sparkline} from '#activity/iphone.ts'
import {boardOfActivity, indexOf, runsUnit} from '#activity/screen.ts'
import type {Board} from '#activity/screen.ts'
import {metricRows} from '#metrics/screen.ts'
import type {MetricRow} from '#metrics/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'

// Each level's mark.
const LEVELS = {
	debug: 'ant',
	error: 'xmark.octagon',
	info: 'info.circle',
	trace: 'point.topleft.down.to.point.bottomright.curvepath',
	warn: 'exclamationmark.triangle'
} as const satisfies Record<LogLevel, SFSymbol>

const MODES = [
	{id: 'operations', label: 'Operations'},
	{id: 'metrics', label: 'Metrics'},
	{id: 'logs', label: 'Logs'}
] as const

const PROMPTS = {logs: 'Search Logs', metrics: 'Search Metrics', operations: 'Search Operations'} as const

// One state in the middle of the list, for what the search or the range has nothing of.
function none(title: string, symbol: SFSymbol) {
	return unavailable<never>(system, {symbol, title})
		.key('none')
		.prop('modifiers', [Modifier.cases.listRowBackground.make({color: '#00000000'})])
}

// One log entry's row, the same in the search and under a trace: its level's mark in the level's colour, the whole message, red when it is an error, and the second it was written.
export function logRow(
	scheme: Scheme,
	log: {readonly id: string; readonly level: LogLevel; readonly message: string; readonly time: string}
) {
	const palette = palettes[scheme]
	const tone = {error: palette.error, warn: palette.warning}
	return {
		color: log.level === 'error' ? palette.error : undefined,
		id: log.id,
		mark: system
			.Image<never>()
			.prop('systemName', LEVELS[log.level])
			.prop('color', log.level === 'error' || log.level === 'warn' ? tone[log.level] : palette.secondary)
			.prop('modifiers', [
				Modifier.cases.font.make({textStyle: Option.some('body')}),
				Modifier.cases.frame.make({width: Option.some(24)}),
				Modifier.cases.accessibilityLabel.make({label: String.capitalize(log.level)})
			]),
		name: log.message,
		value: log.time,
		wrap: true
	}
}

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row.
function logResults(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts) {
	const query = String.trim(filter.value)
	if (String.isEmpty(query)) return []
	if (filter.failed) return [none('Couldn’t Search Logs', 'exclamationmark.triangle')]
	if (!filter.loading && Array.isReadonlyArrayEmpty(filter.rows)) {
		return [none(`No Results for “${query}”`, 'magnifyingglass')]
	}
	return [
		section<never>(
			system,
			'logs',
			'',
			Array.map(filter.rows, log => {
				const options = logRow(scheme, {
					id: `log:${log.id}`,
					level: log.level,
					message: log.message,
					time: inZone(log.time, 'second')
				})
				return Option.match(log.trace, {
					onNone: () => row<never>(system, options),
					onSome: trace =>
						linkRow<never>(system, {...options, opens: 'inside'}, el =>
							screen.logTarget(el, 'buttonPress', trace, log.span)
						)
				})
			})
		)
	]
}

// A metric's row, which the list's selection opens: its app's mark, its name, red while an outcome fails, its kind under it, with its app where rows of several apps share a section, and its figure.
function metricRow(scheme: Scheme, metric: MetricRow, apps: readonly string[], options: {readonly withApp: boolean}) {
	return row<never>(system, {
		color: metric.failing ? palettes[scheme].error : undefined,
		id: metric.id,
		mark: appTile(system, scheme, metric.app, apps),
		name: metric.name,
		subtitle: options.withApp ? `${String.capitalize(metric.app)} · ${metric.kind}` : metric.kind,
		value: metric.value
	})
}

// The apps that report metrics, in name order, which pick each metric's mark colour.
function metricApps(screen: ScopeScreen) {
	return pipe(
		screen.metrics?.metrics ?? [],
		Array.map(metric => metric.app),
		Array.dedupe,
		Array.sort(Order.String)
	)
}

// The metrics the range holds, grouped by app, the failing ones first; a row opens its chart and labels.
function metricResults(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts) {
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		return String.isEmpty(String.trim(filter.value))
			? [none('No Metrics in This Time Frame', 'chart.bar')]
			: [none(`No Results for “${String.trim(filter.value)}”`, 'magnifyingglass')]
	}
	const apps = metricApps(screen)
	return pipe(
		metrics,
		Array.groupBy(metric => metric.app),
		Record.toEntries,
		Array.map(group =>
			section<never>(
				system,
				`metric:${group[0]}`,
				String.capitalize(group[0]),
				Array.map(group[1], metric => metricRow(scheme, metric, apps, {withApp: false}))
			)
		)
	)
}

// The metrics failing in the range, of the chosen app or every app, listed under the failed operations so the home shows every failure on open.
function failingMetrics(screen: ScopeScreen, scheme: Scheme) {
	const apps = metricApps(screen)
	const failing = Array.filter(
		metricRows(Option.fromUndefinedOr(screen.metrics), ''),
		metric =>
			metric.failing && (Option.isNone(screen.directorySource) || Option.contains(screen.directorySource, metric.app))
	)
	return (
		Array.isReadonlyArrayNonEmpty(failing) &&
		section<never>(
			system,
			'failing-metrics',
			'Failing metrics',
			Array.map(failing, metric => metricRow(scheme, metric, apps, {withApp: true}))
		)
	)
}

// The search's prompt and rows follow the chosen mode; the operations are what it shows when it names no other.
function resultsOf(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts, operations: Content<never>) {
	if (filter.mode === 'logs') return logResults(screen, scheme, filter)
	if (filter.mode === 'metrics') return metricResults(screen, scheme, filter)
	return operations
}

// The home: the operations that failed and the metrics failing, the runs over the range as one chart with the range beside its figure, then every other operation of each app with its runs over the range. Its search finds operations by name, metrics by name, or log entries by their text. Beside the detail, the row the detail shows is selected from the first frame.
export function home(
	h: PhoneHost,
	screen: ScopeScreen,
	scheme: Scheme,
	filter: BrowserParts,
	layout: {readonly beside: boolean}
) {
	const palette = palettes[scheme]
	const apps = pipe(
		screen.apps,
		Array.map(app => app.name),
		Array.sort(Order.String)
	)
	const query = pipe(filter.value, String.trim, String.toLowerCase)
	const range = {
		// The toolbar's choice carries the range as `range:`.
		choose: ((el, event, idOf) =>
			screen.toolbar.choose(el, event, payload =>
				pipe(
					idOf(payload),
					Option.filter(Schema.is(TimeFrame)),
					Option.map(id => `range:${id}`)
				)
			)) satisfies ScopeScreen['toolbar']['choose'],
		ranges: TimeFrame.literals,
		selected: screen.range
	}
	const [failed, calm] = pipe(
		screen.operations,
		Array.filter(operation => String.includes(String.toLowerCase(operation.title), query)),
		Array.partition(Filter.fromPredicate(operation => operation.failed))
	)
	const answer = Array.map(failed, operation =>
		row<never>(system, {
			color: palette.error,
			id: operation.id,
			mark: appTile(system, scheme, operation.key.app, apps),
			name: operation.title,
			subtitle: Option.getOrUndefined(operation.hint),
			value: operation.failures
		})
	)
	const groups = pipe(
		calm,
		Array.groupBy(operation => operation.key.app),
		Record.toEntries
	)
	// A failed activity read says so under its chart, with Retry.
	const failure =
		screen.activityFailed &&
		section<never>(
			system,
			'activity-failed',
			'',
			row<never>(system, {
				action: rowAction<never>(system, {disabled: false, hue: palette.accent.scope, label: 'Retry'}, el =>
					screen.retry(el, 'buttonPress')
				),
				color: palette.error,
				id: 'activity-failed',
				name: 'Couldn’t load runs'
			})
		)
	function rows(chart: Option.Option<ReturnType<typeof chartCell<never>>>, board: Board['rows']) {
		// A search lists only the operations it finds, without the failing metrics, the range and its chart.
		const top = String.isEmpty(query) ? [failingMetrics(screen, scheme), ...Option.toArray(chart), failure] : []
		const operations = [
			Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', 'Failed', answer),
			...top,
			...Array.map(groups, group =>
				section<never>(
					system,
					`app:${group[0]}`,
					String.capitalize(group[0]),
					Array.map(group[1], operation =>
						row<never>(system, {
							// Its runs over the range as a sparkline, then its count, every count in one column.
							action: system
								.Stack<never>()
								.prop('spacing', 8)
								.children(
									sparkline(
										system,
										Array.findFirst(
											board,
											found =>
												found.app === operation.key.app &&
												found.name === operation.key.name &&
												found.runtime === operation.key.runtime
										)
									),
									system
										.Text<never>()
										.prop('text', operation.runs)
										.prop('modifiers', [
											SECONDARY,
											Modifier.cases.monospacedDigit.make({}),
											Modifier.cases.lineLimit.make({limit: 1}),
											Modifier.cases.fixedSize.make({horizontal: true}),
											Modifier.cases.frame.make({alignment: Option.some('trailing'), minWidth: Option.some(44)})
										])
								),
							id: operation.id,
							name: operation.title
						})
					)
				)
			),
			String.isNonEmpty(query) &&
				Array.isReadonlyArrayEmpty(failed) &&
				Array.isReadonlyArrayEmpty(calm) &&
				none(`No Results for “${String.trim(filter.value)}”`, 'magnifyingglass')
		]
		return list<never>(system, {
			key: 'home',
			rows: resultsOf(screen, scheme, filter, operations),
			search: {
				host: h,
				input: filter.input,
				prompt: PROMPTS[filter.mode],
				query: filter.value,
				scopes: {choose: filter.chooseMode, options: MODES, selected: filter.mode}
			},
			selection: {
				id: shownItem<string>({
					beside: layout.beside,
					chosen: screen.selection.id,
					opensOn: Option.fromUndefinedOr(screen.defaultId)
				}),
				select: screen.chosen
			}
		})
	}
	// A first read that failed keeps the range beside where the chart goes, so another range can be asked for.
	if (screen.activity === undefined) {
		if (!screen.activityFailed) return rows(Option.none(), [])
		return BoardState(h, {
			key: 'board',
			props: {first: 0, span: Option.some(screen.activityRange)},
			view: state =>
				rows(
					Option.some(
						chartCell<never>(system, {
							chart: {down: [], readouts: [], slots: 0, span: screen.activityRange, ticks: [], up: []},
							pick: state.pick,
							range,
							total: Option.none()
						})
					),
					[]
				)
		})
	}
	const drawn = boardOfActivity(screen.activity, scheme)
	return BoardState(h, {
		key: 'board',
		props: {first: drawn.board.first, span: Option.some(screen.activityRange)},
		view: state => {
			// The moment a finger is on, else the whole range; a held chart is a picture of the range left at full strength, its figure a placeholder until the range chosen answers.
			const held = screen.activityUnread
			const moment = pipe(
				Option.filter(Option.fromUndefinedOr(state.slot), () => !held),
				Option.flatMap(slot => indexOf(drawn.board, slot)),
				Option.match({
					onNone: () => ({
						failures: Number.sumAll(Array.map(drawn.board.moments, found => found.failures)),
						runs: Number.sumAll(Array.map(drawn.board.moments, found => found.runs))
					}),
					onSome: index => drawn.board.moments[index] ?? {failures: 0, runs: 0}
				})
			)
			const chart = boardChart(drawn.board, screen.activityRange, drawn.bars.total)
			return rows(
				Option.some(
					chartCell<never>(system, {
						chart: held ? {...chart, readouts: []} : chart,
						detail:
							!held && moment.failures > 0
								? {color: palette.error, text: `${compactCountFormat.format(moment.failures)} failed`}
								: undefined,
						held,
						pick: state.pick,
						range,
						total: Option.some({unit: runsUnit(moment.runs), value: compactCountFormat.format(moment.runs)})
					})
				),
				drawn.board.rows
			)
		}
	})
}
