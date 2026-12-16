import {
	Array,
	Duration,
	Effect,
	Function,
	HashSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Mount} from 'effect/ui'

import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {
	waterfallTicks,
	TimelineRow,
	foldLabel,
	INDENT_LEVELS,
	milliseconds,
	omittedLabel,
	type Chart,
	type Disclosures,
	timelineOf,
	unitOf,
	waterfallSpans
} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {levelMark} from '#list/web.ts'
import {DiagnosticRead, SpanLocator, type TraceId, type TraceSpan} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanFailureText} from '#telemetry/screen.ts'

export type DetailScreen = ScopeScreen & {disclosures: Disclosures}

const NavigateSpans = Mount.makeStream(
	'NavigateScopeSpans',
	{args: {spans: Schema.Array(SpanNode)}},
	(node: HTMLElement, initial, changes) =>
		Stream.scoped(
			Stream.unwrap(
				Effect.gen(function* () {
					const current = MutableRef.make(initial.spans)
					function onKeyDown(event: KeyboardEvent) {
						if (
							event.key === 'Escape' &&
							event.target instanceof HTMLButtonElement &&
							event.target.matches('[data-span-key][aria-expanded="true"]')
						) {
							event.preventDefault()
							event.stopPropagation()
							event.target.click()
							return
						}
						if (!Schema.is(SpanDirection)(event.key)) return
						if (
							!(event.target instanceof HTMLButtonElement) ||
							Predicate.isUndefined(event.target.dataset['spanKey'])
						) {
							return
						}
						event.preventDefault()
						const next = Option.getOrUndefined(
							spanInDirection(MutableRef.get(current), event.target.dataset['spanKey'], event.key)
						)
						if (Predicate.isNotUndefined(next)) {
							node.querySelector<HTMLButtonElement>(`[data-span-key="${SpanLocator.key(next)}"]`)?.focus()
						}
					}
					const remove = Effect.sync(() => node.removeEventListener('keydown', onKeyDown))
					yield* Effect.acquireRelease(
						Effect.sync(() => node.addEventListener('keydown', onKeyDown)),
						Function.constant(remove)
					)
					return Stream.drain(Stream.map(changes, next => MutableRef.set(current, next.spans)))
				})
			)
		)
)

// The log entries read so far, oldest first, with More beneath while there are others.
export function logs(
	h: WebHost,
	screen: DetailScreen,
	page: ReturnType<typeof logRows>,
	options: {span?: string} = {}
) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.failed) return []
	return [
		section(h, 'logs', Predicate.isUndefined(options.span) ? 'Trace logs' : 'Logs', [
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
					(Predicate.isUndefined(options.span)
						? screen.logPage(Row.Action(h, {prominent: true}), 'click', 'trace')
						: screen.disclosures.more(Row.Action(h, {prominent: true}), 'click', options.span)
					).children('More logs')
				),
			page.failed &&
				Row.Root(h, {key: 'pager'}).children(
					Row.Content(h).children(Row.Title(h, {text: 'Couldn’t load details', tone: 'error'})),
					screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
				)
		])
	]
}

function attributes(
	h: WebHost,
	screen: DetailScreen,
	span: TraceSpan,
	page: NonNullable<ReturnType<Disclosures['page']>>,
	options: {failed: boolean}
) {
	const rows = Array.map(
		spanDetail(
			span,
			Option.getOrElse(page.attributes, () => ({}))
		).fields,
		field =>
			Row.Root(h, {code: true, key: field.id}).children(
				// A field that names a page is its link out, marked as leaving the app.
				(Predicate.isUndefined(field.url) ? Row.Content(h) : Row.External(h, {href: field.url})).children(
					Row.Title(h, {text: field.label, wrap: true}),
					!String.isEmpty(field.value) && Row.Value(h, {full: field.full, text: field.value, wrap: true}),
					Predicate.isNotUndefined(field.url) && Icon(h, 'arrow.up.right', 14)
				)
			)
	)
	const cause = options.failed ? spanFailureText(span, page.attributes) : undefined
	const missing = Option.exists(AsyncResult.value(page.result), DiagnosticRead.isAnyOf(['Missing']))
	return h.div
		.class('scope-attributes')
		.children(
			h.div
				.class('scope-timing')
				.children(
					Predicate.isNotUndefined(cause) && h.strong.children(Option.getOrUndefined(cause.error)),
					Predicate.isNotUndefined(cause) &&
						Option.getOrUndefined(Option.map(cause.detail, detail => h.span.children(detail))),
					h.span.children(`+${milliseconds(Duration.toMillis(span.offsetMs))}`),
					h.span.children(milliseconds(Duration.toMillis(span.durationMs)))
				),
			AsyncResult.isInitial(page.result) && h.span.attr('role', 'status').children('Loading details…'),
			missing && h.span.attr('role', 'status').children('No kept span has this locator'),
			Array.isReadonlyArrayNonEmpty(rows) && section(h, 'fields', '', rows),
			...logs(h, screen, logRows(Option.some(page)), {span: SpanLocator.key(span)})
		)
}

