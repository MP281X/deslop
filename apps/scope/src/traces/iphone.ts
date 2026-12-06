import {Array, Boolean, Function, Number, Option, pipe} from 'effect'

import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {palettes} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {TimelineRow, inlineError, milliseconds, spanLabel, unitOf} from './screen.ts'
import type {Chart} from './screen.ts'

import {appTile} from '#activity/iphone.ts'
import {appColor} from '#activity/screen.ts'
import type {Surface} from '#list/iphone.ts'
import {locatorOf, spanKey} from '#telemetry/contract.ts'
import type {SpanLocator} from '#telemetry/contract.ts'

function rowHeight(row: TimelineRow) {
	if (TimelineRow.isAnyOf(['Heading'])(row)) {
		if (row.caption === undefined) return 36
		return 46
	}
	if (TimelineRow.isAnyOf(['Scale'])(row)) return 22
	if (row.span?.status === 'failed') return 76
	return 44
}

function rowFrame(row: TimelineRow) {
	return [
		{$type: 'frame', alignment: 'leading', height: rowHeight(row)},
		{$type: 'frame', alignment: 'leading', maxWidth: 10_000, minWidth: 0}
	]
}

export function timelineOffset(rows: readonly TimelineRow[], span: SpanLocator) {
	return pipe(
		rows,
		Array.takeWhile(
			row => !TimelineRow.isAnyOf(['Track'])(row) || row.span === undefined || spanKey(row.span) !== spanKey(span)
		),
		Array.map(rowHeight),
		Number.sumAll
	)
}

