import {Array, Number, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {Figure, countFormat, durationFigure, inZone, percentFigure} from '@deslop/components/format'
import '@deslop/components/web/scope.css'
import type {Press, SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row, quantity, stateMark} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {inlineRow, statusMessage} from '@deslop/components/web/styles'

import type {ScopeScreen} from '#app'

import {runsUnit} from '#activity/screen.ts'
import {appTile} from '#activity/web.ts'
import {metricRows} from '#metrics/screen.ts'
import {operationGroups, operationTotals} from '#operations/screen.ts'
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
									appTile(h, metric.app),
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

// The range's runs over every operation, the failed share drawn in red over the passed in green, and what failed said in its state.
function totals(h: WebHost, operations: readonly OperationRow[]) {
	const sum = operationTotals(operations)
	// A failure still shows as a sliver beside thousands of runs.
	const share = sum.failed > 0 ? Number.max(1.5, (sum.failed / Number.max(1, sum.runs)) * 100) : 0
	return h.div
		.key('totals')
		.class('scope-totals')
		.children(
			h.span.class('scope-totals-runs').children(`${countFormat.format(sum.runs)} ${runsUnit(sum.runs)}`),
			h.span
				.class('scope-share')
				.attrs({'aria-hidden': 'true'})
				.children(
					share > 0 && h.i.style({background: colors.error, width: `${share}%`}),
					h.i.class('scope-share-passed').style({background: colors.healthy})
				),
			sum.failed > 0
				? Row.State(h, 'error', `${countFormat.format(sum.failed)} failed`)
				: Row.State(h, 'healthy', 'All passing')
		)
}

// One operation on the table's four columns: its mark and name, its failed share as a red bar before the failed count, its runs and its p95. Folded, its runs and p95 move under its name and its failed share stands over its bar.
function operationRow(h: WebHost, screen: ScopeScreen, operation: OperationRow, options: {readonly nested: boolean}) {
	const active = Option.isSome(screen.selection.id) && screen.defaultId === operation.id
	const share = operation.failedCount / Number.max(1, operation.count)
	return h.div
		.key(operation.id)
		.class('scope-op')
		.attrs({
			'data-active': active ? '' : undefined,
			'data-failed': operation.failed ? '' : undefined,
			'data-nested': options.nested ? '' : undefined,
			role: 'listitem'
		})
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
						options.nested
							? h.span.class('scope-op-mark').children(stateMark(h, 'healthy'))
							: appTile(h, operation.app),
						h.span.class('scope-op-labels').children(
							h.code.children(operation.title),
							h.small
								.class('scope-op-line')
								.attr('aria-hidden', 'true')
								.children(
									...(operation.failed
										? [h.b.children(`${operation.failures} failed`), ` of ${operation.runs}`]
										: [`${operation.runs} ${runsUnit(operation.count)}`]),
									' · ',
									h.span.children(`p95 ${operation.p95}`)
								)
						)
					),
					h.span
						.class('scope-op-failed')
						.children(
							quantity(h, share, Figure.make({prefix: '', slot: 'none', unit: '', value: operation.failures}), {
								tone: 'error',
								width: 24
							}),
							operation.failed &&
								quantity(h, share, percentFigure(share * 100), {stacked: true, tone: 'error'}).attr('data-folded', '')
						),
					h.span.class('scope-op-runs').children(operation.runs),
					Row.Figure(h, durationFigure(operation.p95Ms))
				)
		)
}

// The operations' table: its column heads, the failing operations, then the healthy ones folded by app, each app's disclosure saying how many it holds and that all pass; an open app shows its first few and a row for the rest.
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
			Array.isReadonlyArrayNonEmpty(groups.failing) &&
				section(
					h,
					'failing',
					'Failing',
					Array.map(groups.failing, operation => operationRow(h, screen, operation, {nested: false})),
					{count: groups.failing.length}
				),
			Array.isReadonlyArrayNonEmpty(groups.healthy) &&
				section(
					h,
					'healthy',
					'Healthy',
					Array.map(groups.healthy, group =>
						h.div
							.key(`group:${group.app}`)
							.class('scope-group')
							.attr('role', 'listitem')
							.children(
								screen
									.toggleGroup(h.button, 'click', group.app)
									.class('scope-app')
									.attrs({'aria-expanded': group.open ? 'true' : 'false', type: 'button'})
									.children(
										Icon(h, group.open ? 'chevron.down' : 'chevron.right', 14),
										appTile(h, group.app),
										h.span.class('scope-app-name').children(group.app),
										h.span.class('split-count').children(countFormat.format(group.count)),
										h.span.class('scope-app-state').children(Row.State(h, 'healthy', 'All passing'))
									),
								group.open &&
									h.div
										.class('scope-rows')
										.attrs({'aria-label': group.app, role: 'list'})
										.children(Array.map(group.rows, operation => operationRow(h, screen, operation, {nested: true}))),
								group.hidden > 0 &&
									screen
										.toggleGroup(h.button, 'click', `all:${group.app}`)
										.class('scope-more')
										.attr('type', 'button')
										.children(`${countFormat.format(group.hidden)} more`)
							)
					),
					{count: groups.healthyCount}
				)
		)
}

// The list: the range's runs with their failed share, then every operation, failing first and the healthy ones folded by app. The search finds operations by name or app, metrics by name, or log entries by their text.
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
			// A search lists only the operations it finds, without the range's totals.
			String.isEmpty(query) && Array.isReadonlyArrayNonEmpty(operations) && totals(h, operations),
			Array.isReadonlyArrayNonEmpty(operations) &&
				operationsTable(h, screen, operations, {searched: String.isNonEmpty(query)}),
			Predicate.isUndefined(notice) &&
				Array.isReadonlyArrayEmpty(operations) &&
				none(h, String.isEmpty(query) ? 'No runs in this range' : 'No matching operations')
		]
	})
}
