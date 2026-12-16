import {Array, Duration, Number, Option, Predicate} from 'effect'

import {durationOf} from '@deslop/components/format'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {Leaf} from '@deslop/components/native/pane'
import {system, type ColumnAlignment} from '@deslop/components/native/swift-ui'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {
	SPAN_STATES,
	INDENT_LEVELS,
	milliseconds,
	omittedLabel,
	spanLabel,
	spanStates,
	unitOf,
	waterfallTicks
} from './screen.ts'
import type {Chart, SpanState, Disclosures} from './screen.ts'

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

// A full-width button toggles the span without changing the trace route or the list selection.
function spanRow(
	screen: ScopeScreen,
	span: TraceSpan,
	layout: Chart,
	look: {readonly first: boolean; readonly open: boolean; readonly scheme: Scheme; readonly state: SpanState}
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
			Modifier.cases.frame.make({
				alignment: Option.some('leading'),
				maxWidth: Option.some(10_000),
				minWidth: Option.some(0)
			}),

			Modifier.cases.contentShape.make({shape: 'rectangle'}),

			...(look.first ? [Modifier.cases.onGeometryChange.make({})] : Array.empty())
		])
	// The first row tells the screen how wide a bar may run.
	const content = (look.first ? screen.resize(column, 'globalEvent') : column).children(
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
	return screen.disclosures.toggle(
		system
			.Button<never>()
			.key(SpanLocator.key(span))
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				Modifier.cases.rowAnchor.make({key: SpanLocator.key(span)}),
				Modifier.cases.accessibilityLabel.make({label: `${label}, ${look.open ? 'expanded' : 'collapsed'}`})
			])
			.children(content),
		'buttonPress',
		SpanLocator.of(span)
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

// Each open span inserts its own diagnostic rows directly beneath it.
export function spanRows(
	screen: ScopeScreen,
	layout: Chart,
	look: {readonly scheme: Scheme},
	details: (span: TraceSpan, page: NonNullable<ReturnType<Disclosures['page']>>) => readonly Leaf<never>[]
) {
	const unit = unitOf(layout.duration)
	const [start, middle, end] = waterfallTicks(0, Duration.toMillis(layout.duration))
	const stateOf = spanStates(layout.spans)
	return [
		Option.exists(
			screen.route.search.span,
			locator => !Array.some(layout.spans, span => SpanLocator.same(span, locator))
		) &&
			system.Text<never>().key('missing').prop('text', 'No kept span has this locator').prop('modifiers', [SECONDARY]),
		...Array.flatMap(layout.spans, (span, index) => {
			const page = screen.disclosures.page(SpanLocator.key(span))
			const state = stateOf(span)
			const open = Predicate.isNotUndefined(page)
			return [
				spanRow(screen, span, layout, {...look, first: index === 0, open, state}),
				...(open ? details(span, page) : [])
			]
		}),
		// Past the row limit, one quiet line says how many more spans the trace kept.
		layout.omitted > 0 &&
			system
				.Text<never>()
				.key('clipped')
				.prop('text', omittedLabel(layout.omitted))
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
