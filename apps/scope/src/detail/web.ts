import {Array, Duration, Function, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {slotCaption} from '@deslop/components/board'
import {figureText} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row, meter} from '@deslop/components/web/row'
import {chartCell, figureSection, legend, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {boardOfActivity} from '#activity/screen.ts'
import type {Row as ActivityRow} from '#activity/screen.ts'
import {appTitle} from '#activity/shared.ts'
import {appTile, boardChart, picking} from '#activity/web.ts'
import {levelMark, retryRow} from '#list/web.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {failureLine, spanChart} from '#traces/web.ts'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

// The slowest runs listed beside the chart.
const SLOWEST = 5

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// The log entries read so far, oldest first, with More beneath while there are others.
function logs(h: WebHost, screen: ScopeScreen, scope: LogScope, title: string, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.failed) return []
	return [
		section(h, `logs:${scope}`, title, [
			...Array.map(page.entries, log =>
				Row.Root(h, {code: true, key: log.id}).children(
					Row.Content(h).children(
						levelMark(h, log.level),
						Row.Title(h, {text: log.text, tone: log.failed ? 'error' : undefined, wrap: true}),
						!String.isEmpty(log.time) && Row.Value(h, {text: log.time, wrap: true})
					)
				)
			),
			page.more &&
				Row.Root(h, {key: 'pager'}).children(
					Row.Content(h),
					screen.logPage(Row.Action(h, {prominent: true}), 'click', scope).children('More logs')
				),
			page.failed &&
				Row.Root(h, {key: 'pager'}).children(
					Row.Content(h).children(Row.Title(h, {text: 'Couldn’t load logs', tone: 'error'})),
					screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
				)
		])
	]
}

// The slowest kept runs: each run's age, whether it passed or the span it failed in, and its duration as a bar in its state's colour; the one under the waterfall marked.
function runs(h: WebHost, screen: ScopeScreen) {
	const slowest = Array.take(screen.runs, SLOWEST)
	if (!Array.isReadonlyArrayNonEmpty(slowest)) return false
	const longest = Array.reduce(slowest, 1, (most, item) => Number.max(most, Duration.toMillis(item.duration)))
	return section(
		h,
		'runs',
		'Slowest runs',
		Array.map(slowest, item =>
			Row.Root(h, {key: item.id}).children(
				Row.Content(h, {
					current: item.id === screen.activeTrace,
					label: pipe(
						[
							item.title,
							Option.isNone(item.failedIn) ? 'Passed' : item.line,
							Option.getOrElse(item.trailing, Function.constant(''))
						],
						Array.filter(String.isNonEmpty),
						Array.join(', ')
					),
					target: {href: screen.links.run(item.id), open: link => screen.selection.select(link, ROW_OPEN, item.id)}
				})
					.class('scope-run')
					.children(
						h.span.class('scope-run-age').children(item.title),
						h.span
							.class('scope-run-state')
							.children(
								Option.getOrUndefined(
									Option.map(item.failedIn, broken => h.code.attr('title', broken).children(broken))
								)
							),
						meter(h, Duration.toMillis(item.duration) / longest, {
							label: figureText(item.figure),
							tone: Option.isSome(item.failedIn) ? 'error' : 'healthy'
						})
					)
			)
		)
	)
}

// The selected span's attributes and logs.
function span(h: WebHost, screen: ScopeScreen, ready: Ready) {
	const found = Option.getOrUndefined(ready.span)
	const rows = Predicate.isUndefined(found)
		? []
		: Array.map(found.fields, field =>
				Row.Root(h, {code: true, key: field.id}).children(
					// A field that names a page is its link out, marked as leaving the app.
					(Predicate.isUndefined(field.url) ? Row.Content(h) : Row.External(h, {href: field.url})).children(
						Row.Title(h, {text: field.label, wrap: true}),
						!String.isEmpty(field.value) && Row.Value(h, {full: field.full, text: field.value, wrap: true}),
						Predicate.isNotUndefined(field.url) && Icon(h, 'arrow.up.right', 14)
					)
				)
			)
	const failure = Option.map(ready.spanFailure, said => failureLine(h, said))
	return [
		...(Predicate.isNotUndefined(found) && (Array.isReadonlyArrayNonEmpty(rows) || Option.isSome(failure))
			? [section(h, 'span', found.title, [...Option.toArray(failure), ...rows])]
			: []),
		...(ready.spanMissing
			? [
					section(
						h,
						'missing',
						'',
						Row.Root(h, {key: 'missing'}).children(
							Row.Content(h).children(Row.Title(h, {text: 'No kept span has this locator'}))
						)
					)
				]
			: []),
		...logs(h, screen, 'span', 'Logs', ready.spanLogs),
		...logs(h, screen, 'trace', 'Trace logs', ready.logs)
	]
}

// What the waterfall's trace is: the latest failure the operation opened on, a failed run picked from its runs, or a run.
function runTitle(found: Ready, options: {readonly picked: boolean}) {
	if (Option.isNone(found.failure)) return 'Run'
	return options.picked ? 'Failed run' : 'Latest failure'
}

