import {Array, Duration, Number, Function, Option, Predicate, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {NOT_FOUND} from '@deslop/components/format'
import {MirrorChart, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {CHART_HEIGHT, MONO_LINE, fact, linkRow, list, meter, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage, placeholder, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {SECTIONS} from '#activity/shared.ts'
import {deployLink, logRow} from '#list/iphone.ts'
import {metricDetail} from '#metrics/iphone.ts'
import {parentSearch} from '#operations/screen.ts'
import {DiagnosticRead, SpanLocator, type TraceSpan} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanSummary} from '#telemetry/screen.ts'
import {spanRows} from '#traces/iphone.ts'
import {SPAN_STATES, TRACE_WORDS, traceNotes, milliseconds, type Disclosures} from '#traces/screen.ts'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

// The entries read so far, oldest first, in the one log row; the last row holds the place of the next page and reads it once it comes on screen, and keeps earlier entries while reconnecting.
function logs(screen: ScopeScreen, theme: Theme, page: ReturnType<typeof logRows>, options: {span?: string} = {}) {
	if (!page.more && !Array.isReadonlyArrayNonEmpty(page.entries) && Predicate.isUndefined(page.problem)) return []
	const key = options.span ?? 'trace'
	// The next page's place, a placeholder row that reads it once it comes on screen.
	const more = placeholder<never>(system, `more:${key}:${page.pages}`, [Modifier.cases.onAppear.make({})])
	return [
		...Array.map(page.entries, log =>
			logRow(theme.scheme, {id: `${key}:${log.id}`, level: log.level, message: log.text, time: log.time})
		),
		page.more &&
			(Predicate.isUndefined(options.span)
				? screen.logPage(more, 'globalEvent', 'trace')
				: screen.disclosures.more(more, 'globalEvent', options.span)),
		Predicate.isNotUndefined(page.problem) &&
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].ink2,
				id: `notice:${key}:${page.pages}`,
				name: page.problem
			})
	]
}

function spanDetails(
	screen: ScopeScreen,
	theme: Theme,
	span: TraceSpan,
	page: NonNullable<ReturnType<Disclosures['page']>>
) {
	const key = SpanLocator.key(span)
	const fields = spanDetail(
		span,
		Option.getOrElse(page.attributes, () => ({}))
	).fields
	const cause = span.status === 'ok' ? undefined : spanSummary(span, page.attributes)
	const missing = Option.exists(AsyncResult.value(page.result), DiagnosticRead.isAnyOf(['Missing']))
	return [
		// Why it failed, in the error's ink, then where it started on the trace's clock.
		Predicate.isNotUndefined(cause) &&
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].error,
				id: `cause:${key}`,
				name: Option.getOrElse(cause.error, Function.constant(SPAN_STATES.failed.label)),
				subtitle: Option.getOrUndefined(cause.detail),
				wrap: true
			}),
		fact<never>(system, theme, {
			id: `start:${key}`,
			name: 'Start',
			value: `+${milliseconds(Duration.toMillis(span.offsetMs))}`
		}),

		missing &&
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].ink2,
				id: `missing:${key}`,
				name: TRACE_WORDS.spanMissing
			}),
		...Array.map(fields, field => {
			const id = `${key}:${field.id}`
			const url = field.url
			if (Predicate.isUndefined(url)) {
				return fact<never>(system, theme, {id, name: field.label, subtitle: field.full, subtitleMono: true, wrap: true})
			}
			return linkRow<never>(
				system,
				theme,
				{
					id,
					label: `${field.label}, ${field.value}`,
					name: field.label,
					opens: 'outside',
					subtitle: field.value,
					subtitleMono: true,
					wrap: true
				},
				el => screen.openLink(el, 'buttonPress', url)
			)
		}),
		...logs(screen, theme, logRows(Option.some(page)), {span: key})
	]
}

function waterfall(screen: ScopeScreen, theme: Theme, ready: Ready) {
	const notes = traceNotes(ready, screen.disclosures.page)
	const entries = logs(screen, theme, notes.logs)
	return list<never>(system, {
		grouped: true,
		key: `${ready.traceId}:${ready.page}`,
		rows: [
			Array.isReadonlyArrayEmpty(ready.chart.rows)
				? listMessage<never>(system, {symbol: sectionOf(SECTIONS, 'overview').symbol, title: TRACE_WORDS.noSpans})
				: section<never>(system, 'waterfall', '', [
						...spanRows(screen, ready, theme, (span, page) => spanDetails(screen, theme, span, page)),
						...Option.toArray(
							Option.map(notes.failure, cause =>
								fact<never>(system, theme, {
									color: iphonePalettes[theme.scheme].error,
									id: 'failure',
									name: Option.getOrElse(cause.error, Function.constant(SPAN_STATES.failed.label)),
									subtitle: Option.getOrUndefined(cause.detail),
									wrap: true
								})
							)
						)
					]),
			Array.isReadonlyArrayNonEmpty(entries) && section<never>(system, 'trace-logs', TRACE_WORDS.traceLogs, entries),
			...Option.toArray(Option.map(ready.app, app => deployLink(screen, theme, app)))
		]
	})
}

