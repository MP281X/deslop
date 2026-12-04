import {Array, Boolean, Duration, Function, Number, Option, Record, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {Icon} from '@deslop/components/web'

import type {ScopeScreen} from '#app'

import {TimelineRow, figureOf, milliseconds, timelineOf} from './screen.ts'

import {sourceMark} from '#operations/view.ts'
import {appName, locatorOf, spanKey} from '#telemetry/contract.ts'
import type {Side, SpanLocator, TraceSpan} from '#telemetry/contract.ts'
import {diagnosis} from '#telemetry/shared.ts'
import type {Chart} from '#traces/screen.ts'

const RUNTIME_GLYPHS = {ci: 'gearshape', mobile: 'iphone', server: 'server.rack', web: 'globe'}
const RUNTIME_LABELS = {ci: 'CI', mobile: 'iPhone', server: 'Server', web: 'Web'}
const RUNTIME_OUTLINES = {
	mobile: 'M6 2h4a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 6 2ZM7 11.5h2',
	server: 'M3 3h10v4H3z M3 9h10v4H3z M5 5h.5 M5 11h.5'
}

function inlineError(span?: TraceSpan) {
	if (span?.status !== 'failed') return Option.none<string>()
	return diagnosis(span)
}

function spanLabel(span: TraceSpan, value: string, error: Option.Option<string>, side?: Side) {
	const runtime = Option.match(Option.fromUndefinedOr(side), {
		onNone: Function.constant(''),
		onSome: known => ` ${RUNTIME_LABELS[known]}`
	})
	const reason = Boolean.match(span.status === 'failed', {
		onFalse: Function.constant(''),
		onTrue: () =>
			Option.match(error, {onNone: Function.constant(', failed'), onSome: message => `, failed: ${message}`})
	})
	return `${span.name}, ${appName(span.service)}${runtime}, ${value} ms at ${milliseconds(Duration.toMillis(span.offsetMs))} ms${reason}`
}

export function webTimeline(host: Html.H<never>, screen: ScopeScreen, chart: Chart) {
	return Array.map(timelineOf(chart.spans, chart.duration, true), row => {
		if (TimelineRow.isAnyOf(['Heading'])(row)) {
			return host.div.key(row.id).class('design-time-heading').children(row.label)
		}
		if (TimelineRow.isAnyOf(['Scale'])(row)) {
			return host.div
				.key(row.id)
				.class('design-time-scale')
				.attr('aria-label', `${milliseconds(row.start)} to ${milliseconds(row.end)} ms`)
				.children(
					host.span,
					host.span
						.class('design-time-ticks')
						.children(
							host.span.children(milliseconds(row.start)),
							host.span.children(milliseconds((row.start + row.end) / 2)),
							host.span.children(milliseconds(row.end))
						),
					host.span.class('design-time-figure').children('ms')
				)
		}
		const value = milliseconds(row.ms)
		const error = inlineError(row.span)
		const asset = sourceMark(row.app)
		const failed = row.span?.status === 'failed'
		const active = chart.active === row.id
		const side = row.side
		const glyph = row.overview && (side === 'mobile' || side === 'server')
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
						asset !== undefined && host.img.attrs({alt: '', height: '16', src: asset, width: '16'}),
						failed && host.span.class('design-time-error-icon').children(Icon(host, 'exclamationmark.circle', 13)),
						host.span
							.attr('title', row.label)
							.children(
								row.label,
								glyph &&
									host.svg
										.class('design-time-runtime-glyph')
										.attrs({'aria-label': RUNTIME_LABELS[side], role: 'img', viewBox: '0 0 16 16'})
										.children(host.path.attr('d', RUNTIME_OUTLINES[side]))
							),
						!glyph && side !== undefined && host.span.class('design-time-runtime').children(RUNTIME_LABELS[side])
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
				host.span.class('design-time-figure').children(figureOf(row.ms)),
				Option.getOrUndefined(Option.map(error, reason => host.span.class('design-time-error').children(reason)))
			)
	})
}

function rowHeight(row: TimelineRow) {
	if (TimelineRow.isAnyOf(['Heading'])(row)) {
		if (row.caption === undefined) return 30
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

export function timelineView(
	system: ExpoUi,
	screen: ScopeScreen,
	scheme: Scheme,
	rows: readonly TimelineRow[],
	layout: Chart,
	flat: boolean
) {
	const palette = palettes[scheme]
	const accents: Record<string, string> = palette.accent
	const detailWidth = Number.max(1, (layout.width - 72) * 0.53)
	const selectedId = Option.liftPredicate(layout.active, () => screen.inspecting)

	function text(label: string, size: number, color: string, figures = false, numberWidth?: number) {
		return system
			.Text<never>()
			.prop('text', label)
			.prop('modifiers', [
				{
					$type: 'font',
					design: Boolean.match(figures, {
						onFalse: Function.constant('default'),
						onTrue: Function.constant('monospaced')
					}),
					size
				},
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
				rows,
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
									.children(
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
									text(milliseconds(row.start), 11, palette.secondary, true),
									system.Spacer<never>().prop('minLength', 0),
									text(milliseconds(row.end), 11, palette.secondary, true)
								),
							flat && text(milliseconds((row.start + row.end) / 2), 11, palette.secondary, true)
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
								text('ms', 11, palette.secondary, true, 64)
							)
					},
					Track: row => {
						const fill = pipe(
							accents,
							Record.get(row.app),
							Option.getOrElse(() => palette.outline)
						)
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
						const mark = sourceMark(row.app)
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
										flat &&
											mark !== undefined &&
											system.sourceImage<never>(mark, [
												{$type: 'aspectRatio', contentMode: 'fit'},
												{$type: 'frame', height: 15, width: 15},
												{$type: 'accessibilityHidden', hidden: true}
											]),
										failed &&
											system
												.Image<never>()
												.prop('color', palette.error)
												.prop('size', 12)
												.prop('systemName', 'exclamationmark.circle'),
										text(
											row.label,
											Boolean.match(row.wide, {onFalse: Function.constant(12), onTrue: Function.constant(15)}),
											palette.ink,
											!row.wide
										),
										flat &&
											row.side !== undefined &&
											system
												.Image<never>()
												.prop('systemName', RUNTIME_GLYPHS[row.side])
												.prop('size', 11)
												.prop('color', palette.secondary)
												.prop('modifiers', [{$type: 'accessibilityLabel', label: RUNTIME_LABELS[row.side]}]),
										system.Spacer<never>().prop('minLength', 0),
										!row.wide && track,
										text(
											Boolean.match(row.wide, {onFalse: () => value, onTrue: () => `${value} ms`}),
											12,
											palette.secondary,
											true,
											64
										)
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
