import {Array, Duration, Effect, Function, HashSet, MutableRef, Option, Predicate, Schema, Stream, Struct} from 'effect'

import {Mount} from 'effect/ui'

import {countFormat, durationFigure} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/model'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'

import type {ScopeScreen} from '#app'

import {
	TimelineRow,
	brokenSpans,
	inlineError,
	milliseconds,
	shownSpans,
	spanLabel,
	timelineOf,
	unitOf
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

// A span's state as its mark: red where the failure began and on the failed trace's root, green otherwise.
function spanMark(host: WebHost, options: {readonly failed: boolean}) {
	return host.span
		.class('design-time-mark')
		.style({color: options.failed ? colors.error : colors.healthy})
		.children(Icon(host, STATE_SYMBOLS[options.failed ? 'error' : 'healthy'], 12))
}

// A trace's spans on one grid under their ruler: each name after its state's mark, indented by its depth; its bar along the trace's time in its state's colour; its duration with the unit dimmed. Short spans fold into one row that opens them. The MCP view delegates presses to its host bridge and needs no live navigation mount.
export function waterfall(
	host: WebHost,
	chart: Omit<Chart, 'width'>,
	options: {readonly open: boolean; readonly screen?: ScopeScreen}
) {
	const unit = unitOf(chart.duration)
	const folded = shownSpans(chart.spans, chart.duration)
	const broken = brokenSpans(chart.spans)
	const expanded = options.open ? 'true' : 'false'
	return (Predicate.isUndefined(options.screen) ? host.div : host.div.onMount(NavigateSpans({spans: chart.spans})))
		.class('design-time-waterfall')
		.attrs({'aria-label': 'Spans', role: 'group'})
		.children(
			Array.map(timelineOf(chart.spans, chart.duration), line => {
				if (TimelineRow.isAnyOf(['Heading'])(line)) {
					return host.div.key(line.id).class('design-time-heading').children(line.label)
				}
				// The ruler: each figure at its own time, the first and last flush with the track's ends, the last carrying the unit.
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
									host.span.children(unit.tick(line.start)),
									host.span.children(unit.tick((line.start + line.end) / 2)),
									host.span.children(`${unit.tick(line.end)} ${unit.label}`)
								),
							host.span
						)
				}
				const error = inlineError(line.span)
				// Red where the failure began and on the failed trace's root, as the spans it only passed through are drawn green.
				const failed = Option.exists(
					line.span,
					span => HashSet.has(broken, line.id) || (span.depth === 0 && HashSet.size(broken) > 0)
				)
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
						'data-short': options.open || folded.shown(line.id) ? undefined : ''
					})
					.children(
						host.span
							.class('design-time-label')
							.children(spanMark(host, {failed}), host.span.attr('title', line.label).children(line.label)),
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
					? host.div
					: options.screen.toggleGroup(host.button, 'click', 'spans').attrs({'aria-expanded': expanded, type: 'button'})
				)
					.key('fold')
					.class('design-time-fold')
					.children(options.open ? 'Fewer spans' : `${countFormat.format(folded.hidden)} shorter spans`)
		)
}

// Why the trace failed, in one line: the failure's mark, then what failed and where, the place in mono.
export function failureLine(h: WebHost, failure: {readonly code: string; readonly text: string}) {
	return h.p
		.key('failure')
		.class('scope-failure')
		.attr('role', 'status')
		.children(
			h.span
				.style({color: colors.error, display: 'inline-flex', flex: 'none'})
				.children(Icon(h, STATE_SYMBOLS.error, 16)),
			h.span.class('scope-failure-text').children(failure.text, ' ', h.code.children(failure.code))
		)
}

// The chosen trace's waterfall, its spans reachable by the arrow keys.
export function spanChart(host: WebHost, screen: ScopeScreen, chart: Chart) {
	return waterfall(host, chart, {open: Array.contains(screen.toggled, 'spans'), screen})
}
