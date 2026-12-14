import {Array, Duration, Function, Option, Predicate, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {countFormat, durationFigure, durationOf} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {kpiStrip} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row} from '@deslop/components/web/row'
import {chartCell, headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {boardOfActivity} from '#activity/screen.ts'
import type {Row as ActivityRow} from '#activity/screen.ts'
import {boardChart, picking} from '#activity/web.ts'
import {appMark, levelMark, retryRow} from '#list/web.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {spanChart} from '#traces/web.ts'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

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

// A detail section: its heading and quiet facts on one baseline, the trailing fact at its end.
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

// The operation's slowest kept runs: each run's age, where a failed one failed, and its duration; the one drawn above is marked.
function runs(h: WebHost, screen: ScopeScreen) {
	if (!Array.isReadonlyArrayNonEmpty(screen.runs)) return false
	return part(
		h,
		'runs',
		'Slowest runs',
		h.div.attr('role', 'list').children(
			Array.map(screen.runs, item =>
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
								.class('scope-run-where')
								.children(
									String.isEmpty(item.line)
										? ''
										: ['Failed in ', h.code.children(String.replace(item.line, 'Failed in ', ''))]
								),
							Row.Figure(h, item.figure)
						)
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

// Why the trace failed, in one line: the failure's mark and its diagnosis, then the failing span when the diagnosis does not name it.
function failureLine(h: WebHost, failure: {readonly message: string; readonly span: string}) {
	return h.p
		.key('failure')
		.class('scope-failure')
		.attr('role', 'status')
		.children(
			Icon(h, 'xmark.octagon', 16),
			h.span.children(
				failure.message,
				!String.includes(failure.message, failure.span) && [h.span.children(' in '), h.code.children(failure.span)]
			)
		)
}

// The operation: why its trace failed, its figures, its runs over the range, the trace's waterfall and its slowest runs, then the chosen span. Until the chosen run's trace is read, the figures, chart and runs stay drawn from the operation, and only the waterfall waits.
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
		Predicate.isNotUndefined(heading) &&
			kpiStrip(h, 'figures', [
				// Every run of the range, not only the kept ones listed below.
				{label: 'Runs', value: countFormat.format(heading.runs)},
				{label: 'Failed', value: countFormat.format(heading.failures)},
				{label: 'p95', value: durationFigure(heading.p95)}
			]),
		chart,
		Option.match(ready, {
			onNone: () => part(h, 'waterfall', 'Spans', bones(h, 'spans', 6)),
			onSome: found =>
				Array.isReadonlyArrayNonEmpty(found.chart.spans) &&
				part(h, 'waterfall', runTitle(found, {picked}), spanChart(h, screen, found.chart), {trailing: found.line})
		}),
		runs(h, screen),
		list(h, {
			key: `span:${key}`,
			rows: Option.match(ready, {onNone: Array.empty, onSome: found => span(h, screen, found)})
		})
	)
}

// The operation's pane: the chart cut to it from the list's, over its body.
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
												height: 'clamp(72px, 12dvh, 120px)',
												label: `${own.heading.name} runs`,
												up: drawn.bars.rows[index]?.stacked ?? []
											}),
											total: Option.none()
										}),
										{
											note: `per ${durationOf(Duration.millis(drawn.board.slot))}`,
											trailing:
												own.heading.failures > 0 &&
												h.span.class('scope-key').children(h.i.attr('aria-hidden', 'true'), 'failed')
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

// The detail's header: the app's mark, the operation's name in mono and where it runs.
function header(h: WebHost, heading: ScopeScreen['operationHeading']) {
	return Option.match(heading, {
		onNone: () => ({code: true}),
		onSome: found => ({code: true, lead: appMark(h, found.app), subtitle: found.side})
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
			controls: Array.isReadonlyArrayNonEmpty(screen.detailToolbar)
				? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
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
