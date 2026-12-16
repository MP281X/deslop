import {Array, Number, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import '@deslop/components/web/scope.css'
import type {Press, SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {inlineRow, statusMessage} from '@deslop/components/web/styles'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {linePaths, olderLabel} from '#activity/shared.ts'
import {appTile} from '#activity/web.ts'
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

// Every app's hour, the newest failure first and the quiet apps last, each a line under quarter-hour rules, red where it reaches a failed run, a quiet app's blank; a row opens the app's operations. A replayed hour names itself and offers the live one back.
function hourSection(h: WebHost, screen: ScopeScreen) {
	const live = screen.hour.live
		? undefined
		: screen.incidents.live(Row.Action(h).attr('data-live', ''), 'click').children('Live')
	const options = screen.hour.live ? {caption: 'Last hour'} : {trailing: live}
	if (PaneRead.is('Loading')(screen.hour.read)) {
		return section(h, 'hour', screen.hour.title ?? 'Runs', bones(h, 'apps', 4), options).class('scope-hour')
	}
	if (PaneRead.is('Failed')(screen.hour.read)) return retryRow(h, screen.hour.read.message, screen.retry)
	const lines = screen.hour.lines ?? []
	if (Array.isReadonlyArrayEmpty(lines)) {
		return section(
			h,
			'hour',
			screen.hour.title ?? 'Runs',
			Row.Root(h, {key: 'none'}).children(Row.Content(h).children(Row.Title(h, {text: 'No apps in this hour'}))),
			options
		).class('scope-hour')
	}
	return section(
		h,
		'hour',
		screen.hour.title ?? 'Runs',
		Array.map(lines, line =>
			Row.Root(h, {key: `app:${line.app}`}).children(
				Row.Content(h, {
					current: Option.contains(screen.selection.id, `app:${line.app}`),
					label: line.label,
					target: {href: screen.links.app(line.app), open: link => screen.openApp(link, ROW_OPEN, line.app)}
				})
					.class('scope-hour-row')
					.attr('title', line.label)
					.children(
						appTile(h, line.app),
						h
							.el('svg')
							.attr('class', 'scope-line')
							.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: `0 0 ${Number.decrement(SLOTS)} 40`})
							.children(
								h.el('path').attrs({class: 'scope-line-rules', d: 'M14.75 0V40M29.5 0V40M44.25 0V40'}),
								...Array.map(linePaths(line), path =>
									h
										.el('path')
										.attrs({
											d: path.d,
											'data-failed': path.failed ? '' : undefined,
											'vector-effect': 'non-scaling-stroke'
										})
								)
							)
					)
			)
		),
		options
	).class('scope-hour')
}

// The last ten days' incidents, the newest few first and Show older for a page more: the app's mark, the operation that failed and how long ago. A press replays its hour, a second press the live one; the chosen row is busy until that hour lands. Under the chosen one, the span it broke at and what it said, which opens the trace.
function incidentSection(h: WebHost, screen: ScopeScreen) {
	if (PaneRead.is('Loading')(screen.incidents.read)) {
		return section(h, 'incidents', 'Incidents', bones(h, 'incidents', 3)).class('scope-incidents')
	}
	if (PaneRead.is('Failed')(screen.incidents.read)) return retryRow(h, screen.incidents.read.message, screen.retry)
	if (Array.isReadonlyArrayEmpty(screen.incidents.rows)) {
		return section(
			h,
			'incidents',
			'Incidents',
			Row.Root(h, {key: 'none'}).children(Row.Content(h).children(Row.Title(h, {text: 'None in 10 days'})))
		).class('scope-incidents')
	}
	const replaying = PaneRead.is('Loading')(screen.hour.read)
	return section(h, 'incidents', 'Incidents', [
		...Array.flatMap(screen.incidents.rows, row => {
			const chosen = screen.incidents.chosen === row.trace
			return [
				Row.Root(h, {key: row.id}).children(
					Row.Content(h, {
						current: chosen,
						label: row.label,
						target: {
							href: screen.links.incident(Option.some(row.trace)),
							open: link => screen.incidents.press(link, ROW_OPEN, row.trace)
						}
					})
						.class('scope-incident')
						.attr('aria-busy', chosen && replaying ? 'true' : undefined)
						.children(appTile(h, row.app), Row.Title(h, {text: row.name}), Row.Value(h, {text: row.ago}))
				),
				...pipe(
					Option.toArray(Option.fromUndefinedOr(row.cause)),
					Array.filter(() => chosen),
					Array.map(cause =>
						Row.Root(h, {key: `${row.id}:cause`}).children(
							Row.Content(h, {
								target: {
									href: screen.links.log(row.trace, Option.none()),
									open: link => screen.logTarget(link, ROW_OPEN, row.trace, Option.none())
								}
							})
								.class('scope-cause')
								.children(
									Row.Labels(h).children(
										cause.span ? h.code.children(cause.name) : Row.Line(h, {wrap: true}).children(cause.name),
										Predicate.isNotUndefined(cause.line) && Row.Line(h, {wrap: true}).children(cause.line)
									)
								)
						)
					)
				)
			]
		}),
		screen.incidents.older > 0 &&
			Row.Root(h, {key: 'older'}).children(
				Row.Content(h),
				screen.incidents.showOlder(Row.Action(h), 'click').children(olderLabel(screen.incidents.more))
			)
	]).class('scope-incidents')
}

// The home: every app's hour over the last ten days' incidents. The logs and metrics have their own pages, each with its search.
export function home(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return list(h, {key: 'home', rows: logResults(h, screen, filter)})
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	// Wide enough, the hour and the incidents stand side by side.
	return list(h, {
		key: 'home',
		rows: [
			Predicate.isNotUndefined(screen.incidents.notice) &&
				retryRow(h, screen.incidents.notice, screen.retry).class('scope-notice'),
			hourSection(h, screen),
			incidentSection(h, screen)
		]
	}).class('scope-home')
}
