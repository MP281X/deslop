import {Array, Filter, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {compactCountFormat, inZone} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones, chartBones} from '@deslop/components/web/place'
import {chartCell, list, row, rowAction, section} from '@deslop/components/web/split'
import type {RowMark} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {boardOfActivity, runsUnit} from '#activity/screen.ts'
import {appTile, boardChart, picking} from '#activity/web.ts'
import type {Picked} from '#activity/web.ts'
import {metricRows} from '#metrics/screen.ts'
import type {BrowserParts} from '#search/screen.ts'

const ERROR = 'var(--design-error)'
const HUE = 'var(--design-accent-scope)'

// The home chart's plot height, which its place holds while the runs are read.
const CHART_HEIGHT = '140px'

const MODES = [
	{id: 'operations', label: 'Operations'},
	{id: 'metrics', label: 'Metrics'},
	{id: 'logs', label: 'Logs'}
] as const

export function retryRow(h: WebHost, message: string, press: Press) {
	return section(
		h,
		message,
		'',
		row(h, {
			action: rowAction(h, {disabled: false, hue: HUE, label: 'Retry'}, press),
			color: ERROR,
			id: message,
			name: message,
			wrap: true
		})
	)
}

// One line in the middle of the list, for a search in progress or one that found nothing.
function none(h: WebHost, text: string) {
	return h.div.key('none').class('split-state').attr('role', 'status').children(h.p.children(text))
}

// The search field and what it searches: operations by name, or log entries by their text.
export function searchField(h: WebHost, filter: BrowserParts) {
	return h.form
		.key('search')
		.class('split-add')
		.attr('role', 'search')
		.on('submit', Function.constUndefined, {preventDefault: 'always'})
		.children(
			filter
				.input(h.input, 'input')
				.attrs({
					'aria-label': filter.label,
					autocapitalize: 'none',
					autocomplete: 'off',
					enterkeyhint: 'search',
					placeholder: filter.label,
					spellcheck: 'false',
					type: 'search'
				})
				.value(filter.value),
			h.div
				.class('split-range')
				.attrs({'aria-label': 'Search', role: 'group'})
				.children(
					Array.map(MODES, mode =>
						filter
							.changeMode(h.button.key(mode.id).attr('type', 'button'), 'click', mode.id)
							.attr('aria-pressed', filter.mode === mode.id ? 'true' : 'false')
							.children(mode.label)
					)
				)
		)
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
				row(h, {
					color: log.level === 'error' ? ERROR : undefined,
					id: `log:${log.id}`,
					link: Option.getOrUndefined(
						Option.map(log.trace, trace => ({
							href: screen.links.log(trace, log.span),
							open: (link: ReturnType<typeof RowLink<never>>) => screen.logTarget(link, ROW_OPEN, trace, log.span)
						}))
					),
					name: log.message,
					value: inZone(log.time, 'second'),
					wrap: true
				})
			)
		)
	]
}

// The metrics the range holds, grouped by app, the failing ones first; a row opens its chart, facts and labels.
function metricResults(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (screen.metricsRead.loading) return list(h, {key: 'home', rows: bones(h, 'metrics', 8)})
	const notice = screen.metricsNotice !== undefined && retryRow(h, screen.metricsNotice, screen.retry)
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		return list(h, {key: 'home', rows: [notice === false ? none(h, 'No metrics in this time frame') : notice]})
	}
	const apps = pipe(
		screen.metrics?.metrics ?? [],
		Array.map(metric => metric.app),
		Array.dedupe,
		Array.sort(Order.String)
	)
	return list(h, {
		key: 'home',
		rows: [
			notice,
			...pipe(
				metrics,
				Array.groupBy(metric => metric.app),
				Record.toEntries,
				Array.map(group =>
					section(
						h,
						`metric:${group[0]}`,
						String.capitalize(group[0]),
						Array.map(group[1], metric =>
							row(h, {
								color: metric.failing ? ERROR : undefined,
								id: `metric:${metric.app}:${metric.name}`,
								link: {
									href: screen.links.metric(metric),
									open: (link: ReturnType<typeof RowLink<never>>) =>
										screen.openMetric(link, ROW_OPEN, {app: metric.app, name: metric.name})
								},
								mark: appTile(h, metric.app, apps),
								name: metric.failing ? `⚠ ${metric.name}` : metric.name,
								subtitle: metric.series > 1 ? `${metric.series} label sets` : undefined,
								value: metric.value
							})
						)
					)
				)
			)
		]
	})
}

