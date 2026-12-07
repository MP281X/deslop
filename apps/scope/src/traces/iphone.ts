import {Array, Number, Option, pipe} from 'effect'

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
		if (Option.isNone(row.caption)) return 36
		return 46
	}
	if (TimelineRow.isAnyOf(['Scale'])(row)) return 22
	if (Option.exists(row.span, span => span.status === 'failed')) return 76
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
			row =>
				!TimelineRow.isAnyOf(['Track'])(row) || !Option.exists(row.span, current => spanKey(current) === spanKey(span))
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
	const selectedId = Option.filter(layout.active, () => screen.inspecting)

	function text(
		label: string,
		size: number,
		color: string,
		options: {readonly figures: boolean; readonly width?: number}
	) {
		return system
			.Text<never>()
			.prop('text', label)
			.prop('modifiers', [
				{$type: 'font', size},
				...(options.figures ? [{$type: 'monospacedDigit'}] : Array.empty()),
				{$type: 'lineLimit', limit: 1},
				...(options.width === undefined
					? Array.empty()
					: [{$type: 'frame', alignment: 'trailing', width: options.width}]),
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
								(Option.isSome(row.caption) || row.id === 'server') && rule(undefined, 0.5, palette.rule),
								system
									.Stack<never>()
									.prop('spacing', 8)
									.children(
										Option.getOrUndefined(
											Option.map(row.app, app => appTile(system, surface.scheme, app, surface.apps))
										),
										text(row.label, 15, palette.ink, {figures: false}),
										system.Spacer<never>(),
										Option.getOrUndefined(
											Option.map(row.caption, caption => text(caption, 12, palette.secondary, {figures: true}))
										)
									)
							),
					Scale: row => {
						const ticks = system.Overlay<never>().children(
							system
								.Stack<never>()
								.prop('spacing', 0)
								.children(
									text(unit.show(row.start), 11, palette.secondary, {figures: true}),
									system.Spacer<never>().prop('minLength', 0),
									text(unit.show(row.end), 11, palette.secondary, {figures: true})
								),
							flat && text(unit.show((row.start + row.end) / 2), 11, palette.secondary, {figures: true})
						)
						return system
							.Stack<never>()
							.key(row.id)
							.prop('spacing', 6)
							.prop('modifiers', rowFrame(row))
							.children(
								flat && system.Spacer<never>().prop('minLength', 0),
								ticks.prop('modifiers', [
									flat ? {$type: 'frame', width: detailWidth} : {$type: 'frame', maxWidth: 10_000, minWidth: 0}
								]),
								text(unit.label, 11, palette.secondary, {figures: true, width: 64})
							)
					},
					Track: row => {
						const fill = appColor(surface.scheme, row.app, surface.apps)
						const length = row.wide ? layout.width : detailWidth
						const track = system
							.Layer<never>()
							.prop('alignment', 'leading')
							.prop('modifiers', [{$type: 'accessibilityHidden', hidden: true}])
							.children(
								rule(row.wide ? undefined : length, 5, palette.raised, 2.5),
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
						const failed = Option.exists(row.span, span => span.status === 'failed')
						const message = inlineError(row.span)
						const active = Option.exists(row.span, span => Option.contains(selectedId, spanKey(span)))
						const content = system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 5)
							.prop('modifiers', [
								...rowFrame(row),
								{$type: 'contentShape', shape: 'rectangle'},
								...(active
									? [
											{
												$type: 'background',
												cornerRadius: 6,
												shape: 'roundedRectangle',
												style: {color: palette.raised, type: 'color'}
											}
										]
									: Array.empty())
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
										text(row.label, row.wide ? 15 : 13, palette.ink, {figures: false}),
										system.Spacer<never>().prop('minLength', 0),
										!row.wide && track,
										text(unit.show(row.ms), 12, palette.secondary, {figures: true, width: 64})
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
						return Option.match(row.span, {
							onNone: () => content.key(row.id),
							onSome: span =>
								screen
									.selectSpan(system.Button<never>(), 'buttonPress', locatorOf(span))
									.key(row.id)
									.prop('modifiers', [
										{$type: 'buttonStyle', style: 'plain'},
										{$type: 'accessibilityLabel', label: spanLabel(span, value, message, row.side)},
										...(active ? [{$type: 'accessibilityAddTraits', traits: ['isSelected']}] : Array.empty())
									])
									.children(content)
						})
					}
				})
			)
		)
}
