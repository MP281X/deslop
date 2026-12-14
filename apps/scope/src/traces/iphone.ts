import {Array, Duration, Number, Option} from 'effect'

import {countFormat} from '@deslop/components/format'
import {Modifier} from '@deslop/components/native/modifiers'
import {system} from '@deslop/components/native/swift-ui'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {inlineError, milliseconds, shownSpans, spanLabel, unitOf, waterfallTicks} from './screen.ts'
import type {Chart} from './screen.ts'

import {SpanLocator, sideOf} from '#telemetry/contract.ts'
import type {TraceSpan} from '#telemetry/contract.ts'

const TRACK = 5
// The width a tick's label has to itself under the track.
const TICK = 48
// The first figure starts at the left edge, the last ends at the right one, the rest stand centred on their place.
const TICKS = {
	first: {alignment: 'leading', last: false, shift: 0},
	last: {alignment: 'trailing', last: true, shift: -1},
	middle: {alignment: 'center', last: false, shift: -0.5}
} as const

function rule(length: number, color: string) {
	return system
		.Spacer<never>()
		.prop('modifiers', [
			Modifier.cases.frame.make({height: Option.some(TRACK), width: Option.some(length)}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(TRACK / 2),
				shape: Option.some('roundedRectangle'),
				style: color
			})
		])
}

// A span's row: its name indented by its depth, how long it ran, and where in the trace it ran as a bar. The row is the list's to select, as the system draws a selected row; its bars wait unseen, in their place, until the first row has said how wide a bar may run.
function spanRow(
	screen: ScopeScreen,
	span: TraceSpan,
	layout: Chart,
	look: {readonly first: boolean; readonly scheme: Scheme}
) {
	const palette = iphonePalettes[look.scheme]
	const unit = unitOf(layout.duration)
	const total = Number.max(1, Duration.toMillis(layout.duration))
	const failed = span.status === 'failed'
	const width = Number.max(1, layout.width)
	const value = `${unit.show(Duration.toMillis(span.durationMs))} ${unit.label}`
	// Normal spans are quiet; only a failure takes colour.
	const fill = failed ? palette.error : palette.ink2
	const label = spanLabel(
		span,
		milliseconds(Duration.toMillis(span.durationMs)),
		inlineError(Option.some(span)),
		sideOf(span.service, span.runtime)
	)
	const column = system
		.Column<never>()
		.key(SpanLocator.key(span))
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [
			Modifier.cases.tag.make({tag: SpanLocator.key(span)}),
			Modifier.cases.frame.make({
				alignment: Option.some('leading'),
				maxWidth: Option.some(10_000),
				minWidth: Option.some(0)
			}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityLabel.make({label}),
			...(look.first ? [Modifier.cases.onGeometryChange.make({})] : Array.empty())
		])
	// The first row tells the screen how wide a bar may run.
	return (look.first ? screen.resize(column, 'globalEvent') : column).children(
		system
			.Stack<never>()
			.prop('spacing', 6)
			.prop('modifiers', [Modifier.cases.padding.make({leading: Option.some(Number.min(span.depth, 4) * 12)})])
			.children(
				failed &&
					system
						.Image<never>()
						.prop('systemName', 'xmark.octagon')
						.prop('modifiers', [
							Modifier.cases.foregroundStyle.make({style: palette.error}),
							Modifier.cases.accessibilityLabel.make({label: 'Failed'})
						]),
				system
					.Text<never>()
					.prop('text', span.name)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
						Modifier.cases.lineLimit.make({limit: 2}),
						...(failed ? [Modifier.cases.foregroundStyle.make({style: palette.error})] : Array.empty())
					]),
				system.Spacer<never>().prop('minLength', 0),
				system
					.Text<never>()
					.prop('text', value)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
						Modifier.cases.monospacedDigit.make({}),
						Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})
					])
			),
		system
			.Overlay<never>()
			.prop('alignment', 'leading')
			.prop('modifiers', [
				Modifier.cases.accessibilityHidden.make({hidden: true}),
				Modifier.cases.opacity.make({value: layout.width > 0 ? 1 : 0})
			])
			.children(
				rule(width, palette.group),
				system
					.Group<never>()
					.prop('modifiers', [
						Modifier.cases.offset.make({x: (Duration.toMillis(span.offsetMs) / total) * width, y: 0})
					])
					.children(rule(Number.max(2, (Duration.toMillis(span.durationMs) / total) * width), fill))
			)
	)
}

// The round figures along the foot of the waterfall, each under the place it marks.
function placement(index: number, count: number) {
	if (index === 0) return TICKS.first
	if (index === Number.decrement(count)) return TICKS.last
	return TICKS.middle
}

function tick(layout: Chart, at: number, place: ReturnType<typeof placement>) {
	const unit = unitOf(layout.duration)
	const x = (at / Number.max(1, Duration.toMillis(layout.duration))) * Number.max(1, layout.width)
	return system
		.Text<never>()
		.key(`tick:${at}`)
		.prop('text', place.last ? `${unit.show(at)} ${unit.label}` : unit.show(at))
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('caption')}),
			Modifier.cases.monospacedDigit.make({}),
			Modifier.cases.lineLimit.make({limit: 1}),
			Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}}),
			Modifier.cases.frame.make({alignment: Option.some(place.alignment), width: Option.some(TICK)}),
			Modifier.cases.offset.make({x: x + place.shift * TICK, y: 0})
		])
}

// The trace's spans in the order they ran, each with its bar, over the round figures of its time. Short and deep spans fold into one row that says how many, as on the web.
export function spanRows(screen: ScopeScreen, layout: Chart, look: {readonly scheme: Scheme}) {
	const ticks = waterfallTicks(Duration.toMillis(layout.duration))
	const folded = shownSpans(layout.spans, layout.duration)
	const open = Array.contains(screen.toggled, 'spans')
	return [
		...Array.map(
			open ? layout.spans : Array.filter(layout.spans, span => folded.shown(SpanLocator.key(span))),
			(span, index) => spanRow(screen, span, layout, {...look, first: index === 0})
		),
		folded.hidden > 0 &&
			screen
				.toggleGroup(system.Button<never>(), 'buttonPress', 'spans')
				.key('fold')
				.prop('label', open ? 'Fewer spans' : `${countFormat.format(folded.hidden)} shorter spans`),
		system
			.Overlay<never>()
			.key('scale')
			.prop('alignment', 'leading')
			.prop('modifiers', [
				Modifier.cases.frame.make({
					alignment: Option.some('leading'),
					maxWidth: Option.some(10_000),
					minWidth: Option.some(0)
				}),
				Modifier.cases.opacity.make({value: layout.width > 0 ? 1 : 0})
			])
			.children(Array.map(ticks, (at, index) => tick(layout, at, placement(index, ticks.length))))
	]
}