// The list: the operations that failed, the chart of runs over the range, then every other operation of each app with its runs. The search finds operations by name, or log entries by their text.
export function home(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return list(h, {key: 'home', rows: logResults(h, screen, filter)})
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	const apps = pipe(
		screen.apps,
		Array.map(app => app.name),
		Array.sort(Order.String)
	)
	const query = pipe(filter.value, String.trim, String.toLowerCase)
	const [failed, calm] = pipe(
		screen.operations,
		Array.filter(operation => String.includes(String.toLowerCase(operation.title), query)),
		Array.partition(Filter.fromPredicate(operation => operation.failed))
	)
	const groups = pipe(
		calm,
		Array.groupBy(operation => operation.key.app),
		Record.toEntries
	)
	const mark: RowMark = Option.isSome(screen.selection.id) ? 'chosen' : 'shown'
	function opening(operation: ScopeScreen['operations'][number]) {
		return {
			active: screen.defaultId === operation.id ? mark : undefined,
			id: operation.id,
			link: {
				href: screen.links.operation(operation.key),
				open: (link: ReturnType<typeof RowLink<never>>) => screen.openOperation(link, ROW_OPEN, operation.key)
			},
			mark: appTile(h, operation.key.app, apps),
			name: operation.title,
			wrap: true
		}
	}
	function rows(chart: ReturnType<typeof chartCell<never>> | ReturnType<typeof chartBones<never>>) {
		// The operations' first read: the chart, or its place, over bones where the operations will be.
		if (screen.listRead.loading) return [String.isEmpty(query) && chart, bones(h, 'operations', 8)]
		const notice = screen.overviewNotice ?? (String.isEmpty(query) ? screen.activityNotice : undefined)
		return [
			notice !== undefined && retryRow(h, notice, screen.retry),
			Array.isReadonlyArrayNonEmpty(failed) &&
				section(
					h,
					'answer',
					'Failed',
					Array.map(failed, operation =>
						row(h, {
							...opening(operation),
							color: ERROR,
							subtitle: Option.getOrUndefined(operation.hint),
							value: operation.failures
						})
					)
				),
			// A search lists only the operations it finds, without the chart.
			String.isEmpty(query) && chart,
			...Array.map(groups, group =>
				section(
					h,
					`app:${group[0]}`,
					String.capitalize(group[0]),
					Array.map(group[1], operation => row(h, {...opening(operation), value: operation.runs}))
				)
			),
			notice === undefined &&
				Array.isReadonlyArrayEmpty(failed) &&
				Array.isReadonlyArrayEmpty(calm) &&
				none(h, String.isEmpty(query) ? 'No runs in this range' : 'No matching operations')
		]
	}
	return Option.match(Option.fromUndefinedOr(screen.activity), {
		// Until the runs are read the chart's place is held, unless their read failed, which the notice says.
		onNone: () => list(h, {key: 'home', rows: rows(!screen.activityFailed && chartBones(h, CHART_HEIGHT))}),
		onSome: activity => {
			const drawn = boardOfActivity(activity, 'web')
			return picking(h, 'home', screen, drawn.board, (picked: Picked) => {
				const runs = Option.match(picked.at, {
					onNone: () => Number.sumAll(Array.map(drawn.board.moments, moment => moment.runs)),
					onSome: index => drawn.board.moments[index]?.runs ?? 0
				})
				return list(h, {
					key: 'home',
					rows: rows(
						chartCell(h, {
							chart: boardChart(drawn.board, screen, picked, {
								down: drawn.bars.total.down,
								height: CHART_HEIGHT,
								label: 'Runs',
								up: drawn.bars.total.up
							}),
							total: Option.some({
								unit: Option.match(picked.at, {
									onNone: () => runsUnit(runs),
									onSome: index => `${runsUnit(runs)} at ${momentLabel(drawn.board, screen.activityRange, index)}`
								}),
								value: screen.activityUnread ? '—' : compactCountFormat.format(runs)
							})
						})
					)
				})
			})
		}
	})
}