// A run opened from a span returns to its whole run by name, in the column's place, as the web's Back link does; a run of a route returns to its runs.
function runBack(screen: ScopeScreen) {
	const back = parentSearch(screen.route.search, {dismissed: false})
	if (Option.isSome(back.trace)) return {label: 'Run', press: screen.selection.back}
	if (Option.isSome(back.operation) && Option.isSome(screen.route.search.trace)) {
		return {label: 'Runs', press: screen.selection.back}
	}
	return undefined
}

// What the detail holds: a metric, a run with its logs, a route's runs, or nothing chosen yet.
export function detail(screen: ScopeScreen, theme: Theme): ColumnOptions<never> {
	const metric = Option.getOrUndefined(screen.metric)
	if (Predicate.isNotUndefined(metric)) {
		return {
			...metricDetail(metric, {list: Option.fromUndefinedOr(screen.metrics), range: screen.range, theme}),
			place: `metric:${metric.app}:${metric.name}`
		}
	}
	const found = screen.detail
	const run = Option.isSome(screen.route.search.trace) || screen.defaultShown
	if (run && found.state === 'ready') {
		return {
			back: runBack(screen),
			content: () => waterfall(screen, theme, found),
			// A run keeps one reading place across its pages.
			place: found.traceId,
			read: screen.detailRead,
			subtitle: found.heading.subtitle,
			title: found.heading.title
		}
	}
	const route = Option.getOrUndefined(screen.routeDetail)
	// A route's runs under its name and figures, the failed first, then the slowest: each says when it started, its state word and why or how long ago, and its duration against the longest; a run opens.
	if (!run && Predicate.isNotUndefined(route)) {
		const longest = Array.reduce(route.runs, 1, (time, item) => Number.max(time, item.ms))
		const palette = iphonePalettes[theme.scheme]
		return {
			content: () =>
				list<never>(system, {
					grouped: true,
					key: 'runs',
					rows: Array.match(route.runs, {
						onEmpty: () => [
							listMessage<never>(system, {
								symbol: sectionOf(SECTIONS, 'overview').symbol,
								title: TRACE_WORDS.noRuns(screen.range)
							})
						],
						onNonEmpty: runs => [
							deployLink(screen, theme, route.row.app),
							// Its p95 over the range against its usual, the part over it in the warning ink.
							...Option.toArray(
								Option.map(route.chart(palette), chart =>
									section<never>(system, 'chart', '', [
										system
											.Column<never>()
											.key('chart')
											.prop('modifiers', [
												Modifier.cases.frame.make({height: Option.some(CHART_HEIGHT)}),
												Modifier.cases.dynamicTypeSize.make({max: 'xxxLarge'}),
												Modifier.cases.accessibilityLabel.make({label: `${route.title}, ${chart.caption}`})
											])
											.children(MirrorChart<never>({down: [], ...boardAxis(chart.axis, screen.range), up: chart.bars})),
										system
											.Text<never>()
											.key('caption')
											.prop('text', chart.caption)
											.prop('modifiers', [MONO_LINE, SECONDARY])
									])
								)
							),
							section<never>(
								system,
								'runs',
								'Runs',
								Array.map(runs, item => {
									const failed = item.state === SPAN_STATES.failed
									return linkRow<never>(
										system,
										theme,
										{
											figures: meter<never>(system, theme.scheme, item.ms / longest, {
												label: item.duration,
												modifiers: [
													Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
													Modifier.cases.accessibilityHidden.make({hidden: true})
												],
												...(failed && {tone: 'error'})
											}),
											id: item.id,
											label: item.label,
											name: item.title,
											opens: 'inside',
											subtitle: failed ? item.state.label : item.line,
											subtitleColor: failed ? palette.error : undefined,
											subtitleDetail: failed ? String.slice(item.line, item.state.label.length) : undefined,
											value: item.duration
										},
										el => screen.selection.select(el, 'buttonPress', item.id)
									)
								}),
								{count: runs.length}
							)
						]
					})
				}),
			place: route.row.id,
			placeholder: {figure: true, grouped: true, rows: 6},
			read: route.read,
			subtitle: route.line,
			title: route.title
		} satisfies ColumnOptions<never>
	}
	if (run) {
		return {
			back: runBack(screen),
			content: Function.constUndefined,
			place: Option.getOrUndefined(screen.route.search.trace),
			// The route's name holds the title's place until the run's own lands.
			placeholder: {figure: true, grouped: true, rows: 6},
			read: screen.detailRead,
			subtitled: true,
			title: screen.pendingTitle
		}
	}
	if (screen.depth > 0) {
		return {
			content: () =>
				unavailable<never>(system, {
					cause: 'Choose another route in Scope.',
					symbol: STATE_SYMBOLS.missing,
					title: NOT_FOUND
				}),
			read: READY,
			title: NOT_FOUND
		}
	}
	return {
		content: Function.constUndefined,
		placeholder: {figure: true, grouped: true, rows: 6},
		read: screen.overviewRead,
		subtitled: true,
		title: ' '
	}
}
