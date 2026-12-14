import {Array, Number, Option, Order, Predicate, Record, String, Struct, pipe} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {compactCountFormat, countFormat, inZone} from '@deslop/components/format'
import '@deslop/components/web/scope.css'
import type {Press, SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {drawsChart} from '@deslop/components/slots'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import {MirrorChart} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {
	grid,
	inlineRow,
	statusMessage,
	subgrid,
	summaryPlot,
	tabular,
	visuallyHidden
} from '@deslop/components/web/styles'

import type {ScopeScreen} from '#app'

import {boardOfActivity, runsUnit} from '#activity/screen.ts'
import {appTile, boardChart, picking} from '#activity/web.ts'
import type {Picked} from '#activity/web.ts'
import {metricRows} from '#metrics/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'

// Each level's mark, the same as the iPhone's.
const LEVELS = {
	debug: 'ant',
	error: 'xmark.octagon',
	info: 'info.circle',
	trace: 'point.topleft.down.to.point.bottomright.curvepath',
	warn: 'exclamationmark.triangle'
} as const satisfies Record<LogLevel, SymbolName>

// The summary chart's plot height, which its place holds while the runs are read.
const CHART_HEIGHT = '52px'

export function retryRow(h: WebHost, message: string, press: Press) {
	return section(
		h,
		message,
		'',
		Row.Root(h, {key: message}).children(
			Row.Content(h).children(Row.Title(h, {text: message, tone: 'error', wrap: true})),
			press(Row.Action(h, {prominent: true}), 'click').children('Retry')
		)
	)
}

// A log entry's level as its mark in a 24 px column: red for an error, amber for a warning, quiet otherwise, and named for a screen reader.
export function levelMark(h: WebHost, level: LogLevel) {
	return h.span
		.class('scope-level')
		.style({...inlineRow, justifyContent: 'center', width: '24px'})
		.attrs({'aria-label': String.capitalize(level), 'data-level': level, role: 'img', title: String.capitalize(level)})
		.children(Icon(h, LEVELS[level], 18))
}

// One line in the middle of the list, for a search in progress or one that found nothing.
function none(h: WebHost, text: string) {
	return h.div.key('none').class('split-state').style(statusMessage).attr('role', 'status').children(h.p.children(text))
}

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row.
function logResults(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const query = String.trim(filter.value)
	if (String.isEmpty(query)) return [none(h, 'Enter text to search logs')]
	if (filter.failed) return [retryRow(h, 'Couldn’t search logs', screen.retry)]
	if (filter.loading) return [none(h, 'Searching logs…')]
	if (Array.isReadonlyArrayEmpty(filter.rows)) return [none(h, `No logs for “${query}”`)]
	return [
		section(
			h,
			'logs',
			'',
			Array.map(filter.rows, log =>
				Row.Root(h, {key: `log:${log.id}`}).children(
					Row.Content(h, {
						target: Option.getOrUndefined(
							Option.map(log.trace, trace => ({
								href: screen.links.log(trace, log.span),
								open: (link: ReturnType<typeof RowLink<never>>) => screen.logTarget(link, ROW_OPEN, trace, log.span)
							}))
						)
					}).children(
						levelMark(h, log.level),
						Row.Title(h, {text: log.message, tone: log.level === 'error' ? 'error' : undefined, wrap: true}),
						Row.Value(h, {text: inZone(log.time, 'second'), wrap: true})
					)
				)
			)
		)
	]
}

// The metrics the range holds, grouped by app, the failing ones first; a row opens its chart, facts and labels.
function metricResults(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (PaneRead.is('Loading')(screen.metricsRead)) return list(h, {key: 'home', rows: bones(h, 'metrics', 8)})
	const notice = Predicate.isNotUndefined(screen.metricsNotice) && retryRow(h, screen.metricsNotice, screen.retry)
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		return list(h, {key: 'home', rows: [notice === false ? none(h, 'No metrics in this time frame') : notice]})
	}
	const apps = pipe(screen.metrics?.metrics ?? [], Array.map(Struct.get('app')), Array.dedupe, Array.sort(Order.String))
	return list(h, {
		key: 'home',
		rows: [
			notice,
			...pipe(
				metrics,
				Array.groupBy(Struct.get('app')),
				Record.toEntries,
				Array.map(group =>
					section(
						h,
						`metric:${group[0]}`,
						String.capitalize(group[0]),
						Array.map(group[1], metric => {
							const title = Row.Title(h, {
								text: metric.failing ? `Failed · ${metric.name}` : metric.name,
								tone: metric.failing ? 'error' : undefined
							})
							return Row.Root(h, {key: `metric:${metric.app}:${metric.name}`}).children(
								Row.Content(h, {
									target: {
										href: screen.links.metric(metric),
										open: (link: ReturnType<typeof RowLink<never>>) =>
											screen.openMetric(link, ROW_OPEN, {app: metric.app, name: metric.name})
									}
								}).children(
									appTile(h, metric.app, apps),
									metric.series > 1
										? Row.Labels(h).children(title, Row.Line(h).children(`${metric.series} label sets`))
										: title,
									!String.isEmpty(metric.value) && Row.Value(h, {text: metric.value})
								)
							)
						})
					)
				)
			)
		]
	})
}

