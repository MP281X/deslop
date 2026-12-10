import {Array, Function, Option, String, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {kpiStrip} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {chartCell, headerActions, list, row, rowAction, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {boardOfActivity} from '#activity/screen.ts'
import type {Row} from '#activity/screen.ts'
import {boardChart, picking} from '#activity/web.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {spanChart} from '#traces/web.ts'

const ERROR = 'var(--design-error)'
const HUE = 'var(--design-accent-scope)'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: {...READY, problem: Option.some(line)},
		title: ''
	} satisfies ColumnOptions<never>
}

// A page of log entries, newest first, with its pager beneath.
function logs(h: WebHost, screen: ScopeScreen, scope: LogScope, title: string, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries)) return []
	return [
		section(h, `logs:${scope}`, title, [
			...Array.map(page.entries, log =>
				row(h, {
					color: log.failed ? ERROR : undefined,
					id: log.id,
					mono: true,
					name: log.text,
					value: log.time,
					wrap: true
				})
			),
			(page.previous || page.next) &&
				row(h, {
					action: [
						page.previous &&
							rowAction(h, {disabled: false, hue: HUE, label: 'Previous logs'}, (el, event) =>
								screen.logPage(el, event, scope, 'previous')
							),
						page.next &&
							rowAction(h, {disabled: false, hue: HUE, label: 'Next logs'}, (el, event) =>
								screen.logPage(el, event, scope, 'next')
							)
					],
					id: 'pager',
					name: ''
				})
		])
	]
}

// The runs of the operation, the one under the waterfall marked.
function runs(h: WebHost, screen: ScopeScreen) {
	if (!Array.isReadonlyArrayNonEmpty(screen.runs)) return false
	return section(
		h,
		'runs',
		'Runs',
		Array.map(screen.runs, item =>
			row(h, {
				active: item.id === screen.activeTrace ? 'chosen' : undefined,
				color: Option.isSome(item.problem) ? ERROR : undefined,
				id: item.id,
				link: {href: screen.links.run(item.id), open: link => screen.selection.select(link, ROW_OPEN, item.id)},
				name: item.title,
				value: Option.getOrUndefined(item.trailing)
			})
		)
	)
}

// The chosen span's failure and attributes under its name, and its logs.
function span(h: WebHost, screen: ScopeScreen, ready: Ready) {
	const found = Option.getOrUndefined(ready.span)
	const rows =
		found === undefined
			? []
			: [
					...Option.match(found.failure, {
						onNone: Array.empty,
						onSome: error => [
							row(h, {color: ERROR, id: 'failure', name: error.title}),
							row(h, {color: ERROR, id: 'failure:message', mono: true, name: error.message, wrap: true})
						]
					}),
					// Each attribute by its name, its value beside it, which may be long.
					...Array.map(found.fields, field =>
						row(h, {
							action: Option.getOrUndefined(
								Option.map(Option.fromUndefinedOr(field.url), url =>
									h.a.class('split-button').attrs({href: url, rel: 'noreferrer', target: '_blank'}).children('Open')
								)
							),
							id: field.id,
							mono: true,
							name: field.label,
							value: field.value,
							wrap: true
						})
					)
				]
	return [
		...(found !== undefined && Array.isReadonlyArrayNonEmpty(rows) ? [section(h, 'span', found.title, rows)] : []),
		...(ready.spanMissing
			? [section(h, 'missing', '', row(h, {id: 'missing', name: 'No kept span has this locator'}))]
			: []),
		...logs(h, screen, 'span', 'Logs', ready.spanLogs),
		...logs(h, screen, 'trace', 'Trace logs', ready.logs)
	]
}

// The chosen operation: its own chart over its runs, the chosen run's spans along time at full width, then the chosen span.
function body(
	h: WebHost,
	screen: ScopeScreen,
	ready: Ready,
	chart: Option.Option<ReturnType<typeof chartCell<never>>>
) {
	const key = Option.match(screen.operationHeading, {onNone: () => ready.title, onSome: found => found.name})
	return h.div.key(`operation:${key}`).children(
		list(h, {
			columns: true,
			key: `runs:${key}`,
			rows: [
				kpiStrip(h, 'kpis', [
					// Every run of the range, not only the kept ones listed below.
					...Option.match(screen.operationHeading, {
						onNone: Array.empty,
						onSome: found => [
							{label: 'Runs', value: countFormat.format(found.runs)},
							{
								color: found.failures > 0 ? ERROR : undefined,
								label: 'Failed',
								value: countFormat.format(found.failures)
							}
						]
					}),
					{label: 'Spans', value: countFormat.format(ready.chart.spans.length)}
				]),
				...Option.toArray(chart),
				runs(h, screen)
			]
		}),
		...(Array.isReadonlyArrayNonEmpty(ready.chart.spans)
			? [
					list(h, {
						key: `waterfall:${key}`,
						rows: section(h, 'waterfall', ready.line, spanChart(h, screen, ready.chart))
					})
				]
			: []),
		list(h, {columns: true, key: `span:${key}`, rows: span(h, screen, ready)})
	)
}

// The detail beside or over the list: the chosen operation, else the first of the list.
export function detail(h: WebHost, screen: ScopeScreen): ColumnOptions<never> {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			// The operation's own chart is the list's, cut to it.
			content: () =>
				Option.match(
					Option.all({activity: Option.fromUndefinedOr(screen.activity), heading: screen.operationHeading}),
					{
						onNone: () => body(h, screen, found, Option.none()),
						onSome: own => {
							const drawn = boardOfActivity(own.activity, 'web')
							return pipe(
								drawn.board.rows,
								Array.findFirstIndex(
									(candidate: Row) =>
										candidate.app === own.heading.key.app &&
										candidate.name === own.heading.key.name &&
										candidate.runtime === own.heading.key.runtime
								),
								Option.match({
									onNone: () => body(h, screen, found, Option.none()),
									onSome: index =>
										picking(h, `detail:${own.heading.name}`, screen, drawn.board, picked =>
											body(
												h,
												screen,
												found,
												Option.some(
													chartCell(h, {
														chart: boardChart(drawn.board, screen, picked, {
															down: drawn.bars.rows[index]?.down ?? [],
															height: 'clamp(160px, 28dvh, 320px)',
															label: `${own.heading.name} runs`,
															up: drawn.bars.rows[index]?.up ?? []
														}),
														total: Option.none()
													})
												)
											)
										)
								})
							)
						}
					}
				),
			controls: Array.isReadonlyArrayNonEmpty(screen.detailToolbar)
				? headerActions(h, {actions: screen.detailToolbar, choose: screen.toolbar.choose})
				: undefined,
			read: screen.detailRead,
			subtitle:
				heading === undefined
					? found.line
					: pipe([heading.app, heading.side], Array.filter(String.isNonEmpty), Array.join(' · ')),
			title: heading?.name ?? found.title
		}
	}
	if (found.state === 'empty') {
		if (heading !== undefined) return unavailable('No traces in this time frame')
		if (Option.isSome(screen.selection.id)) return unavailable('Not found')
		return unavailable('No operations')
	}
	// While the trace is on its way or failed, the pane draws that state in place of this.
	return {content: Function.constUndefined, read: screen.detailRead, title: heading?.name ?? ''}
}
