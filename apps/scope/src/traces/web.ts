import {Array, Effect, Function, MutableRef, Option, Predicate, Schema, Stream, Struct} from 'effect'

import {Mount} from 'effect/ui'

import {colors} from '@deslop/components/styles'
import type {WebHost} from '@deslop/components/web/page'
import {grid, positioned, row} from '@deslop/components/web/styles'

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
			Array.map(timelineOf(chart.spans, chart.duration), line => {
				if (TimelineRow.isAnyOf(['Heading'])(line)) {
					return host.div
						.key(line.id)
						.class('design-time-heading')
						.style({
							borderTop: `1px solid ${colors.rule}`,
							color: colors.secondary,
							font: '11.5px/1.5 var(--font-mono)',
							fontVariantNumeric: 'tabular-nums',
							marginTop: '6px'
						})
						.children(line.label)
				}
				if (TimelineRow.isAnyOf(['Scale'])(line)) {
					return host.div
						.key(line.id)
						.class('design-time-scale')
						.style({
							...grid,
							alignItems: 'center',
							color: colors.secondary,
							font: '11.5px/1.5 var(--font-mono)',
							fontVariantNumeric: 'tabular-nums',
							gap: '3px var(--time-gap)',
							gridTemplateColumns: 'var(--time-columns)',
							textAlign: 'start',
							width: '100%'
						})
						.attr('aria-label', `${unit.show(line.start)} to ${unit.show(line.end)} ${unit.label}`)
						.children(
							host.span,
							host.span
								.class('design-time-ticks')
								.style({...grid, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))'})
								.children(
									host.span.children(unit.show(line.start)),
									host.span.children(unit.show((line.start + line.end) / 2)),
									host.span.children(unit.show(line.end))
								),
							host.span
								.class('design-time-figure')
								.style({
									color: colors.secondary,
									font: '11.5px/1.5 var(--font-mono)',
									fontVariantNumeric: 'tabular-nums',
									textAlign: 'end'
								})
								.children(unit.label)
						)
				}
				const value = milliseconds(line.ms)
				const error = inlineError(line.span)
				const failed = Option.exists(line.span, span => span.status === 'failed')
				const active = Option.contains(chart.active, line.id)
				const side = line.side
				return Option.match(line.span, {
					onNone: () => host.div,
					onSome: span =>
						(Predicate.isUndefined(options.screen)
							? host.button.attr('aria-expanded', 'false')
							: options.screen.selectSpan(host.button, 'click', SpanLocator.of(span))
						).attrs({
							'aria-current': active ? ('true' as const) : undefined,
							'aria-label': spanLabel(span, value, error, side),
							'data-span-key': line.id,
							type: 'button'
						})
				})
					.key(line.id)
					.class('design-time-row')
					.style({
						...grid,
						'--time-app': `light-dark(${appColor('light', line.app, options.apps)}, ${appColor('dark', line.app, options.apps)})`,
						alignItems: 'center',
						border: '0',
						gap: '3px var(--time-gap)',
						gridTemplateColumns: 'var(--time-columns)',
						minHeight: '32px',
						textAlign: 'start',
						width: '100%'
					})
					.attrs({'data-inspected': active && options.screen?.inspecting === true ? '' : undefined})
					.children(
						host.span
							.class('design-time-label')
							.style({...row, gap: '6px'})
							.children(
								failed &&
									host.span
										.style({
											border: '1px solid currentColor',
											borderRadius: '50%',
											boxSizing: 'border-box',
											color: colors.error,
											display: 'inline-grid',
											flexShrink: '0',
											font: 'bold 10px/1 var(--font-sans)',
											height: '13px',
											placeItems: 'center',
											width: '13px'
										})
										.attr('aria-hidden', 'true')
										.children('!'),
								host.span.attr('title', line.label).children(line.label)
							),
						host.span
							.style({...positioned, height: '5px', minWidth: '0'})
							.attr('aria-hidden', 'true')
							.children(
								Array.map(line.tracks, (mark, index) =>
									host.span
										.key(`track:${index}`)
										.style({
											'--left': `${mark.left * 100}%`,
											'--width': `${mark.width * 100}%`,
											background: '`var(--time-app, ${colors.outline})`',
											borderRadius: '0',
											height: '100%',
											insetInlineStart: 'var(--left)',
											position: 'absolute',
											width: 'var(--width)'
										})
								)
							),
						host.span
							.class('design-time-figure')
							.style({
								color: colors.secondary,
								font: '11.5px/1.5 var(--font-mono)',
								fontVariantNumeric: 'tabular-nums',
								textAlign: 'end'
							})
							.children(unit.show(line.ms)),
						Option.getOrUndefined(
							Option.map(error, reason =>
								host.span.style({color: colors.error, gridColumn: '1 / -1', overflowWrap: 'anywhere'}).children(reason)
							)
						)
					)
			})
		)
}

// The chosen trace's waterfall, its spans reachable by the arrow keys.
export function spanChart(host: WebHost, screen: ScopeScreen, chart: Chart) {
	return waterfall(host, chart, {apps: Array.map(screen.apps, Struct.get('name')), screen})
}
