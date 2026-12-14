import {Array, Duration, Effect, Function, MutableRef, Option, Predicate, Schema, Stream, String, Struct} from 'effect'

import {Mount} from 'effect/ui'

import {countFormat, durationFigure} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'

import type {ScopeScreen} from '#app'

import {TimelineRow, inlineError, milliseconds, shownSpans, spanLabel, timelineOf, unitOf} from './screen.ts'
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

// A failure's mark: a circled cross in the failure's colour, drawn inline so a server-rendered view needs no file.
export function failureMark(host: WebHost, size: number) {
	return host
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			fill: 'none',
			height: `${size}`,
			stroke: 'currentColor',
			'stroke-linecap': 'round',
			'stroke-width': '1.5',
			viewBox: '0 0 16 16',
			width: `${size}`
		})
		.children(
			host.el('circle').attrs({cx: '8', cy: '8', r: '6.25'}),
			host.el('path').attrs({d: 'M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5'})
		)
}

// A trace's spans on one grid with their ruler: each name indented by its depth, its bar along the trace's time and its duration with the unit dimmed. A failed span's name carries the failure's mark and its bar the failure's colour. Short spans fold into one row that opens them; the MCP view opens it through its script.
export function waterfall(
	host: WebHost,
	chart: Omit<Chart, 'width'>,
	options: {readonly open: boolean; readonly screen?: ScopeScreen}
) {
	const unit = unitOf(chart.duration)
	const folded = shownSpans(chart.spans, chart.duration)
	const lines = timelineOf(chart.spans, chart.duration)
	return (Predicate.isUndefined(options.screen) ? host.div : host.div.onMount(NavigateSpans({spans: chart.spans})))
		.class('design-time-waterfall')
		.attrs({'aria-label': 'Spans', 'data-open': options.open ? '' : undefined, role: 'group'})
		.children(
			Array.map(lines, line => {
				if (TimelineRow.isAnyOf(['Heading'])(line)) {
					return host.div.key(line.id).class('design-time-heading').children(line.label)
				}
				// A ruler: each figure at its own time, the first and last flush with the track's ends, the last carrying the unit.
				if (TimelineRow.isAnyOf(['Scale'])(line)) {
					return host.div
						.key(line.id)
						.class('design-time-scale')
						.attr('aria-label', `${unit.show(line.start)} to ${unit.show(line.end)} ${unit.label}`)
						.children(
							host.span,
							host.span
								.class('design-time-ticks')
								.attr('aria-hidden', 'true')
								.children(
									host.span.style({'--at': '0'}).children(unit.tick(line.start)),
									host.span.style({'--at': '0.5'}).children(unit.tick((line.start + line.end) / 2)),
									host.span.style({'--at': '1'}).children(`${unit.tick(line.end)} ${unit.label}`)
								),
							host.span
						)
				}
				const error = inlineError(line.span)
				const failed = Option.exists(line.span, span => span.status === 'failed')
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
							'aria-label': spanLabel(span, milliseconds(line.ms), error, line.side),
							'data-span-key': line.id,
							type: 'button'
						})
				})
					.key(line.id)
					.class('design-time-row')
					.style({'--depth': `${depth}`})
					.attrs({
						'data-failed': failed ? '' : undefined,
						'data-inspected': active && options.screen?.inspecting === true ? '' : undefined,
						// A short span waits behind the fold row until it opens.
						'data-short': folded.shown(line.id) ? undefined : ''
					})
					.children(
						host.span
							.class('design-time-label')
							.children(host.span.attr('title', line.label).children(line.label), failed && failureMark(host, 14)),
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
			folded.hidden > 0 &&
				(Predicate.isUndefined(options.screen)
					? host.button.attr('data-fold', `${countFormat.format(folded.hidden)} shorter spans`)
					: options.screen.toggleGroup(host.button, 'click', 'spans')
				)
					.key('fold')
					.class('design-time-fold')
					.attrs({'aria-expanded': options.open ? 'true' : 'false', type: 'button'})
					.children(options.open ? 'Fewer spans' : `${countFormat.format(folded.hidden)} shorter spans`)
		)
}

// Why the trace failed, in one line: the failure's mark and its diagnosis, then the failing span when the diagnosis does not name it.
export function failureLine(h: WebHost, failure: {readonly message: string; readonly span: string}) {
	return h.p
		.key('failure')
		.class('scope-failure')
		.attr('role', 'status')
		.children(
			failureMark(h, 16),
			h.span.children(
				failure.message,
				!String.includes(failure.message, failure.span) && [h.span.children(' in '), h.code.children(failure.span)]
			)
		)
}

// The chosen trace's waterfall, its spans reachable by the arrow keys.
export function spanChart(host: WebHost, screen: ScopeScreen, chart: Chart) {
	return waterfall(host, chart, {open: Array.contains(screen.toggled, 'spans'), screen})
}
