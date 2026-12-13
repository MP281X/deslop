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
import {retryRow} from '#list/web.ts'
import type {BrowserParts} from '#search/screen.ts'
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

// The log entries read so far, oldest first, with More beneath while there are others.
function logs(h: WebHost, screen: ScopeScreen, scope: LogScope, title: string, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.failed) return []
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
			page.more &&
				row(h, {
					action: rowAction(h, {disabled: false, hue: HUE, label: 'More logs'}, (el, event) =>
						screen.logPage(el, event, scope)
					),
					id: 'pager',
					name: ''
				}),
			page.failed &&
				row(h, {
					action: rowAction(h, {disabled: false, hue: HUE, label: 'Retry'}, (el, event) => screen.retry(el, event)),
					color: ERROR,
					id: 'pager',
					name: 'Couldn’t load logs'
				})
		])
	]
}

// The runs of the operation, a failed one naming its failing span under its age, the one under the waterfall marked.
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
				subtitle: item.line,
				value: Option.getOrUndefined(item.trailing)
			})
		)
	)
}

// The selected span's attributes and logs.
function span(h: WebHost, screen: ScopeScreen, ready: Ready) {
	const found = Option.getOrUndefined(ready.span)
	const rows =
		found === undefined
			? []
			: Array.map(found.fields, field =>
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
	return [
		...(found !== undefined && Array.isReadonlyArrayNonEmpty(rows) ? [section(h, 'span', found.title, rows)] : []),
		...(ready.spanMissing
			? [section(h, 'missing', '', row(h, {id: 'missing', name: 'No kept span has this locator'}))]
			: []),
		...logs(h, screen, 'span', 'Logs', ready.spanLogs),
		...logs(h, screen, 'trace', 'Trace logs', ready.logs)
	]
}

// Keep the diagnostic ahead of the chart and the list of runs.
function body(h: WebHost, screen: ScopeScreen, ready: Ready, chart: ReturnType<typeof chartCell<never>>) {
	const key = Option.match(screen.operationHeading, {onNone: () => ready.title, onSome: found => found.name})
	return h.div.key(`operation:${key}`).children(
		screen.copyFailed && retryRow(h, 'Couldn’t copy trace link', screen.copyTrace),
		screen.detailNotice !== undefined && retryRow(h, screen.detailNotice, screen.retry),
		...Option.toArray(
			Option.flatMap(ready.span, found =>
				Option.map(found.failure, error =>
					section(h, 'failure', found.title, [
						row(h, {color: ERROR, id: 'failure', name: error.title}),
						row(h, {color: ERROR, id: 'failure:message', mono: true, name: error.message, wrap: true})
					])
				)
			)
		),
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
				chart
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
		list(h, {columns: true, key: `span:${key}`, rows: [runs(h, screen), ...span(h, screen, ready)]})
	)
}

// The detail beside or over the list: the chosen operation, else the first of the list.
export function detail(h: WebHost, screen: ScopeScreen, filter: BrowserParts): ColumnOptions<never> {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			// The operation's own chart is the list's, cut to it.
			content: () =>
				Option.match(
					Option.all({activity: Option.fromUndefinedOr(screen.activity), heading: screen.operationHeading}),
					{
						onNone: () => body(h, screen, found, false),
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
									onNone: () => body(h, screen, found, false),
									onSome: index =>
										picking(h, `detail:${own.heading.name}`, screen, drawn.board, picked =>
											body(
												h,
												screen,
												found,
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
		if (filter.mode === 'logs' && !Array.some(filter.rows, log => Option.isSome(log.trace))) {
			return {content: Function.constUndefined, read: READY, title: ''}
		}
		return unavailable(
			{logs: 'Select a log entry', metrics: 'Select a metric', operations: 'Choose a longer range to see older runs'}[
				filter.mode
			]
		)
	}
	// While the trace is on its way or failed, the pane draws that state in place of this.
	return {content: Function.constUndefined, read: screen.detailRead, title: heading?.name ?? ''}
}