// Failed runs beside what failed: the octagon and the count in the error colour, said in words to a screen reader.
function failedMark(h: WebHost, count: string) {
	return h.span
		.class('scope-failed')
		.style({
			...inlineRow,
			color: colors.error,
			fontSize: '13px',
			fontVariantNumeric: 'tabular-nums',
			fontWeight: '600',
			gap: '4px',
			verticalAlign: 'middle',
			whiteSpace: 'nowrap'
		})
		.children(Icon(h, 'xmark.octagon', 15), count, h.span.style(visuallyHidden).children(' failed'))
}

// The range's figure at left, a dash while its runs are read, its runs and failed runs, beside the chart of runs over the range.
function summary(
	h: WebHost,
	options: {
		readonly chart: Option.Option<MirrorOptions>
		readonly failed: number
		readonly runs: string
		readonly unit: string
	}
) {
	return h.div
		.key('summary')
		.class('summary-plot')
		.style(summaryPlot)
		.children(
			h.div.children(
				h.strong.children(options.runs),
				h.small.children(options.unit, options.failed > 0 && failedMark(h, compactCountFormat.format(options.failed)))
			),
			// Keep the plot height through the first read.
			Option.match(options.chart, {
				onNone: () => h.div.style({height: '52px'}).attr('aria-hidden', 'true'),
				onSome: chart => drawsChart(chart) && MirrorChart(h, chart)
			})
		)
}

