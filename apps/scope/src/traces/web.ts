import {
	Array,
	Duration,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	Struct,
	String
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Mount} from 'effect/ui'

import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {milliseconds, type Disclosures} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {levelMark} from '#list/web.ts'
import {DiagnosticRead, SpanLocator, type TraceSpan} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanFailureText} from '#telemetry/screen.ts'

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
export function logs(h: WebHost, screen: ScopeScreen, page: ReturnType<typeof logRows>, options: {span?: string} = {}) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && Predicate.isUndefined(page.problem)) return []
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
			Predicate.isNotUndefined(page.problem) &&
				Row.Root(h, {key: 'pager'}).children(Row.Content(h).children(Row.Title(h, {text: page.problem, wrap: true})))
		])
	]
}

function attributes(
	h: WebHost,
	screen: ScopeScreen,
	span: TraceSpan,
	page: NonNullable<ReturnType<Disclosures['page']>>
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
	const cause = span.status === 'ok' ? undefined : spanFailureText(span, page.attributes)
	const missing = Option.exists(AsyncResult.value(page.result), DiagnosticRead.isAnyOf(['Missing']))
	return h.div
		.class('scope-attributes')
		.children(
			h.div
				.class('scope-timing')
				.children(
					Predicate.isNotUndefined(cause) &&
						h.strong.children(Array.join(Array.getSomes([cause.error, cause.detail]), ' · ')),
					h.span.children(`Start   +${milliseconds(Duration.toMillis(span.offsetMs))}`)
				),
			AsyncResult.isInitial(page.result) && h.span.attr('role', 'status').children('Loading details…'),
			missing && h.span.attr('role', 'status').children('This span is no longer available'),
			Array.isReadonlyArrayNonEmpty(rows) && section(h, 'fields', '', rows),
			...logs(h, screen, logRows(Option.some(page)), {span: SpanLocator.key(span)})
		)
}

export function spanChart(h: WebHost, screen: ScopeScreen, ready: Extract<ScopeScreen['detail'], {state: 'ready'}>) {
	if (Array.isReadonlyArrayEmpty(ready.chart.rows)) return h.p.children('No spans recorded')
	const spans = Array.map(ready.chart.rows, Struct.get('span'))
	function turn(text: string, index: number) {
		return screen.turnTrace(Row.Action(h), 'click', index).children(text)
	}
	return h.div
		.key(`${ready.traceId}:${ready.page}`)
		.onMount(NavigateSpans({spans}))
		.class('design-time-waterfall')
		.attrs({'aria-label': 'Spans', role: 'group'})
		.children(
			ready.pages > 1 &&
				h.div
					.class('scope-pages')
					.children(
						ready.page > 0 && turn('Previous', Number.decrement(ready.page)),
						h.span.attr('role', 'status').children(`Page ${Number.increment(ready.page)} of ${ready.pages}`),
						Number.increment(ready.page) < ready.pages && turn('Next', Number.increment(ready.page))
					),
			Option.exists(screen.route.search.span, locator => !Array.some(spans, span => SpanLocator.same(span, locator))) &&
				h.p.attr('role', 'status').children('This span is no longer available'),
			h.div
				.key('scale')
				.class('design-time-scale')
				.children(
					h.span.children(ready.chart.start),
					h.span.class('design-time-ticks').children(
						Array.map(ready.chart.ticks, (tick, i) =>
							h.span
								.key(`tick:${i}`)
								.style({'--tick': `${i * 25}%`})
								.children(tick)
						)
					),
					h.span.children(ready.chart.unit)
				),
			Array.map(ready.chart.rows, row => {
				const panel = `scope-details-${row.id}`
				const read = screen.disclosures.page(row.id)
				return h.div
					.key(row.id)
					.class('scope-span')
					.children(
						screen.disclosures
							.toggle(h.button, 'click', SpanLocator.of(row.span))
							.class('design-time-row')
							.style({'--depth': `${row.depth}`})
							.attrs({
								'aria-controls': panel,
								'aria-expanded': Predicate.isNotUndefined(read) ? 'true' : 'false',
								'aria-label': row.label,
								'data-root': row.span.depth === 0 ? '' : undefined,
								'data-span-key': row.id,
								'data-state': row.state,
								type: 'button'
							})
							.children(
								h.span.class('design-time-label').children(h.span.children(row.span.name)),
								h.span
									.class('design-time-track')
									.attr('aria-hidden', 'true')
									.children(h.i.style({'--left': `${row.left * 100}%`, '--width': `${row.fraction * 100}%`})),
								h.span.class('design-time-value').children(row.value)
							),
						h.div.attr('id', panel).children(Predicate.isNotUndefined(read) && attributes(h, screen, row.span, read))
					)
			})
		)
}