// Only the span where a failure began gets a striped bar. A wrapper can carry the same error through the entire tree.
export function spanChart(h: WebHost, screen: DetailScreen, id: TraceId, chart: Chart) {
	if (Array.isReadonlyArrayEmpty(chart.spans)) return h.p.children('No spans recorded')
	const plan = waterfallSpans(chart.spans, chart.duration, {
		active: chart.active,
		failure: chart.failure,
		open: screen.spans
	})
	const lines = Array.filter(
		timelineOf(chart.spans, chart.duration),
		line => !TimelineRow.isAnyOf(['Track'])(line) || Option.isNone(line.span) || plan.drawn(line.id)
	)
	const spans = Array.flatMap(lines, line => (TimelineRow.isAnyOf(['Track'])(line) ? Option.toArray(line.span) : []))
	const picked = Option.map(screen.route.search.span, SpanLocator.key)
	// Interacting with the default incident makes it the active detail across a fold.
	return (screen.depth === 0 ? screen.incidents.press(h.div, 'focusin', id) : h.div)
		.key(id)
		.onMount(NavigateSpans({spans}))
		.class('design-time-waterfall scope-waterfall')
		.attrs({'aria-label': 'Spans', role: 'group'})
		.children(
			Option.exists(picked, key => !plan.drawn(key)) &&
				h.p.attr('role', 'status').children('No kept span has this locator'),
			Array.map(lines, line => {
				if (TimelineRow.isAnyOf(['Heading'])(line)) {
					return h.div.key(line.id).class('design-time-heading').children(line.label)
				}
				if (TimelineRow.isAnyOf(['Scale'])(line)) {
					const [start, middle, end] = waterfallTicks(line.start, line.end)
					const unit = unitOf(Duration.millis(line.end - line.start))
					return h.div
						.key(line.id)
						.class('design-time-scale')
						.children(
							h.span.children('Span'),
							h.span
								.class('design-time-ticks')
								.children(
									h.span.children(unit.tick(start)),
									h.span.children(end > start ? unit.tick(middle) : ''),
									h.span.children(unit.figure(unit.tick(end)))
								)
						)
				}
				const track = h.span
					.class('design-time-track')
					.attr('aria-hidden', 'true')
					.children(
						Array.map(line.tracks, (mark, index) =>
							h.i.key(`track:${index}`).style({'--left': `${mark.left * 100}%`, '--width': `${mark.width * 100}%`})
						)
					)
				const span = Option.getOrUndefined(line.span)
				if (Predicate.isUndefined(span)) return h.div.key(line.id).class('design-time-row').children(line.label, track)
				const failed = HashSet.has(plan.broken, line.id) || Option.contains(chart.failure, line.id)
				const denied = span.status === 'denied' ? 'denied' : undefined
				const status = failed ? 'failed' : denied
				const panel = `scope-details-${line.id}`
				const page = screen.disclosures.page(line.id)
				return h.div
					.key(line.id)
					.class('scope-span')
					.children(
						screen.disclosures
							.toggle(h.button, 'click', SpanLocator.of(span))
							.class('design-time-row')
							.style({'--depth': `${Number.min(span.depth, INDENT_LEVELS)}`})
							.attrs({
								'aria-controls': panel,
								'aria-expanded': Predicate.isNotUndefined(page) ? 'true' : 'false',
								'aria-label': pipe(
									[
										span.name,
										line.app,
										Option.getOrUndefined(line.side),
										status,
										`+${milliseconds(Duration.toMillis(span.offsetMs))}`,
										milliseconds(Duration.toMillis(span.durationMs))
									],
									Array.filter(Predicate.isNotUndefined),
									Array.join(', ')
								),
								'data-span-key': line.id,
								'data-state': status,
								type: 'button'
							})
							.children(
								h.span
									.class('design-time-label')
									.children(
										h.span
											.attr('title', span.name)
											.children(pipe(span.name, String.split(/(?<=\.)/u), Array.intersperse(h.wbr)))
									),
								track
							),
						h.div
							.attr('id', panel)
							.children(Predicate.isNotUndefined(page) && attributes(h, screen, span, page, {failed}))
					)
			}),
			plan.hidden > 0 &&
				screen
					.toggleSpans(h.button, 'click')
					.key('fold')
					.class('design-time-fold')
					.attrs({'aria-expanded': screen.spans ? 'true' : 'false', type: 'button'})
					.children(foldLabel({hidden: plan.hidden, open: screen.spans})),
			plan.clipped + chart.omitted > 0 &&
				h.p
					.key('clipped')
					.class('design-time-fold')
					.attr('role', 'note')
					.children(omittedLabel(plan.clipped + chart.omitted))
		)
}
