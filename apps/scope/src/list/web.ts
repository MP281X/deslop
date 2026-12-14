import {Array, Number, Option, Order, Predicate, Record, String, Struct, pipe} from 'effect'

import {countFormat, durationFigure, inZone} from '@deslop/components/format'
import '@deslop/components/web/scope.css'
import type {Press, SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {inlineRow, statusMessage} from '@deslop/components/web/styles'

import type {ScopeScreen} from '#app'

import {runsUnit} from '#activity/screen.ts'
import {sourceMark} from '#activity/shared.ts'
import {appTile} from '#activity/web.ts'
import {metricRows} from '#metrics/screen.ts'
import {operationGroups} from '#operations/screen.ts'
import type {OperationRow} from '#operations/screen.ts'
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

// An app's pixel mark at 16 px, a whole multiple of its art.
export function appMark(h: WebHost, app: string) {
	return Option.match(Option.fromUndefinedOr(sourceMark(app)), {
		onNone: () =>
			h.span
				.class('scope-mark')
				.attr('aria-hidden', 'true')
				.children(Icon(h, 'terminal', 16)),
		onSome: source => h.img.class('scope-mark').attrs({alt: '', height: '16', src: source, width: '16'})
	})
}

// A group's label and how many it holds, spanning the table.
function groupHeading(h: WebHost, key: string, label: string, count: number) {
	return h.h2
		.key(key)
		.class('scope-group')
		.children(label, h.span.children(countFormat.format(count)))
}

// One operation in the table's four columns: its app's mark unless its group names the app, its name, the failed runs, the runs and the p95.
function operationRow(h: WebHost, screen: ScopeScreen, operation: OperationRow, options: {readonly nested: boolean}) {
	const active = Option.isSome(screen.selection.id) && screen.defaultId === operation.id
	return h.div
		.key(operation.id)
		.class('scope-op')
		.attrs({'data-active': active ? '' : undefined, 'data-nested': options.nested ? '' : undefined, role: 'listitem'})
		.children(
			screen
				.openOperation(
					RowLink(h, Option.some(screen.links.operation(operation.key)))
						.class('scope-op-link')
						.attrs({'aria-current': active ? 'true' : undefined, 'aria-label': operation.label}),
					ROW_OPEN,
					operation.key
				)
				.children(
					h.span.class('scope-op-name').children(
						!options.nested && appMark(h, operation.app),
						h.span.children(
							h.code.children(operation.title),
							h.small
								.class('scope-op-line')
								.attr('aria-hidden', 'true')
								.children(
									...(operation.failed
										? [h.b.children(operation.failures), ` of ${operation.runs} failed`]
										: [`${operation.runs} ${runsUnit(operation.count)}`]),
									` · p95 ${operation.p95}`
								)
						)
					),
					h.b.children(operation.failed ? operation.failures : ''),
					h.span.class('scope-runs').children(operation.runs),
					Row.Figure(h, durationFigure(operation.p95Ms))
				)
		)
}

// The operations' table: its column heads, the failing ones on their own, then each app's healthy ones behind a disclosure that says how many it holds; an open group shows its first few and a row for the rest.
function operationsTable(
	h: WebHost,
	screen: ScopeScreen,
	operations: readonly OperationRow[],
	options: {readonly searched: boolean}
) {
	const groups = operationGroups(operations, {
		active: Option.fromUndefinedOr(screen.defaultId),
		searched: options.searched,
		toggled: screen.toggled
	})
	return h.section
		.key('operations')
		.class('scope-ops')
		.attr('aria-label', 'Operations')
		.children(
			h.div
				.class('scope-ops-head')
				.attr('aria-hidden', 'true')
				.children(
					h.span.children('Operation'),
					h.span.children('Failed'),
					h.span.children('Runs'),
					h.span.children('p95')
				),
			...(Array.isReadonlyArrayEmpty(groups.failing)
				? []
				: [
						groupHeading(h, 'failing', 'Failing', groups.failing.length),
						h.div
							.key('failing-rows')
							.class('scope-rows')
							.attr('role', 'list')
							.children(Array.map(groups.failing, operation => operationRow(h, screen, operation, {nested: false})))
					]),
			...(Array.isReadonlyArrayEmpty(groups.healthy)
				? []
				: [
						groupHeading(h, 'healthy', 'Healthy', groups.healthyCount),
						...Array.map(groups.healthy, group =>
							h.div
								.key(`group:${group.app}`)
								.class('scope-rows')
								.children(
									screen
										.toggleGroup(h.button, 'click', group.app)
										.class('scope-app')
										.attrs({'aria-expanded': group.open ? 'true' : 'false', type: 'button'})
										.children(
											Icon(h, group.open ? 'chevron.down' : 'chevron.right', 14),
											appMark(h, group.app),
											h.span.children(group.app),
											h.span.class('scope-count').children(countFormat.format(group.count))
										),
									h.div
										.class('scope-rows')
										.attr('role', 'list')
										.attr('aria-label', group.app)
										.children(Array.map(group.rows, operation => operationRow(h, screen, operation, {nested: true}))),
									group.hidden > 0 &&
										screen
											.toggleGroup(h.button, 'click', `all:${group.app}`)
											.class('scope-more')
											.attr('type', 'button')
											.children(`${countFormat.format(group.hidden)} more`)
								)
						)
					])
		)
}

// The list: every operation of the range, failing first, then each app's healthy ones in a group. The search finds operations by name or app, metrics by name, or log entries by their text.
export function home(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return list(h, {key: 'home', rows: logResults(h, screen, filter)})
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	// The operations' first read: bones where the operations will be.
	if (PaneRead.is('Loading')(screen.listRead)) return list(h, {key: 'home', rows: bones(h, 'operations', 8)})
	const query = pipe(filter.value, String.trim, String.toLowerCase)
	const operations = Array.filter(screen.operations, operation =>
		String.includes(String.toLowerCase(`${operation.app} ${operation.title}`), query)
	)
	const notice = screen.overviewNotice ?? (String.isEmpty(query) ? screen.activityNotice : undefined)
	return list(h, {
		key: 'home',
		rows: [
			Predicate.isNotUndefined(notice) && retryRow(h, notice, screen.retry),
			Array.isReadonlyArrayNonEmpty(operations) &&
				operationsTable(h, screen, operations, {searched: String.isNonEmpty(query)}),
			Predicate.isUndefined(notice) &&
				Array.isReadonlyArrayEmpty(operations) &&
				none(h, String.isEmpty(query) ? 'No runs in this range' : 'No matching operations')
		]
	})
}

// The range's runs and failed runs, said once in the list's header.
export function operationsLine(operations: readonly OperationRow[]) {
	const runs = Number.sumAll(Array.map(operations, Struct.get('count')))
	const failed = Number.sumAll(Array.map(operations, Struct.get('failedCount')))
	return `${countFormat.format(runs)} ${runsUnit(runs)} · ${countFormat.format(failed)} failed`
}