export function timelineView(screen: ScopeScreen, surface: Surface, layout: Chart) {
	const system: ExpoUi = surface.system
	const flat: boolean = surface.flat && !surface.narrow
	const unit = unitOf(layout.duration)
	const palette = palettes[surface.scheme]
	const detailWidth = Number.max(1, (layout.width - 72) * 0.53)
	const selectedId = Option.liftPredicate(layout.active, () => screen.inspecting)

	function text(label: string, size: number, color: string, figures = false, numberWidth?: number) {
		return system
			.Text<never>()
			.prop('text', label)
			.prop('modifiers', [
				{$type: 'font', size},
				...Boolean.match(figures, {onFalse: Array.empty, onTrue: () => [{$type: 'monospacedDigit'}]}),
				{$type: 'lineLimit', limit: 1},
				...Boolean.match(numberWidth !== undefined, {
					onFalse: Array.empty,
					onTrue: () => [{$type: 'frame', alignment: 'trailing', width: numberWidth}]
				}),
				{$type: 'foregroundStyle', style: {color, type: 'color'}}
			])
	}

	function rule(length: number | void, height: number, color: string, radius = 0) {
		return system.Spacer<never>().prop('modifiers', [
			{$type: 'frame', height, width: length},
			{$type: 'background', cornerRadius: radius, shape: 'roundedRectangle', style: {color, type: 'color'}}
		])
	}

	return screen
		.resize(
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 0)
				.prop('modifiers', [
					{$type: 'frame', alignment: 'leading', maxWidth: 10_000, minWidth: 0},
					{$type: 'onGeometryChange'}
				]),
			'globalEvent'
		)
		.children(
			Array.map(
				surface.timeline,
				TimelineRow.match({
					Heading: row =>
						system
							.Column<never>()
							.key(row.id)
							.prop('alignment', 'leading')
							.prop('spacing', 8)
							.prop('modifiers', rowFrame(row))
							.children(
								(row.caption !== undefined || row.id === 'server') && rule(undefined, 0.5, palette.rule),
								system
									.Stack<never>()
									.prop('spacing', 8)
									.children(
										row.app !== undefined && appTile(system, surface.scheme, row.app, surface.apps),
										text(row.label, 15, palette.ink),
										system.Spacer<never>(),
										row.caption !== undefined && text(row.caption, 12, palette.secondary, true)
									)
							),
					Scale: row => {
						const ticks = system.Overlay<never>().children(
							system
								.Stack<never>()
								.prop('spacing', 0)
								.children(
									text(unit.show(row.start), 11, palette.secondary, true),
									system.Spacer<never>().prop('minLength', 0),
									text(unit.show(row.end), 11, palette.secondary, true)
								),
							flat && text(unit.show((row.start + row.end) / 2), 11, palette.secondary, true)
						)
						return system
							.Stack<never>()
							.key(row.id)
							.prop('spacing', 6)
							.prop('modifiers', rowFrame(row))
							.children(
								flat && system.Spacer<never>().prop('minLength', 0),
								ticks.prop('modifiers', [
									Boolean.match(flat, {
										onFalse: () => ({$type: 'frame', maxWidth: 10_000, minWidth: 0}),
										onTrue: () => ({$type: 'frame', width: detailWidth})
									})
								]),
								text(unit.label, 11, palette.secondary, true, 64)
							)
					},
					Track: row => {
						const fill = appColor(surface.scheme, row.app, surface.apps)
						const length = Boolean.match(row.wide, {onFalse: () => detailWidth, onTrue: () => layout.width})
						const track = system
							.Layer<never>()
							.prop('alignment', 'leading')
							.prop('modifiers', [{$type: 'accessibilityHidden', hidden: true}])
							.children(
								rule(
									Boolean.match(row.wide, {onFalse: () => length, onTrue: Function.constUndefined}),
									5,
									palette.raised,
									2.5
								),
								system
									.Slot<never>()
									.prop('name', 'content')
									.children(
										system
											.Overlay<never>()
											.prop('alignment', 'leading')
											.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000, minWidth: 0}])
											.children(
												Array.map(row.tracks, (mark, index) =>
													system
														.Group<never>()
														.key(`range:${index}`)
														.prop('modifiers', [{$type: 'offset', x: mark.left * length, y: 0}])
														.children(rule(mark.width * length, 5, fill, 2.5))
												)
											)
									)
							)
						const value = milliseconds(row.ms)
						const failed = row.span?.status === 'failed'
						const message = inlineError(row.span)
						const active = row.span !== undefined && Option.contains(selectedId, spanKey(row.span))
						const content = system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 5)
							.prop('modifiers', [
								...rowFrame(row),
								{$type: 'contentShape', shape: 'rectangle'},
								...Boolean.match(active, {
									onFalse: Array.empty,
									onTrue: () => [
										{
											$type: 'background',
											cornerRadius: 6,
											shape: 'roundedRectangle',
											style: {color: palette.raised, type: 'color'}
										}
									]
								})
							])
							.children(
								system
									.Stack<never>()
									.prop('spacing', 6)
									.children(
										(flat || row.overview) && appTile(system, surface.scheme, row.app, surface.apps),
										failed &&
											system
												.Image<never>()
												.prop('color', palette.error)
												.prop('size', 12)
												.prop('systemName', 'exclamationmark.circle'),
										text(
											row.label,
											Boolean.match(row.wide, {onFalse: Function.constant(13), onTrue: Function.constant(15)}),
											palette.ink
										),
										system.Spacer<never>().prop('minLength', 0),
										!row.wide && track,
										text(unit.show(row.ms), 12, palette.secondary, true, 64)
									),
								row.wide && track,
								Option.getOrUndefined(
									Option.map(message, error =>
										system
											.Text<never>()
											.prop('text', error)
											.prop('modifiers', [
												{$type: 'font', size: 12},
												{$type: 'lineLimit', limit: 2},
												{$type: 'foregroundStyle', style: {color: palette.error, type: 'color'}}
											])
									)
								)
							)
						if (row.span === undefined) return content.key(row.id)
						return screen
							.selectSpan(system.Button<never>(), 'buttonPress', locatorOf(row.span))
							.key(row.id)
							.prop('modifiers', [
								{$type: 'buttonStyle', style: 'plain'},
								{$type: 'accessibilityLabel', label: spanLabel(row.span, value, message, row.side)},
								...Boolean.match(active, {
									onFalse: Array.empty,
									onTrue: () => [{$type: 'accessibilityAddTraits', traits: ['isSelected']}]
								})
							])
							.children(content)
					}
				})
			)
		)
}
