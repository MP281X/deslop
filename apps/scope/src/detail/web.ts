import {Array, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {colors, styles} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {MARKS} from '#activity/screen.ts'
import type {WebUi} from '#list/web.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {spanChart} from '#traces/web.ts'

const ROW = {
	alignItems: 'flex-start',
	display: 'flex',
	flexDirection: 'row',
	gap: 12,
	paddingBlock: 10,
	paddingInline: 16
} as const

const CODE = {
	fontFamily: 'ui-monospace, "SF Mono", "Geist Mono Variable", monospace',
	overflowWrap: 'anywhere'
} as const

function logs(
	host: Html.H<never>,
	screen: ScopeScreen,
	ui: WebUi,
	scope: LogScope,
	title: string,
	page: ReturnType<typeof logRows>
) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.previous && !page.loading) return []
	const content = ui.view(host, {key: title}, [
		...Array.map(page.entries, log =>
			ui.view(host, {key: log.id, style: ROW}, [
				ui.text(host, {...CODE, ...styles.line}, log.time),
				ui.view(host, {style: {flex: 1, minWidth: 0}}, [
					ui.text(host, {...CODE, ...styles.line, color: log.failed ? colors.error : colors.ink}, log.text)
				])
			])
		),
		...(page.loading ? [host.progress.key('loading').attr('aria-label', `Loading ${title}`)] : Array.empty()),
		...(page.previous
			? [ui.button(host, {label: 'Previous logs', press: (el, event) => screen.logPage(el, event, scope, 'previous')})]
			: Array.empty()),
		...(page.next
			? [ui.button(host, {label: 'Next logs', press: (el, event) => screen.logPage(el, event, scope, 'next')})]
			: Array.empty())
	])
	return [ui.section(host, title, content)]
}

// The chosen trace's headline and waterfall.
export function waterfallView(host: Html.H<never>, screen: ScopeScreen, ui: WebUi) {
	const detail: ScopeScreen['detail'] = screen.detail
	if (detail.state === 'empty') return [ui.empty(host, {line: detail.text, mark: MARKS.scope})]
	if (detail.state === 'loading') return [ui.skeleton(host)]
	// While the operations are out of date their notice holds the one Retry, which reads the trace again too.
	if (detail.state === 'problem') {
		return [
			ui.message(
				host,
				'Couldn’t load',
				screen.outOfDate === undefined ? [ui.button(host, {label: 'Retry', press: screen.retry})] : Array.empty()
			)
		]
	}
	return [
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(screen.copyFeedback), text => ui.notice(host, text, Option.none()))
		),
		...(screen.diagnosticFailure && screen.outOfDate === undefined && screen.traceOutOfDate === undefined
			? [ui.notice(host, 'Couldn’t load the diagnostic', Option.some(screen.retry))]
			: Array.empty()),
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(screen.traceOutOfDate), text =>
				ui.notice(host, text, Option.some(screen.retry))
			)
		),
		host.div
			.key('trace-headline')
			.attr('title', Option.getOrUndefined(detail.started))
			.children(ui.headline(host, {line: detail.line, title: detail.title})),
		Option.getOrElse(
			pipe(
				detail.chart,
				Option.liftPredicate(chart => Array.isReadonlyArrayNonEmpty(chart.spans)),
				Option.map(chart => spanChart(host, screen, chart))
			),
			() => ui.notice(host, 'No spans', Option.none())
		)
	]
}

export function fieldsView(host: Html.H<never>, screen: ScopeScreen, ui: WebUi) {
	if (screen.detail.state !== 'ready') return undefined
	const detail = screen.detail
	return [
		...Option.match(detail.span, {
			onNone: () =>
				screen.inspecting && !detail.spanMissing && !screen.diagnosticFailure
					? [host.progress.key('span').attr('aria-label', 'Loading span')]
					: Array.empty(),
			onSome: found => [
				...Option.match(found.failure, {
					onNone: Array.empty,
					onSome: error => [
						ui.section(
							host,
							'',
							ui.view(host, {key: 'failure', style: ROW}, [
								ui.chip(host, {problem: true, symbol: 'exclamationmark.circle'}),
								ui.view(host, {style: {display: 'flex', flex: 1, flexDirection: 'column', gap: 3, minWidth: 0}}, [
									ui.text(host, {...styles.title, fontWeight: '600'}, error.title),
									ui.text(host, {...CODE, ...styles.line, color: colors.error}, error.message)
								])
							])
						)
					]
				}),
				...(Array.isReadonlyArrayNonEmpty(found.fields)
					? [
							ui.section(
								host,
								'Attributes',
								host.dl
									.key('attributes')
									.class('design-facts')
									.children(
										Array.map(found.fields, field =>
											host.div
												.key(field.id)
												.children(
													host.dt.class('design-caption').children(field.label),
													host.dd.children(
														Option.match(Option.fromUndefinedOr(field.url), {
															onNone: () => field.value,
															onSome: url =>
																host.a.attrs({href: url, rel: 'noreferrer', target: '_blank'}).children(field.value)
														})
													)
												)
										)
									)
							)
						]
					: Array.empty())
			]
		}),
		...(detail.spanMissing ? [ui.notice(host, 'No kept span has this locator', Option.none())] : Array.empty()),
		...logs(host, screen, ui, 'span', 'Logs', detail.spanLogs),
		...logs(host, screen, ui, 'trace', 'Trace logs', detail.logs)
	]
}
