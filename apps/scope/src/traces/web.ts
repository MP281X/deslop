import {Array, Effect, Function, MutableRef, Option, Predicate, Schema, Stream, Struct} from 'effect'

import {Mount} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {
	designTimeError,
	designTimeErrorIcon,
	designTimeFigure,
	designTimeHeading,
	designTimeLabel,
	designTimeMark,
	designTimeRow,
	designTimeScale,
	designTimeTicks,
	designTimeTrack
} from '@deslop/components/web/styles/waterfall'

import type {ScopeScreen} from '#app'

import {TimelineRow, inlineError, milliseconds, spanLabel, timelineOf, unitOf} from './screen.ts'
import type {Chart} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {appColor} from '#activity/screen.ts'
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

// The MCP view delegates presses to its host bridge and needs no live navigation mount.
export function waterfall(
	host: WebHost,
	chart: Omit<Chart, 'width'>,
	options: {apps: readonly string[]; screen?: ScopeScreen}
) {
	const unit = unitOf(chart.duration)

	return (Predicate.isUndefined(options.screen) ? host.div : host.div.onMount(NavigateSpans({spans: chart.spans})))
		.class('design-time-waterfall')
		.attr('data-inset', Predicate.isUndefined(options.screen) ? undefined : '')
		.attrs({'aria-label': 'Spans', role: 'group'})
		.children(
			Array.map(timelineOf(chart.spans, chart.duration), row => {
				if (TimelineRow.isAnyOf(['Heading'])(row)) {
					return host.div.key(row.id).class('design-time-heading').style(designTimeHeading).children(row.label)
				}
				if (TimelineRow.isAnyOf(['Scale'])(row)) {
					return host.div
						.key(row.id)
						.class('design-time-scale')
						.style(designTimeScale)
						.attr('aria-label', `${unit.show(row.start)} to ${unit.show(row.end)} ${unit.label}`)
						.children(
							host.span,
							host.span
								.class('design-time-ticks')
								.style(designTimeTicks)
								.children(
									host.span.children(unit.show(row.start)),
									host.span.children(unit.show((row.start + row.end) / 2)),
									host.span.children(unit.show(row.end))
								),
							host.span.class('design-time-figure').style(designTimeFigure).children(unit.label)
						)
				}
				const value = milliseconds(row.ms)
				const error = inlineError(row.span)
				const failed = Option.exists(row.span, span => span.status === 'failed')
				const active = Option.contains(chart.active, row.id)
				const side = row.side
				return Option.match(row.span, {
					onNone: () => host.div,
					onSome: span =>
						(Predicate.isUndefined(options.screen)
							? host.button.attr('aria-expanded', 'false')
							: options.screen.selectSpan(host.button, 'click', SpanLocator.of(span))
						).attrs({
							'aria-current': active ? ('true' as const) : undefined,
							'aria-label': spanLabel(span, value, error, side),
							'data-span-key': row.id,
							type: 'button'
						})
				})
					.key(row.id)
					.class('design-time-row')
					.style({
						...designTimeRow,
						'--design-time-app': `light-dark(${appColor('light', row.app, options.apps)}, ${appColor('dark', row.app, options.apps)})`
					})
					.attrs({
						'data-app': row.app,
						'data-inspected': active && options.screen?.inspecting === true ? '' : undefined
					})
					.children(
						host.span
							.class('design-time-label')
							.style(designTimeLabel)
							.children(
								failed &&
									host.span
										.class('design-time-error-icon')
										.style(designTimeErrorIcon)
										.attr('aria-hidden', 'true')
										.children('!'),
								host.span.attr('title', row.label).children(row.label)
							),
						host.span
							.class('design-time-track')
							.style(designTimeTrack)
							.attr('aria-hidden', 'true')
							.children(
								Array.map(row.tracks, (mark, index) =>
									host.span
										.key(`track:${index}`)
										.class('design-time-mark')
										.style({...designTimeMark, '--left': `${mark.left * 100}%`, '--width': `${mark.width * 100}%`})
								)
							),
						host.span.class('design-time-figure').style(designTimeFigure).children(unit.show(row.ms)),
						Option.getOrUndefined(
							Option.map(error, reason => host.span.class('design-time-error').style(designTimeError).children(reason))
						)
					)
			})
		)
}

// The chosen trace's waterfall, its spans reachable by the arrow keys.
export function spanChart(host: WebHost, screen: ScopeScreen, chart: Chart) {
	return waterfall(host, chart, {apps: Array.map(screen.apps, Struct.get('name')), screen})
}
