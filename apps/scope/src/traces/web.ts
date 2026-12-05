import {Array, Boolean, Effect, Function, MutableRef, Number, Option, Schema, Stream} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from '@deslop/components/web'

import type {ScopeScreen} from '#app'

import {RUNTIME_LABELS, TimelineRow, figureOf, inlineError, milliseconds, spanLabel, timelineOf} from './screen.ts'
import type {Chart} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {sourceMark} from '#activity/screen.ts'
import {locatorOf, spanKey} from '#telemetry/contract.ts'

const RUNTIME_OUTLINES = {
	mobile: 'M6 2h4a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 6 2ZM7 11.5h2',
	server: 'M3 3h10v4H3z M3 9h10v4H3z M5 5h.5 M5 11h.5'
}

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
						if (!(event.target instanceof HTMLButtonElement) || event.target.dataset['spanKey'] === undefined) return
						event.preventDefault()
						const next = Option.getOrUndefined(
							spanInDirection(MutableRef.get(current), event.target.dataset['spanKey'], event.key)
						)
						if (next !== undefined) node.querySelector<HTMLButtonElement>(`[data-span-key="${spanKey(next)}"]`)?.focus()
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

// A scale's tick, in seconds once a thousand milliseconds would not fit between its neighbours.
function tickOf(ms: number) {
	if (ms >= 1000) return `${Number.round(ms / 1000, 1)} s`
	return milliseconds(ms)
}

// The chosen trace's waterfall, its spans reachable by the arrow keys.
export function spanChart(host: Html.H<never>, screen: ScopeScreen, chart: Chart) {
	return host.div
		.onMount(NavigateSpans({spans: chart.spans}))
		.class('design-time-waterfall')
		.attrs({'aria-label': 'Spans', role: 'group'})
		.children(
			Array.map(timelineOf(chart.spans, chart.duration, true), row => {
				if (TimelineRow.isAnyOf(['Heading'])(row)) {
					return host.div.key(row.id).class('design-time-heading').children(row.label)
				}
				if (TimelineRow.isAnyOf(['Scale'])(row)) {
					return host.div
						.key(row.id)
						.class('design-time-scale')
						.attr('aria-label', `${milliseconds(row.start)} to ${milliseconds(row.end)} ms`)
						.children(
							host.span,
							host.span
								.class('design-time-ticks')
								.children(
									host.span.children(tickOf(row.start)),
									host.span.children(tickOf((row.start + row.end) / 2)),
									host.span.children(tickOf(row.end))
								),
							host.span.class('design-time-figure').children('ms')
						)
				}
				const value = milliseconds(row.ms)
				const error = inlineError(row.span)
				const asset = sourceMark(row.app)
				const failed = row.span?.status === 'failed'
				const active = chart.active === row.id
				const side = row.side
				const glyph = row.overview && (side === 'mobile' || side === 'server')
				return Option.match(Option.fromUndefinedOr(row.span), {
					onNone: () => host.div,
					onSome: span =>
						screen
							.selectSpan(host.button, 'click', locatorOf(span))
							.attrs({
								'aria-current': Boolean.match(active, {
									onFalse: Function.constUndefined,
									onTrue: Function.constant('true' as const)
								}),
								'aria-label': spanLabel(span, value, error, side),
								'data-span-key': row.id,
								type: 'button'
							})
				})
					.key(row.id)
					.class('design-time-row')
					.attrs({
						'data-app': row.app,
						'data-inspected': Boolean.match(active && screen.inspecting, {
							onFalse: Function.constUndefined,
							onTrue: Function.constant('')
						})
					})
					.children(
						host.span
							.class('design-time-label')
							.children(
								asset !== undefined && host.img.attrs({alt: '', height: '16', src: asset, width: '16'}),
								failed && host.span.class('design-time-error-icon').children(Icon(host, 'exclamationmark.circle', 13)),
								host.span
									.attr('title', row.label)
									.children(
										row.label,
										glyph &&
											host.svg
												.class('design-time-runtime-glyph')
												.attrs({'aria-label': RUNTIME_LABELS[side], role: 'img', viewBox: '0 0 16 16'})
												.children(host.path.attr('d', RUNTIME_OUTLINES[side]))
									),
								!glyph && side !== undefined && host.span.class('design-time-runtime').children(RUNTIME_LABELS[side])
							),
						host.span
							.class('design-time-track')
							.attr('aria-hidden', 'true')
							.children(
								Array.map(row.tracks, (mark, index) =>
									host.span
										.key(`track:${index}`)
										.class('design-time-mark')
										.style({'--left': `${mark.left * 100}%`, '--width': `${mark.width * 100}%`})
								)
							),
						host.span.class('design-time-figure').children(figureOf(row.ms)),
						Option.getOrUndefined(Option.map(error, reason => host.span.class('design-time-error').children(reason)))
					)
			})
		)
}
