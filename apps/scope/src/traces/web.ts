import {Array, Boolean, Effect, Function, MutableRef, Option, Schema, Stream} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from '@deslop/components/web'
import {LogoTile} from '@deslop/components/web/tile'

import type {ScopeScreen} from '#app'

import {RUNTIME_LABELS, TimelineRow, inlineError, milliseconds, spanLabel, timelineOf, unitOf} from './screen.ts'
import type {Chart} from './screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from './shared.ts'

import {appColor, appTextColor, sourceMark} from '#activity/screen.ts'
import {locatorOf, spanKey} from '#telemetry/contract.ts'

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

// The chosen trace's waterfall, its spans reachable by the arrow keys.
export function spanChart(host: Html.H<never>, screen: ScopeScreen, chart: Chart) {
	const unit = unitOf(chart.duration)
	const apps = Array.map(screen.apps, app => app.name)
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
						.attr('aria-label', `${unit.show(row.start)} to ${unit.show(row.end)} ${unit.label}`)
						.children(
							host.span,
							host.span
								.class('design-time-ticks')
								.children(
									host.span.children(unit.show(row.start)),
									host.span.children(unit.show((row.start + row.end) / 2)),
									host.span.children(unit.show(row.end))
								),
							host.span.class('design-time-figure').children(unit.label)
						)
				}
				const value = milliseconds(row.ms)
				const error = inlineError(row.span)
				const logo = sourceMark(row.app)
				const failed = row.span?.status === 'failed'
				const active = chart.active === row.id
				const side = row.side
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
					.style({
						'--design-time-app': `light-dark(${appColor('light', row.app, apps)}, ${appColor('dark', row.app, apps)})`
					})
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
								LogoTile(host, {
									...Option.match(Option.fromUndefinedOr(logo), {onNone: () => ({}), onSome: source => ({source})}),
									symbol: 'terminal',
									tint: `light-dark(${appTextColor('light', row.app, apps)}, ${appTextColor('dark', row.app, apps)})`
								}),
								failed && host.span.class('design-time-error-icon').children(Icon(host, 'exclamationmark.circle', 13)),
								host.span.attr('title', row.label).children(row.label),
								side !== undefined && host.span.class('design-time-runtime').children(RUNTIME_LABELS[side])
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
						host.span.class('design-time-figure').children(unit.show(row.ms)),
						Option.getOrUndefined(Option.map(error, reason => host.span.class('design-time-error').children(reason)))
					)
			})
		)
}
