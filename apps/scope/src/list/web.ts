import {Array, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import '@deslop/components/web/scope.css'
import type {Press, SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row, meter} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {inlineRow, statusMessage} from '@deslop/components/web/styles'

import type {ScopeScreen} from '#app'

import {appTile} from '#activity/web.ts'
import {metricRows} from '#metrics/screen.ts'
import {operationGroups, operationsMatching} from '#operations/screen.ts'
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
									appTile(h, metric.app, {failing: metric.failing}),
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

// The icon shows health. Only an operation with errors needs a bar.
function operationsTable(h: WebHost, screen: ScopeScreen, operations: readonly OperationRow[]) {
	const groups = operationGroups(operations)
	function operationRow(operation: OperationRow) {
		const active = Option.isSome(screen.selection.id) && screen.defaultId === operation.id
		return Row.Root(h, {key: operation.id}).children(
			Row.Content(h, {
				current: active,
				label: operation.label,
				target: {
					href: screen.links.operation(operation.key),
					open: link => screen.openOperation(link, ROW_OPEN, operation.key)
				}
			})
				.class('scope-op-link')
				.children(
					appTile(h, operation.app, operation.failed ? {} : {failing: false}),
					h.span
						.class('scope-op-labels')
						.children(
							h.code.children(operation.title),
							operation.failed && meter(h, operation.failureShare, {tone: 'error'})
						)
				)
		)
	}
	return h.section
		.key('operations')
		.class('scope-ops')
		.attr('aria-label', 'Operations')
		.children(
			Array.isReadonlyArrayNonEmpty(groups.failing) &&
				section(h, 'failing', 'Failure rate', Array.map(groups.failing, operationRow)),
			...Array.map(groups.healthy, group =>
				section(h, `app:${group.app}`, group.title, Array.map(group.rows, operationRow))
			)
		)
}

// The list: every operation, failing first and the healthy ones under their app. The search finds operations by name or app, metrics by name, or log entries by their text.
export function home(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return list(h, {key: 'home', rows: logResults(h, screen, filter)})
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	// The operations' first read: bones where the operations will be.
	if (PaneRead.is('Loading')(screen.listRead)) return list(h, {key: 'home', rows: bones(h, 'operations', 8)})
	const query = String.trim(filter.value)
	const operations = operationsMatching(screen.operations, query)
	const notice = screen.overviewNotice ?? (String.isEmpty(query) ? screen.activityNotice : undefined)
	return list(h, {
		key: 'home',
		rows: [
			Predicate.isNotUndefined(notice) && retryRow(h, notice, screen.retry),
			Array.isReadonlyArrayNonEmpty(operations) && operationsTable(h, screen, operations),
			Predicate.isUndefined(notice) &&
				Array.isReadonlyArrayEmpty(operations) &&
				none(h, String.isEmpty(query) ? 'No runs in this range' : 'No matching operations')
		]
	})
}
