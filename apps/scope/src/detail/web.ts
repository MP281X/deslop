import {Array, Duration, Function, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {countFormat, durationFigure, durationOf, figureText, percentFigure} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row, meter, quantity, stateMark} from '@deslop/components/web/row'
import {chartCell, headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {boardOfActivity} from '#activity/screen.ts'
import type {Row as ActivityRow} from '#activity/screen.ts'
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

// A detail part: its heading, a quiet note on the same baseline and, at its end, what holds for all of it, over its content.
function part(
	h: WebHost,
	key: string,
	title: string,
	content: View.Input<never>,
	facts: {readonly note?: string; readonly trailing?: View.Input<never>} = {}
) {
	return h.section
		.key(key)
		.class('scope-part')
		.attr('aria-label', title)
		.children(
			h.div
				.class('scope-part-head')
				.children(
					h.h2.children(title),
					Predicate.isNotUndefined(facts.note) && h.span.children(facts.note),
					Predicate.isNotUndefined(facts.trailing) && h.span.class('scope-part-end').children(facts.trailing)
				),
			content
		)
}

// The slowest kept runs: each run's age, whether it passed or the span it failed in, and its duration as a bar in its state's colour; the one under the waterfall marked.
function runs(h: WebHost, screen: ScopeScreen) {
	const slowest = Array.take(screen.runs, SLOWEST)
	if (!Array.isReadonlyArrayNonEmpty(slowest)) return false
	const longest = Array.reduce(slowest, 1, (most, item) => Number.max(most, Duration.toMillis(item.duration)))
	return part(
		h,
		'runs',
		'Slowest runs',
		h.div.attr('role', 'list').children(
			Array.map(slowest, item =>
				Row.Root(h, {key: item.id}).children(
					Row.Content(h, {
						current: item.id === screen.activeTrace,
						label: pipe(
							[item.title, item.line, Option.getOrElse(item.trailing, Function.constant(''))],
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
									Option.match(item.failedIn, {
										onNone: () => Row.State(h, 'healthy', 'Passed'),
										onSome: broken =>
											Row.Status(h, {tone: 'error'}).children(stateMark(h, 'error'), h.code.children(broken))
									})
								),
							quantity(h, Duration.toMillis(item.duration) / longest, item.figure, {
								tone: Option.isSome(item.failedIn) ? 'error' : 'healthy',
								width: 48
							})
						)
				)
			)
		)
	)
}

// The range's figures for the operation: its runs, its failed runs beside their share as a ring, and its p95.
function figures(h: WebHost, heading: Option.Option.Value<ScopeScreen['operationHeading']>) {
	const share = heading.failures / Number.max(1, heading.runs)
	const p95 = durationFigure(heading.p95)
	return h.dl
		.key('figures')
		.class('scope-figures')
		.children(
			h.div.children(h.dt.children('Runs'), h.dd.children(countFormat.format(heading.runs))),
			h.div.children(
				h.dt.children('Failed'),
				h.dd
					.attr('data-failed', heading.failures > 0 ? '' : undefined)
					.children(
						heading.failures > 0 && meter(h, share, {ring: 22, thickness: 0.32, tone: 'error'}),
						countFormat.format(heading.failures),
						heading.failures > 0 && h.i.children(figureText(percentFigure(share * 100)))
					)
			),
			h.div.children(h.dt.children('p95'), h.dd.children(p95.value, h.i.children(p95.unit)))
		)
}

// The selected span's attributes and logs.
function span(h: WebHost, screen: ScopeScreen, ready: Ready) {
	const found = Option.getOrUndefined(ready.span)
	const rows = Predicate.isUndefined(found)
		? []
		: Array.map(found.fields, field =>
				Row.Root(h, {code: true, key: field.id}).children(
					Row.Content(h).children(
						Row.Title(h, {text: field.label, wrap: true}),
						!String.isEmpty(field.value) && Row.Value(h, {full: field.full, text: field.value, wrap: true})
					),
					Predicate.isNotUndefined(field.url) && Row.ActionLink(h, {href: field.url}).children('Open')
				)
			)
	return [
		...(Predicate.isNotUndefined(found) && Array.isReadonlyArrayNonEmpty(rows)
			? [section(h, 'span', found.title, rows)]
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

// The operation: why its trace failed, its figures, its runs over the range beside its slowest runs, the trace's waterfall, then the chosen span. Until the chosen run's trace is read, the figures, chart and runs stay drawn from the operation, and only the waterfall waits.
function body(h: WebHost, screen: ScopeScreen, ready: Option.Option<Ready>, chart: View.Input<never>) {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const key = heading?.name ?? Option.match(ready, {onNone: Function.constant(''), onSome: found => found.title})
	const picked = Option.isSome(screen.route.search.trace)
	return h.div.key(`operation:${key}`).children(
		screen.copyFailed && retryRow(h, 'Couldn’t copy trace link', screen.copyTrace),
		Predicate.isNotUndefined(screen.detailNotice) && retryRow(h, screen.detailNotice, screen.retry),
		...Option.toArray(
			pipe(
				ready,
				Option.flatMap(Struct.get('failure')),
				Option.map(failure => failureLine(h, failure))
			)
		),
		Predicate.isNotUndefined(heading) && figures(h, heading),
		h.div.key('columns').class('scope-columns').children(chart, runs(h, screen)),
		Option.match(ready, {
			onNone: () => part(h, 'waterfall', 'Spans', bones(h, 'spans', 6)),
			onSome: found =>
				Array.isReadonlyArrayNonEmpty(found.chart.spans) &&
				part(h, 'waterfall', runTitle(found, {picked}), spanChart(h, screen, found.chart), {trailing: found.facts})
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
									part(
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
											note: `per ${durationOf(Duration.millis(drawn.board.slot))}`,
											// The passed runs green over the failed ones red, keyed at the heading's end.
											trailing: h.span
												.class('scope-legend')
												.children(
													h.span.children(h.i.style({background: colors.healthy}), 'passed'),
													h.span.children(h.i.style({background: colors.error}), 'failed')
												)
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

// The detail's header: the app's mark, the operation's name in mono, and whether it is failing.
function header(h: WebHost, heading: ScopeScreen['operationHeading']) {
	return Option.match(heading, {
		onNone: () => ({code: true}),
		onSome: found => ({
			code: true,
			lead: appTile(h, found.app),
			status: found.failures > 0 ? Row.State(h, 'error', 'Failing') : Row.State(h, 'healthy', 'Passing')
		})
	})
}

// The detail beside or over the list: the chosen operation, else the first of the list.
export function detail(h: WebHost, screen: ScopeScreen): ColumnOptions<never> {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			// The operation's own chart is the list's, cut to it.
			content: () => operation(h, screen, Option.some(found)),
			controls: Array.isReadonlyArrayNonEmpty(screen.detailActions)
				? headerActions(h, {actions: screen.detailActions, choose: screen.toolbar.choose})
				: undefined,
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
	if (Predicate.isNotUndefined(heading)) return unavailable('No traces in this time frame')
	if (Option.isSome(screen.selection.id)) return unavailable('Not found')
	return {content: Function.constUndefined, read: READY, title: ''}
}
