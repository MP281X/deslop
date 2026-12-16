import {Array, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import '@deslop/components/web/scope.css'
import type {SymbolName} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {inlineRow, statusMessage} from '@deslop/components/web/styles'

import type {ScopeScreen} from '#app'

import {appTile} from '#activity/web.ts'
import {metricRows} from '#metrics/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {viewLinks} from '#search/web.ts'
import type {LogLevel} from '#telemetry/contract.ts'

// Each level's mark, the same as the iPhone's.
const LEVELS = {
	debug: 'ant',
	error: 'xmark.octagon',
	info: 'info.circle',
	trace: 'point.topleft.down.to.point.bottomright.curvepath',
	warn: 'exclamationmark.triangle'
} as const satisfies Record<LogLevel, SymbolName>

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
	if (Predicate.isNotUndefined(filter.problem)) return [none(h, filter.problem)]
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

	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		return list(h, {key: 'home', rows: [none(h, 'No metrics in this time frame')]})
	}

	return list(h, {
		key: 'home',
		rows: [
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

export function home(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	if (filter.mode === 'logs') return list(h, {key: 'home', rows: logResults(h, screen, filter)})
	if (filter.mode === 'metrics') return metricResults(h, screen, filter)
	if (Predicate.isNotUndefined(screen.sidebar)) {
		return list(h, {
			key: 'operations',
			rows: Array.map(screen.sidebar.rows, item =>
				Row.Root(h, {key: item.id}).children(
					Row.Content(h, {
						current: Option.contains(screen.selection.id, item.id),
						label: `${item.name}, ${item.state.label}, ${item.time}`,
						target: {
							href: screen.links.operation(item.key),
							open: link => screen.openOperation(link, ROW_OPEN, item.key)
						}
					}).children(
						Icon(h, item.state.symbol, 14, Option.some(colors[item.state.tone])),
						Row.Title(h, {text: item.name, wrap: true}),
						Row.Value(h, {text: item.time})
					)
				)
			)
		}).class('scope-operations')
	}
	return list(h, {
		key: 'home',
		rows: [
			Row.Root(h, {key: 'overview'}).children(
				Row.Content(h, {
					current: screen.overviewActive,
					target: {href: screen.links.overview(), open: link => screen.openOverview(link, ROW_OPEN, true)}
				}).children(Icon(h, 'waveform.path.ecg', 14), Row.Title(h, {text: 'All apps'}))
			),
			...Array.map(screen.hour.overview?.rows ?? [], row =>
				Row.Root(h, {key: row.id}).children(
					Row.Content(h, {
						current: screen.activeApp === row.app,
						target: {href: screen.links.app(row.app), open: link => screen.openApp(link, ROW_OPEN, row.app)}
					}).children(appTile(h, row.app), Row.Title(h, {text: row.name}))
				)
			),
			...pipe(
				viewLinks(screen.route, filter),
				Array.drop(1),
				Array.map(page =>
					Row.Root(h, {key: page.label}).children(
						Row.Content(h, {target: {href: page.href, open: link => page.press(link, ROW_OPEN)}}).children(
							Icon(h, page.symbol, 14),
							Row.Title(h, {text: page.label})
						)
					)
				)
			)
		]
	}).class('scope-apps')
}
