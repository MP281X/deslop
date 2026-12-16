import {Array, Duration, Function, Number, Option, Predicate, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import {slotCaption} from '@deslop/components/board'
import {rangeLabel} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import {Row, meter, quantity} from '@deslop/components/web/row'
import {chartCell, figureSection, legend, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {boardOfActivity} from '#activity/screen.ts'
import type {Row as ActivityRow} from '#activity/screen.ts'
import {appTitle} from '#activity/shared.ts'
import {appTile, boardChart, picking} from '#activity/web.ts'
import {retryRow} from '#list/web.ts'
import {logs, spanChart, type DetailScreen} from '#traces/web.ts'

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

// The slowest kept runs: each run's age, whether it passed or the span it failed in, and its duration as a bar in its state's colour against the slowest beside its figure; the one under the waterfall marked.
function runs(h: WebHost, screen: DetailScreen) {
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
						quantity(h, Duration.toMillis(item.duration) / longest, item.figure, {
							tone: Option.isSome(item.failedIn) ? 'error' : 'healthy',
							width: 64
						})
					)
			)
		)
	)
}

// Keep the operation’s runs in place while the trace loads. Incidents go straight to the waterfall.
function body(h: WebHost, screen: DetailScreen, ready: Option.Option<Ready>, chart: View.Input<never>) {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const key = heading?.name ?? Option.match(ready, {onNone: Function.constant(''), onSome: found => found.title})
	return h.div
		.key(`operation:${key}`)
		.children(
			Predicate.isNotUndefined(screen.detailNotice) && retryRow(h, screen.detailNotice, screen.retry),
			h.div.key('columns').class('scope-columns').children(chart, runs(h, screen)),
			Option.match(ready, {
				onNone: () => figureSection(h, 'waterfall', 'Spans', bones(h, 'spans', 6)),
				onSome: found => figureSection(h, 'waterfall', '', spanChart(h, screen, found.traceId, found.chart))
			}),
			list(h, {
				key: `span:${key}`,
				rows: Option.match(ready, {onNone: Array.empty, onSome: found => logs(h, screen, found.logs)})
			})
		)
}

// The operation's pane: the chart cut to it from the list's runs, over its body.
function operation(h: WebHost, screen: DetailScreen, ready: Option.Option<Ready>) {
	if (Option.isNone(screen.route.search.operation)) return body(h, screen, ready, false)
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

// An app's operations over the day, the failing first with their failed share; a row opens its runs.
function appOperations(h: WebHost, screen: DetailScreen) {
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
						Row.Root(h, {key: 'none'}).children(
							Row.Content(h).children(Row.Title(h, {text: `No runs in the last ${rangeLabel(screen.range)}`}))
						)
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
export function detail(h: WebHost, screen: DetailScreen): ColumnOptions<never> {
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
		const app = heading?.app ?? Option.getOrUndefined(found.app)
		return {
			code: true,
			content: () => operation(h, screen, Option.some(found)),
			controls: [h.span.class('scope-when').children(Icon(h, 'clock', 14), found.age)],
			lead: Predicate.isUndefined(app) ? undefined : appTile(h, app),
			read: screen.detailRead,
			title: heading?.name ?? found.title
		}
	}
	// A failed read supplies the pane's own state. A loading one keeps the operation drawn when it is known, else the pane's skeleton.
	if (found.state !== 'empty') {
		return {
			code: true,
			content: Function.constUndefined,
			lead: Predicate.isUndefined(heading) ? undefined : appTile(h, heading.app),
			read: screen.detailRead,
			title: heading?.name ?? '',
			waiting: Predicate.isUndefined(heading) ? undefined : () => operation(h, screen, Option.none())
		}
	}
	if (Predicate.isNotUndefined(heading)) return unavailable(`No runs in the last ${rangeLabel(screen.range)}`)
	if (Option.isSome(screen.selection.id)) return unavailable('Not found')
	return {content: Function.constUndefined, read: READY, title: ''}
}
