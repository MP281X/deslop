import {Array, Filter, Function, Option, Order, Record, Schema, String, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import type {Press, SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {linkRow, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {RangeOptions} from '@deslop/components/native/range'
import {listMessage, placeholderRows, searching} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {appTile, homeChart, sparkline} from '#activity/iphone.ts'
import {boardOfActivity} from '#activity/screen.ts'
import type {Row} from '#activity/screen.ts'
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

export function retryRow(scheme: Scheme, message: string, press: Press) {
	return section<never>(
		system,
		message,
		'',
		row<never>(system, {
			action: rowAction<never>(system, {disabled: false, hue: palettes[scheme].accent.scope, label: 'Retry'}, el =>
				press(el, 'buttonPress')
			),
			color: palettes[scheme].error,
			id: message,
			name: message,
			wrap: true
		})
	)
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

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row. Only an answer to this text, app and range is listed.
function logResults(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts) {
	const query = String.trim(filter.value)
	if (String.isEmpty(query)) {
		return [listMessage<never>(system, {symbol: 'magnifyingglass', title: 'Enter text to search logs'})]
	}
	if (filter.failed) {
		return [
			listMessage<never>(system, {
				retry: screen.retry,
				symbol: 'exclamationmark.triangle',
				title: 'Couldn’t Search Logs'
			})
		]
	}
	// Until the answer lands the list says it is searching, so waiting never reads as no results.
	if (filter.loading) {
		return [searching<never>(system, 'Searching Logs')]
	}
	if (Array.isReadonlyArrayEmpty(filter.rows)) {
		return [listMessage<never>(system, {symbol: 'magnifyingglass', title: `No Results for “${query}”`})]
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
		name: metric.failing ? `⚠ ${metric.name}` : metric.name,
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
	// The first read holds placeholder rows in the same list as the search.
	if (screen.metricsRead.loading) return [placeholderRows<never>(system, 'metrics', 8)]
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
	const notice = screen.metricsNotice !== undefined && retryRow(scheme, screen.metricsNotice, screen.retry)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		if (notice !== false) return [notice]
		return String.isEmpty(String.trim(filter.value))
			? [listMessage<never>(system, {symbol: 'chart.bar', title: 'No Metrics in This Time Frame'})]
			: [
					listMessage<never>(system, {
						symbol: 'magnifyingglass',
						title: `No Results for “${String.trim(filter.value)}”`
					})
				]
	}
	const apps = metricApps(screen)
	return [
		notice,
		...pipe(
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
	]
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

function count(text: string) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			SECONDARY,
			Modifier.cases.monospacedDigit.make({}),
			Modifier.cases.lineLimit.make({limit: 1}),
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.frame.make({alignment: Option.some('trailing'), minWidth: Option.some(44)})
		])
}

// The operations of the chosen app named by the search, the failed ones first, then each app's others with their runs over the range as a sparkline and a count; `before` and `after` are the rows that stand over and under the chart.
function operationRows(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts, board: readonly Row[]) {
	// The first read holds placeholder rows under the chart's held place, in the same list as the search.
	if (screen.listRead.loading) return {after: [placeholderRows<never>(system, 'operations', 8)], before: []}
	const palette = palettes[scheme]
	const query = pipe(filter.value, String.trim, String.toLowerCase)
	const apps = pipe(
		screen.apps,
		Array.map(app => app.name),
		Array.sort(Order.String)
	)
	const [failed, calm] = pipe(
		screen.operations,
		Array.filter(operation => String.includes(String.toLowerCase(operation.title), query)),
		Array.partition(Filter.fromPredicate(operation => operation.failed))
	)
	const answer = Array.map(failed, operation =>
		row<never>(system, {
			action: count(operation.failures),
			color: palette.error,
			id: operation.id,
			mark: appTile(system, scheme, operation.key.app, apps),
			name: operation.title,
			subtitle: Option.getOrUndefined(operation.hint)
		})
	)
	const boardRows = Record.fromIterableWith(board, found => [`${found.app}/${found.runtime}/${found.name}`, found])
	const groups = pipe(
		calm,
		Array.groupBy(operation => operation.key.app),
		Record.toEntries
	)
	const searched = String.isNonEmpty(query)
	const notice = screen.overviewNotice ?? (searched ? undefined : (screen.activityNotice ?? screen.metricsNotice))
	return {
		// A search lists only the operations it finds, without the failing metrics, the range and its chart.
		after: [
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
										scheme,
										Record.get(boardRows, `${operation.key.app}/${operation.key.runtime}/${operation.key.name}`)
									),
									count(operation.runs)
								),
							id: operation.id,
							name: operation.title
						})
					)
				)
			),
			notice === undefined &&
				Array.isReadonlyArrayEmpty(failed) &&
				Array.isReadonlyArrayEmpty(calm) &&
				listMessage<never>(system, {
					symbol: 'magnifyingglass',
					title: searched ? `No Results for “${String.trim(filter.value)}”` : 'No runs in this range'
				})
		],
		before: [
			notice !== undefined && retryRow(scheme, notice, screen.retry),
			Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', 'Failed', answer),
			!searched && failingMetrics(screen, scheme)
		]
	}
}

// The home: the operations that failed and the metrics failing, the runs over the range as one chart with the range beside its figure, then every other operation of each app with its runs over the range. Its search finds operations by name, metrics by name, or log entries by their text. Beside the detail, the row the detail shows is selected from the first frame. The operations never wait for the runs: the chart's place is held, then drawn, with the rows already usable; only what the chosen mode lists is built, and a finger on the chart redraws the chart alone.
export function home(
	h: PhoneHost,
	screen: ScopeScreen,
	scheme: Scheme,
	filter: BrowserParts,
	layout: {readonly beside: boolean}
) {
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
		selected: screen.range,
		tint: palettes[scheme].accent.scope
	} satisfies RangeOptions
	const drawn = pipe(
		Option.fromUndefinedOr(screen.activity),
		Option.filter(() => filter.mode === 'operations'),
		Option.map(activity => {
			const drawing = boardOfActivity(activity, scheme)
			return {board: drawing.board, chart: {...boardAxis(drawing.board, screen.activityRange), ...drawing.bars.total}}
		})
	)
	const searched = String.isNonEmpty(String.trim(filter.value))
	const operations =
		filter.mode === 'operations'
			? Option.some(
					operationRows(
						screen,
						scheme,
						filter,
						Option.match(drawn, {onNone: () => [], onSome: found => found.board.rows})
					)
				)
			: Option.none()
	const logs = filter.mode === 'logs' ? logResults(screen, scheme, filter) : []
	const metrics = filter.mode === 'metrics' ? metricResults(screen, scheme, filter) : []
	// One board state in every mode and read, so the list is the same element when the runs arrive and its search keeps the keyboard.
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(drawn, {onNone: Function.constant(0), onSome: found => found.board.first}),
			span: screen.activityRange
		},
		view: state =>
			list<never>(system, {
				key: 'home',
				rows: Option.match(operations, {
					onNone: () => (filter.mode === 'logs' ? logs : metrics),
					onSome: found => [
						...found.before,
						!searched && homeChart(system, screen, scheme, {drawn, range, state}),
						...found.after
					]
				}),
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
	})
}