// The operation: why its trace failed, its runs over the range beside its slowest runs, the trace's waterfall, then the chosen span. Until the chosen run's trace is read, the figures, chart and runs stay drawn from the operation, and only the waterfall waits.
function body(h: WebHost, screen: ScopeScreen, ready: Option.Option<Ready>, chart: View.Input<never>) {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const key = heading?.name ?? Option.match(ready, {onNone: Function.constant(''), onSome: found => found.title})
	const picked = Option.isSome(screen.route.search.trace)
	return h.div.key(`operation:${key}`).children(
		Predicate.isNotUndefined(screen.detailNotice) && retryRow(h, screen.detailNotice, screen.retry),
		...Option.toArray(
			pipe(
				ready,
				Option.flatMap(Struct.get('failure')),
				Option.map(failure => failureLine(h, failure))
			)
		),
		h.div.key('columns').class('scope-columns').children(chart, runs(h, screen)),
		Option.match(ready, {
			onNone: () => figureSection(h, 'waterfall', 'Spans', bones(h, 'spans', 6)),
			onSome: found =>
				Array.isReadonlyArrayNonEmpty(found.chart.spans) &&
				figureSection(h, 'waterfall', runTitle(found, {picked}), spanChart(h, screen, found.chart))
		}),
		list(h, {
			key: `span:${key}`,
			rows: Option.match(ready, {onNone: Array.empty, onSome: found => span(h, screen, found)})
		})
	)
}

// The operation's pane: the chart cut to it from the list's runs, over its body.
function operation(h: WebHost, screen: ScopeScreen, ready: Option.Option<Ready>) {
	return Option.match(
		Option.all({activity: Option.fromUndefinedOr(screen.activity), heading: screen.operationHeading}),
		{
			onNone: () => body(h, screen, ready, false),
			onSome: own => {
				const drawn = boardOfActivity(own.activity, 'web')
				return pipe(
					drawn.board.rows,
					Array.findFirstIndex(
						(candidate: ActivityRow) =>
							candidate.app === own.heading.key.app &&
							candidate.name === own.heading.key.name &&
							candidate.runtime === own.heading.key.runtime
					),
					Option.match({
						onNone: () => body(h, screen, ready, false),
						onSome: index =>
							picking(h, `detail:${own.heading.name}`, screen, drawn.board, picked =>
								body(
									h,
									screen,
									ready,
									figureSection(
										h,
										'chart',
										'Runs',
										chartCell(h, {
											chart: boardChart(drawn.board, screen, picked, {
												down: [],
												height: '72px',
												label: `${own.heading.name} runs`,
												up: drawn.bars.rows[index]?.stacked ?? []
											}),
											total: Option.none()
										}),
										{
											caption: slotCaption(drawn.board, screen.activityRange, picked.at),
											// The passed runs green over the failed ones red, keyed at the heading's end.
											trailing: legend(h, [
												{color: colors.healthy, label: 'passed'},
												{color: colors.error, label: 'failed'}
											])
										}
									)
								)
							)
					})
				)
			}
		}
	)
}

// The detail's header: the app's mark and the operation's name in mono.
function header(h: WebHost, heading: ScopeScreen['operationHeading']) {
	return Option.match(heading, {
		onNone: () => ({code: true}),
		onSome: found => ({code: true, lead: appTile(h, found.app)})
	})
}

// An app's operations over the day, the failing first with their failed share; a row opens its runs.
function appOperations(h: WebHost, screen: ScopeScreen) {
	return list(h, {
		key: 'operations',
		rows: [
			Predicate.isNotUndefined(screen.overviewNotice) && retryRow(h, screen.overviewNotice, screen.retry),
			Array.match(screen.operations, {
				onEmpty: () =>
					section(
						h,
						'operations',
						'',
						Row.Root(h, {key: 'none'}).children(Row.Content(h).children(Row.Title(h, {text: 'No runs today'})))
					),
				onNonEmpty: operations =>
					section(
						h,
						'operations',
						'',
						Array.map(operations, row =>
							Row.Root(h, {key: row.id}).children(
								Row.Content(h, {
									label: row.label,
									target: {
										href: screen.links.operation(row.key),
										open: link => screen.openOperation(link, ROW_OPEN, row.key)
									}
								})
									.class('scope-op-link')
									.children(
										h.span
											.class('scope-op-labels')
											.children(h.code.children(row.title), row.failed && meter(h, row.failureShare, {tone: 'error'}))
									)
							)
						)
					)
			})
		]
	})
}

// The detail beside or over the list: an app's operations, the chosen operation, or beside the home the incident it shows.
export function detail(h: WebHost, screen: ScopeScreen): ColumnOptions<never> {
	if (Predicate.isNotUndefined(screen.appPage)) {
		return {
			content: () => appOperations(h, screen),
			lead: appTile(h, screen.appPage),
			read: screen.listRead,
			title: appTitle(screen.appPage)
		}
	}
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			// The operation's own chart is the list's, cut to it.
			content: () => operation(h, screen, Option.some(found)),
			...header(h, screen.operationHeading),
			read: screen.detailRead,
			title: heading?.name ?? found.title
		}
	}
	// A failed read supplies the pane's own state. A loading one keeps the operation drawn when it is known, else the pane's skeleton.
	if (found.state !== 'empty') {
		return {
			content: Function.constUndefined,
			...header(h, screen.operationHeading),
			read: screen.detailRead,
			title: heading?.name ?? '',
			waiting: Predicate.isUndefined(heading) ? undefined : () => operation(h, screen, Option.none())
		}
	}
	if (Predicate.isNotUndefined(heading)) return unavailable('No runs today')
	if (Option.isSome(screen.selection.id)) return unavailable('Not found')
	return {content: Function.constUndefined, read: READY, title: ''}
}
