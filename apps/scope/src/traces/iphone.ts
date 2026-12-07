import {Array, Duration, Number, Option} from 'effect'

import {
	buttonStyle,
	font,
	foregroundStyle,
	lineLimit,
	listRowBackground,
	monospacedDigit
} from '@expo/ui/swift-ui/modifiers'

import {system} from '@deslop/components/native/grouped'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {inlineError, milliseconds, spanLabel, unitOf, waterfallTicks} from './screen.ts'
import type {Chart} from './screen.ts'

import {appColor} from '#activity/screen.ts'
import {appName, locatorOf, sideOf, spanKey} from '#telemetry/contract.ts'
import type {TraceSpan} from '#telemetry/contract.ts'

const TRACK = 5
// The width a tick's label has to itself under the track.
const TICK = 48
const INDENT = 12
// The first figure starts at the left edge, the last ends at the right one, the rest stand centred on their place.
const TICKS = {
	first: {alignment: 'leading', last: false, shift: 0},
	last: {alignment: 'trailing', last: true, shift: -1},
	middle: {alignment: 'center', last: false, shift: -0.5}
} as const

function rule(length: number, color: string) {
	return system.Spacer<never>().prop('modifiers', [
		{$type: 'frame', height: TRACK, width: length},
		{$type: 'background', cornerRadius: TRACK / 2, shape: 'roundedRectangle', style: {color, type: 'color'}}
	])
}

// A span's row: its name, how long it ran, and where in the trace it ran as a bar.
function spanRow(
	screen: ScopeScreen,
	span: TraceSpan,
	layout: Chart,
	look: {readonly apps: readonly string[]; readonly first: boolean; readonly scheme: Scheme}
) {
	const palette = palettes[look.scheme]
	const unit = unitOf(layout.duration)
	const total = Number.max(1, Duration.toMillis(layout.duration))
	const failed = span.status === 'failed'
	const active = Option.contains(layout.active, spanKey(span))
	const width = Number.max(1, layout.width)
	const value = `${unit.show(Duration.toMillis(span.durationMs))} ${unit.label}`
	const fill = failed ? palette.error : appColor(look.scheme, appName(span.service), look.apps)
	const column = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [
			{$type: 'frame', alignment: 'leading', maxWidth: 10_000, minWidth: 0},
			{$type: 'contentShape', shape: 'rectangle'},
			...(look.first ? [{$type: 'onGeometryChange'}] : Array.empty())
		])
	// The first row tells the screen how wide a bar may run.
	const content = (look.first ? screen.resize(column, 'globalEvent') : column).children(
		system
			.Stack<never>()
			.prop('spacing', 6)
			.prop('modifiers', [{$type: 'padding', leading: Number.min(span.depth, 4) * INDENT}])
			.children(
				failed &&
					system
						.Image<never>()
						.prop('color', palette.error)
						.prop('systemName', 'exclamationmark.circle')
						.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Failed'}]),
				system
					.Text<never>()
					.prop('text', span.name)
					.prop('modifiers', [
						font({textStyle: 'subheadline'}),
						lineLimit(2),
						...(failed ? [foregroundStyle(palette.error)] : Array.empty())
					]),
				system.Spacer<never>().prop('minLength', 0),
				system
					.Text<never>()
					.prop('text', value)
					.prop('modifiers', [
						font({textStyle: 'subheadline'}),
						monospacedDigit(),
						foregroundStyle({style: 'secondary', type: 'hierarchical'})
					])
			),
		system
			.Overlay<never>()
			.prop('alignment', 'leading')
			.prop('modifiers', [{$type: 'accessibilityHidden', hidden: true}])
			.children(
				rule(width, palette.raised),
				system
					.Group<never>()
					.prop('modifiers', [{$type: 'offset', x: (Duration.toMillis(span.offsetMs) / total) * width, y: 0}])
					.children(rule(Number.max(2, (Duration.toMillis(span.durationMs) / total) * width), fill))
			)
	)
	const label = spanLabel(
		span,
		milliseconds(Duration.toMillis(span.durationMs)),
		inlineError(Option.some(span)),
		sideOf(span.service, span.runtime)
	)
	return screen
		.selectSpan(system.Button<never>(), 'buttonPress', locatorOf(span))
		.key(spanKey(span))
		.prop('modifiers', [
			buttonStyle('plain'),
			{$type: 'accessibilityLabel', label},
			...(active ? [listRowBackground(palette.raised), {$type: 'accessibilityAddTraits', traits: ['isSelected']}] : [])
		])
		.children(content)
}

// The round figures along the foot of the waterfall, each under the place it marks.
function placement(index: number, count: number) {
	if (index === 0) return TICKS.first
	if (index === count - 1) return TICKS.last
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
			font({textStyle: 'caption'}),
			monospacedDigit(),
			lineLimit(1),
			foregroundStyle({style: 'secondary', type: 'hierarchical'}),
			{$type: 'frame', alignment: place.alignment, width: TICK},
			{$type: 'offset', x: x + place.shift * TICK, y: 0}
		])
}

// The trace's spans in the order they ran, each with its bar, over the round figures of its time.
export function spanRows(
	screen: ScopeScreen,
	layout: Chart,
	look: {readonly apps: readonly string[]; readonly scheme: Scheme}
) {
	const ticks = waterfallTicks(Duration.toMillis(layout.duration))
	return [
		...Array.map(layout.spans, (span, index) => spanRow(screen, span, layout, {...look, first: index === 0})),
		system
			.Overlay<never>()
			.key('scale')
			.prop('alignment', 'leading')
			.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000, minWidth: 0}])
			.children(Array.map(ticks, (at, index) => tick(layout, at, placement(index, ticks.length))))
	]
}
