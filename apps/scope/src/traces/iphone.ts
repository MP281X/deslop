import {Array, Duration, Number, Option} from 'effect'

import {durationOf} from '@deslop/components/format'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {system, type ColumnAlignment} from '@deslop/components/native/swift-ui'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {
	SPAN_STATES,
	foldLabel,
	INDENT_LEVELS,
	milliseconds,
	omittedLabel,
	spanLabel,
	spanStates,
	unitOf,
	waterfallSpans,
	waterfallTicks
} from './screen.ts'
import type {Chart, SpanState} from './screen.ts'

import {SpanLocator, sideOf} from '#telemetry/contract.ts'
import type {TraceSpan} from '#telemetry/contract.ts'

const TRACK = 5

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

// A span's row: its name indented by its depth with its duration at the line's end, and where in the trace it ran as a bar under them. The row is the list's to select, as the system draws a selected row; its bars wait unseen, in their place, until the first row has said how wide a bar may run.
function spanRow(
	screen: ScopeScreen,
	span: TraceSpan,
	layout: Chart,
	look: {readonly first: boolean; readonly scheme: Scheme; readonly state: SpanState}
) {
	const palette = iphonePalettes[look.scheme]
	const total = Number.max(1, Duration.toMillis(layout.duration))
	const tone = SPAN_STATES[look.state].tone
	const width = Number.max(2, layout.width)
	// A span too short to see still takes two points, kept inside the track.
	const bar = Number.clamp((Duration.toMillis(span.durationMs) / total) * width, {maximum: width, minimum: 2})

	const label = spanLabel(
		span,
		look.state,
		milliseconds(Duration.toMillis(span.durationMs)),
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
			Modifier.cases.rowAnchor.make({key: SpanLocator.key(span)}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityLabel.make({label}),
			...(look.first ? [Modifier.cases.onGeometryChange.make({})] : Array.empty())
		])
	// The first row tells the screen how wide a bar may run.
	return (look.first ? screen.resize(column, 'globalEvent') : column).children(
		system
			.Stack<never>()
			.prop('alignment', 'firstTextBaseline')
			.prop('spacing', 8)
			.children(
				system
					.Text<never>()
					.prop('text', span.name)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('body')}),
						Modifier.cases.lineLimit.make({limit: 1}),
						Modifier.cases.padding.make({leading: Option.some(Number.min(span.depth, INDENT_LEVELS) * 12)})
					]),
				system.Spacer<never>(),
				system
					.Text<never>()
					.prop('text', durationOf(span.durationMs))
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
						Modifier.cases.monospacedDigit.make({}),
						Modifier.cases.lineLimit.make({limit: 1}),
						Modifier.cases.fixedSize.make({horizontal: true}),
						SECONDARY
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
				// The whole trace's track, in a fill that stands off the row whether or not it is selected.
				rule(width, palette.tile),
				system
					.Group<never>()
					.prop('modifiers', [
						Modifier.cases.offset.make({
							x: Number.clamp((Duration.toMillis(span.offsetMs) / total) * width, {maximum: width - bar, minimum: 0}),
							y: 0
						})
					])
					.children(rule(bar, palette[tone]))
			)
	)
}

function tick(text: string, alignment: ColumnAlignment) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('caption')}),
			Modifier.cases.monospacedDigit.make({}),
			Modifier.cases.lineLimit.make({limit: 1}),
			SECONDARY,
			Modifier.cases.frame.make({alignment: Option.some(alignment), maxWidth: Option.some(Infinity)})
		])
}

// The trace's spans in the order they ran, each with its duration and bar, over the round figures of its time. Only the rows the web draws are drawn: the shorter spans wait behind a fold row and a long trace stops at the row limit, saying how many more it kept.
export function spanRows(screen: ScopeScreen, layout: Chart, look: {readonly scheme: Scheme}) {
	const unit = unitOf(layout.duration)
	const [start, middle, end] = waterfallTicks(0, Duration.toMillis(layout.duration))
	const stateOf = spanStates(layout.spans)
	const plan = waterfallSpans(layout.spans, layout.duration, {
		active: layout.active,
		failure: layout.failure,
		open: screen.spans
	})
	return [
		...Array.map(plan.spans, (span, index) =>
			spanRow(screen, span, layout, {...look, first: index === 0, state: stateOf(span)})
		),
		plan.hidden > 0 &&
			screen.toggleSpans(
				system
					.Button<never>()
					.key('fold')
					.prop('label', foldLabel({hidden: plan.hidden, open: screen.spans}))
					.prop('modifiers', [
						Modifier.cases.rowAnchor.make({key: 'fold'}),
						Modifier.cases.font.make({textStyle: Option.some('subheadline')})
					]),
				'buttonPress'
			),
		// Past the row limit, one quiet line says how many more spans the trace kept.
		plan.clipped + layout.omitted > 0 &&
			system
				.Text<never>()
				.key('clipped')
				.prop('text', omittedLabel(plan.clipped + layout.omitted))
				.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
		system
			.Stack<never>()
			.key('scale')
			.prop('spacing', 0)
			.children(
				tick(unit.tick(start), 'leading'),
				tick(end > 0 ? unit.tick(middle) : '', 'center'),
				tick(unit.figure(unit.tick(end)), 'trailing')
			)
	]
}