// The list: the range's runs beside their chart, then every operation in one table, failing first. The search finds operations by name or app, metrics by name, or log entries by their text.
export function home(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return list(h, {key: 'home', rows: logResults(h, screen, filter)})
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	const query = pipe(filter.value, String.trim, String.toLowerCase)
	const operations = Array.filter(screen.operations, operation =>
		String.includes(String.toLowerCase(`${operation.app} ${operation.title}`), query)
	)
	const selected = Option.isSome(screen.selection.id)
	const apps = pipe(screen.operations, Array.map(Struct.get('app')), Array.dedupe, Array.sort(Order.String))
	const table =
		Array.isReadonlyArrayNonEmpty(operations) &&
		h.section
			.key('operations')
			.style({
				...grid,
				...tabular,
				columnGap: '12px',
				gridTemplateColumns:
					'28px minmax(0, 1fr) minmax(min(12cqw, 64px), max-content) minmax(min(17cqw, 72px), max-content)',
				marginBlockStart: '12px'
			})
			.attr('aria-labelledby', 'scope-ops-title')
			.children(
				h.div
					.class('scope-ops-head')
					.style({...subgrid, alignItems: 'baseline', minHeight: '44px', paddingBlock: '12px 4px'})
					.children(
						h.h2.attr('id', 'scope-ops-title').children('Operations'),
						h.span.attr('aria-hidden', 'true').children('Runs'),
						h.span.attr('aria-hidden', 'true').children('p95')
					),
				h.div
					.style(subgrid)
					.attr('role', 'list')
					.children(
						Array.map(operations, operation => {
							const active = selected && screen.defaultId === operation.id
							return h.div
								.key(operation.id)
								.class('scope-op')
								.style(subgrid)
								.attrs({'data-active': active ? '' : undefined, role: 'listitem'})
								.children(
									screen
										.openOperation(
											RowLink(h, Option.some(screen.links.operation(operation.key)))
												.class('scope-op-link')
												.style({...subgrid, minHeight: '52px', textDecoration: 'none'})
												.attrs({'aria-current': active ? 'true' : undefined, 'aria-label': operation.label}),
											ROW_OPEN,
											operation.key
										)
										.children(
											appTile(h, operation.app, apps),
											h.span.class('scope-op-name').children(
												h.code.children(
													pipe(
														operation.title,
														String.split('/'),
														Array.flatMap((part, index) => (index === 0 ? [part] : [h.wbr, '/', part]))
													)
												),
												h.small.children(operation.app, operation.failed && failedMark(h, operation.failures))
											),
											h.span
												.style({font: '400 14px/1.2 var(--font-sans)', textAlign: 'end', whiteSpace: 'nowrap'})
												.children(operation.runs),
											h.span
												.style({font: '400 14px/1.2 var(--font-sans)', textAlign: 'end', whiteSpace: 'nowrap'})
												.children(operation.p95)
										)
								)
						})
					)
			)
	function rows(figures: Option.Option<Parameters<typeof summary>[1]>) {
		const figure = String.isEmpty(query) && Option.getOrUndefined(Option.map(figures, found => summary(h, found)))
		// The operations' first read: the figure, or its place, over bones where the operations will be.
		if (PaneRead.is('Loading')(screen.listRead)) return [figure, bones(h, 'operations', 8)]
		const notice = screen.overviewNotice ?? (String.isEmpty(query) ? screen.activityNotice : undefined)
		return [
			Predicate.isNotUndefined(notice) && retryRow(h, notice, screen.retry),
			// A search lists only the operations it finds, without the figure.
			figure,
			table,
			Predicate.isUndefined(notice) &&
				Array.isReadonlyArrayEmpty(operations) &&
				none(h, String.isEmpty(query) ? 'No runs in this range' : 'No matching operations')
		]
	}
	return Option.match(Option.fromUndefinedOr(screen.activity), {
		// Until the runs are read the figure's place is held, unless their read failed, which the notice says.
		onNone: () =>
			list(h, {
				key: 'home',
				rows: rows(
					Option.liftPredicate(
						{chart: Option.none(), failed: 0, runs: '—', unit: runsUnit(0)},
						() => !screen.activityFailed
					)
				)
			}),
		onSome: activity => {
			const drawn = boardOfActivity(activity, 'web')
			return picking(h, 'home', screen, drawn.board, (picked: Picked) => {
				const moment = Option.match(picked.at, {
					onNone: () => ({
						failures: Number.sumAll(Array.map(drawn.board.moments, Struct.get('failures'))),
						runs: Number.sumAll(Array.map(drawn.board.moments, Struct.get('runs')))
					}),
					onSome: index => drawn.board.moments[index] ?? {failures: 0, runs: 0}
				})
				const chart = boardChart(drawn.board, screen, picked, {
					down: drawn.bars.total.down,
					height: CHART_HEIGHT,
					label: 'Runs',
					up: drawn.bars.total.up
				})
				return list(h, {
					key: 'home',
					rows: rows(
						Option.some({
							chart: Option.some({...Struct.omit(chart, ['grid']), summary: true, ticks: []}),
							failed: screen.activityUnread ? 0 : moment.failures,
							runs: screen.activityUnread ? '—' : countFormat.format(moment.runs),
							unit: Option.match(picked.at, {
								onNone: () => runsUnit(moment.runs),
								onSome: index => `${runsUnit(moment.runs)} at ${momentLabel(drawn.board, screen.activityRange, index)}`
							})
						})
					)
				})
			})
		}
	})
}
