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
	String,
	Struct,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'

import {durationFigure} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row, stateMark} from '@deslop/components/web/row'

import type {ScopeScreen} from '#app'

import {
	waterfallTicks,
	TimelineRow,
	foldLabel,
	INDENT_LEVELS,
	milliseconds,
	omittedLabel,
	spanLabel,
	spanStates,
	timelineOf,
	unitOf,
	waterfallSpans
} from './screen.ts'
import type {Chart} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {SpanLocator} from '#telemetry/contract.ts'

const NavigateSpans = Mount.makeStream(
	'NavigateScopeSpans',
	{args: {spans: Schema.Array(SpanNode)}},
	(node: HTMLElement, initial, changes) =>
		Stream.scoped(
			Stream.unwrap(
				Effect.gen(function* () {
					const current = MutableRef.make(initial.spans)
					function onKeyDown(event: KeyboardEvent) {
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

// A trace's spans on one grid under their ruler: each name indented by its depth; its bar along the trace's time in its state's colour; its duration with the unit dimmed. Short spans fold into one row that opens them, and past the row limit one quiet line says how many more the trace kept. The MCP view delegates presses to its host bridge and needs no live navigation mount: it draws its short spans behind its fold row, which the bridge opens in place.
export function waterfall(
	host: WebHost,
	chart: Omit<Chart, 'width'>,
	options: {readonly open: boolean; readonly screen?: ScopeScreen}
) {
	const live = Predicate.isNotUndefined(options.screen)
	// The static page holds its short spans too, so its bridge can open them without a read.
	const plan = waterfallSpans(chart.spans, chart.duration, {
		active: chart.active,
		failure: chart.failure,
		open: options.open || !live
	})
	const stateOf = spanStates(chart.spans)
	const expanded = options.open ? 'true' : 'false'
	const lines = Array.filter(timelineOf(chart.spans, chart.duration), line =>
		Option.match(TimelineRow.isAnyOf(['Track'])(line) ? line.span : Option.none(), {
			onNone: Function.constTrue,
			onSome: span => plan.drawn(SpanLocator.key(span))
		})
	)
	return (Predicate.isUndefined(options.screen) ? host.div : host.div.onMount(NavigateSpans({spans: plan.spans})))
		.class('design-time-waterfall')
		.attrs({'aria-label': 'Spans', 'data-open': options.open ? '' : undefined, role: 'group'})
		.children(
			Array.map(lines, line => {
				if (TimelineRow.isAnyOf(['Heading'])(line)) {
					return host.div.key(line.id).class('design-time-heading').children(line.label)
				}
				// The ruler: each figure at its own time, the first and last flush with the track's ends, the last carrying the unit.
				if (TimelineRow.isAnyOf(['Scale'])(line)) {
					const [start, middle, end] = waterfallTicks(line.start, line.end)
					const unit = unitOf(Duration.millis(line.end - line.start))
					return host.div
						.key(line.id)
						.class('design-time-scale')
						.attr('aria-label', `${unit.show(line.start)} to ${unit.figure(unit.show(line.end))}`)
						.children(
							host.span.children('Span'),
							host.span
								.class('design-time-ticks')
								.attr('aria-hidden', 'true')
								.children(
									host.span.children(unit.tick(start)),
									host.span.children(end > start ? unit.tick(middle) : ''),
									host.span.children(unit.figure(unit.tick(end)))
								),
							host.span.children('Time')
						)
				}
				const state = Option.match(line.span, {onNone: Function.constant('passed' as const), onSome: stateOf})

				const active = Option.contains(chart.active, line.id)
				const depth = Option.match(line.span, {onNone: Function.constant(0), onSome: Struct.get('depth')})
				return Option.match(line.span, {
					onNone: () => host.div,
					onSome: span =>
						(Predicate.isUndefined(options.screen)
							? host.button.attr('aria-expanded', 'false')
							: options.screen.selectSpan(host.button, 'click', SpanLocator.of(span))
						).attrs({
							'aria-current': active ? ('true' as const) : undefined,
							'aria-label': spanLabel(span, state, milliseconds(line.ms), line.side),
							'data-span-key': line.id,
							type: 'button'
						})
				})
					.key(line.id)
					.class('design-time-row')
					.style({'--depth': `${Number.min(depth, INDENT_LEVELS)}`})
					.attrs({
						'data-inspected': active && options.screen?.inspecting === true ? '' : undefined,
						// A short span on the static page waits behind the fold row until the bridge opens it.
						'data-short': !live && plan.short(line.id) ? '' : undefined,
						'data-state': state === 'passed' ? undefined : state
					})
					.children(
						host.span
							.class('design-time-label')
							.children(
								host.span
									.attr('title', line.label)
									.children(pipe(line.label, String.split(/(?<=\.)/u), Array.intersperse(host.wbr)))
							),
						host.span
							.class('design-time-track')
							.attr('aria-hidden', 'true')
							.children(
								Array.map(line.tracks, (mark, index) =>
									host.i
										.key(`track:${index}`)
										.style({'--left': `${mark.left * 100}%`, '--width': `${mark.width * 100}%`})
								)
							),
						Row.Figure(host, durationFigure(Duration.millis(line.ms)))
					)
			}),
			plan.hidden > 0 &&
				(Predicate.isUndefined(options.screen)
					? host.button.attrs({
							'data-fold': foldLabel({hidden: plan.hidden, open: false}),
							'data-unfold': foldLabel({hidden: plan.hidden, open: true})
						})
					: options.screen.toggleSpans(host.button, 'click')
				)
					.key('fold')
					.class('design-time-fold')
					.attrs({'aria-expanded': expanded, type: 'button'})
					.children(foldLabel({hidden: plan.hidden, open: options.open})),
			plan.clipped + chart.omitted > 0 &&
				host.p
					.key('clipped')
					.class('design-time-fold')
					.attr('role', 'note')
					.children(omittedLabel(plan.clipped + chart.omitted))
		)
}

// Keep the failing request and its duration together. Its host can wrap below.
export function failureLine(
	h: WebHost,
	failure: {
		readonly code: string
		readonly duration?: string
		readonly http?: {host: string; path: string; status: string}
		readonly text: string
	}
) {
	return h.div
		.key('failure')
		.class('scope-failure')
		.attr('role', 'status')
		.children(
			stateMark(h, 'error'),
			h.span
				.class('scope-failure-text')
				.children(
					Predicate.isUndefined(failure.http)
						? [failure.text, ' ', h.code.children(failure.code)]
						: [h.strong.children(failure.http.status), ' ', h.code.children(failure.http.path)]
				),
			Predicate.isNotUndefined(failure.duration) && h.span.class('scope-duration').children(failure.duration),
			Predicate.isNotUndefined(failure.http) && h.span.class('scope-host').children(failure.http.host)
		)
}

// The chosen trace's waterfall, its spans reachable by the arrow keys.
export function spanChart(host: WebHost, screen: ScopeScreen, chart: Chart) {
	return waterfall(host, chart, {open: screen.spans, screen})
}
