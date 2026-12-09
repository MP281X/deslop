import type {Native} from '@effect/ui-native'

import {Array, Number, Option, Order, Record, pipe} from 'effect'

import {
	buttonStyle,
	dynamicTypeSize,
	font,
	foregroundStyle,
	frame,
	lineLimit,
	listStyle,
	monospacedDigit,
	scrollEdgeEffectStyle,
	tint
} from '@expo/ui/swift-ui/modifiers'
import type {View} from 'effect/ui'

import {chartInk} from './drawing.ts'
import type {ExpoUi} from './expo-ui.ts'
import type {Modifier, SwiftUIPropsEncoded} from './host.ts'
import {MirrorChart} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'
import {placeRange} from './range.ts'
import type {RangeOptions} from './range.ts'
import {searchable} from './search-binding.ts'
import type {SearchOptions} from './search-binding.ts'
import type {SwiftUIViewsEncoded} from './view-props.ts'

import type {Press} from '#src/shared/model.ts'

export type Content<M> = Native.NoTextInput<M>
export type Leaf<M> = Exclude<Content<M>, readonly unknown[]>
export type ButtonElement<M> = Native.ViewElement<
	M,
	never,
	Record<string, unknown>,
	string,
	SwiftUIPropsEncoded<SwiftUIViewsEncoded['Button']>
>

const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

// A cell that is not drawn: false is no child at all. Named, so a cell is one type rather than a choice the schemas own.
export type NotDrawn = false

// A section's element, for a cell that is one only sometimes and no child at all otherwise.
export type SectionElement<M> = Native.Element<
	M,
	never,
	Record<string, unknown>,
	string,
	Native.ViewStyle,
	SwiftUIPropsEncoded<SwiftUIViewsEncoded['Section']>
>

// A grouped list's section: an optional header over its rows.
export function section<M>(ui: ExpoUi, key: string, title: string, rows: Content<M>) {
	return ui
		.Section<M>()
		.key(key)
		.prop('title', title === '' ? undefined : title)
		.children(ui.Slot<M>().prop('name', 'content').children(rows))
}

// A system row: its mark, its name in the colour of its state, a line under the name when it needs one, at most one number and at most one action. It is the system's labelled content, so the number sits trailing in the secondary colour and stays on one line; a long name truncates with an ellipsis unless `wrap` asks for multiple lines. Every row's divider starts at the row content's leading edge, as in Settings.
export function row<M>(
	ui: ExpoUi,
	options: {
		readonly action?: Leaf<M> | undefined
		readonly color?: string | undefined
		readonly id: string
		readonly mark?: Leaf<M> | undefined
		readonly mono?: boolean | undefined
		readonly name: string
		// A quiet line under the name, such as a train number or last active time.
		readonly subtitle?: string | undefined
		readonly value?: string | undefined
		// Allow multi-line wrapping for rows whose full sentence matters, such as log messages.
		readonly wrap?: boolean | undefined
	}
) {
	const value =
		options.value === undefined || options.value === ''
			? undefined
			: ui
					.Text<M>()
					.prop('text', options.value)
					.prop('modifiers', [monospacedDigit(), lineLimit(1), {$type: 'fixedSize', horizontal: true}])
	// The number and the action share the row's trailing edge; one never sits under the other.
	const content =
		value !== undefined && options.action !== undefined
			? ui.Stack<M>().prop('spacing', 8).children(value, options.action)
			: [value, options.action]
	return ui
		.Labeled<M>()
		.key(options.id)
		.prop('modifiers', [
			{$type: 'tag', tag: options.id},
			{$type: 'contentShape', shape: 'rectangle'},
			// Every row's divider starts at the row content's leading edge, as in Settings: under its mark, never past it, however the name wraps.
			{$type: 'alignmentGuide', guide: 'listRowSeparatorLeading', value: 0}
		])
		.children(
			ui
				.Slot<M>()
				.prop('name', 'label')
				.children(
					ui
						.Stack<M>()
						.prop('spacing', 12)
						.children(
							options.mark,
							ui
								.Column<M>()
								.prop('alignment', 'leading')
								.prop('spacing', 1)
								.children(
									ui
										.Text<M>()
										.prop('text', options.name)
										.prop('modifiers', [
											font({design: options.mono === true ? 'monospaced' : 'default', textStyle: 'body'}),
											...(options.wrap === true ? Array.empty<Modifier>() : [lineLimit(1)]),
											...(options.color === undefined ? Array.empty<Modifier>() : [foregroundStyle(options.color)])
										]),
									options.subtitle === undefined || options.subtitle === ''
										? undefined
										: ui
												.Text<M>()
												.prop('text', options.subtitle)
												.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)])
								)
						)
				),
			ui.Slot<M>().prop('name', 'content').children(content)
		)
}

// A row's one action, iOS 26's prominent Liquid Glass pill in the app's hue, such as Sign In.
export function rowAction<M>(
	ui: ExpoUi,
	options: {readonly disabled: boolean; readonly hue: string; readonly label: string},
	press: (el: ButtonElement<M>) => Leaf<M>
) {
	return press(
		ui
			.Button<M>()
			.prop('label', options.label)
			.prop('modifiers', [
				{$type: 'disabled', disabled: options.disabled},
				buttonStyle('glassProminent'),
				{$type: 'buttonBorderShape', shape: 'capsule'},
				{$type: 'controlSize', size: 'small'},
				tint(options.hue),
				{$type: 'fixedSize', horizontal: true}
			])
	)
}

// A row that opens something outside the list, such as a note's post: the whole row is the system's button, its name in the label colour.
export function linkRow<M>(ui: ExpoUi, options: Parameters<typeof row<M>>[1], open: (el: ButtonElement<M>) => Leaf<M>) {
	return open(
		ui
			.Button<M>()
			.key(options.id)
			.prop('modifiers', [
				foregroundStyle({style: 'primary', type: 'hierarchical'}),
				{$type: 'alignmentGuide', guide: 'listRowSeparatorLeading', value: 0}
			])
			// The row opens, never selects: it carries no selection tag.
			.children(row(ui, options).prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}]))
	)
}

// The range is one of the screen's actions, so it sits in the column's toolbar, never in the list: the column reads it and draws the app's menu where the Duo puts the detail's buttons. The list leaves no row where it once drew the picker.
export function rangeRow(_ui: ExpoUi, options: RangeOptions): false {
	placeRange(options)
	return false
}

// Collapse stacked parts within each slot into one bar of one tint, so semi-transparent parts never double-blend into bands.
function painted(drawn: readonly MirrorOptions['up'][number][], color: string) {
	return pipe(
		drawn,
		Array.filter(bar => bar.y > 0),
		Array.groupBy(bar => `${bar.x}`),
		Record.values,
		Array.map(slot => {
			const head = Array.headNonEmpty(slot)
			return {
				color,
				opacity: Array.reduce(slot, head.opacity, (best, bar) => Number.max(best, bar.opacity)),
				value: Number.sumAll(Array.map(slot, bar => bar.value)),
				x: head.x,
				y: Number.sumAll(Array.map(slot, bar => bar.y))
			}
		}),
		Array.sort(Order.mapInput(Order.Number, (bar: {readonly x: number}) => bar.x))
	)
}

// The one chart over the range, under its total when it has one, such as `7.1M tokens`. Upward bars carry the app's tint and downward bars the error colour; a range with fewer than three bars is no chart at all.
export function chartCell<M>(
	ui: ExpoUi,
	options: {
		readonly chart: MirrorOptions
		readonly detail?: {readonly color: string; readonly text: string} | undefined
		readonly height?: number
		readonly pick: View.Part<string, [event: string]>
		readonly total: Option.Option<{readonly unit: string; readonly value: string}>
	}
): NotDrawn | SectionElement<M> {
	if (
		Array.dedupe(Array.flatMap([...options.chart.up, ...options.chart.down], bar => (bar.y > 0 ? [bar.x] : [])))
			.length < 3
	) {
		return false
	}
	return section<M>(
		ui,
		'chart',
		'',
		ui
			.Column<M>()
			.key('chart')
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.children(
				...Option.toArray(
					Option.map(options.total, total =>
						ui
							.Stack<M>()
							.prop('spacing', 4)
							.children(
								ui
									.Text<M>()
									.prop('text', total.value)
									.prop('modifiers', [font({textStyle: 'headline'}), monospacedDigit()]),
								ui
									.Text<M>()
									.prop('text', total.unit)
									.prop('modifiers', [font({textStyle: 'body'}), SECONDARY]),
								options.detail !== undefined &&
									ui
										.Text<M>()
										.prop('text', `· ${options.detail.text}`)
										.prop('modifiers', [
											font({textStyle: 'subheadline'}),
											monospacedDigit(),
											foregroundStyle(options.detail.color)
										])
							)
					)
				),
				ui
					.Column<M>()
					// The axis labels stop growing where they would overlap.
					.prop('modifiers', [frame({height: options.height ?? 150}), dynamicTypeSize({max: 'xxxLarge'})])
					.children(
						MirrorChart<M>(
							{
								...options.chart,
								down: painted(options.chart.down, chartInk.error),
								up: painted(options.chart.up, chartInk.current),
								whole: true
							},
							options.pick
						)
					)
			)
	)
}

// The grouped list a column scrolls, in the inset style of Settings; `selection` names the row whose detail is shown.
export function list<M>(
	ui: ExpoUi,
	options: {
		readonly key: string
		readonly rows: Content<M>
		readonly search?: SearchOptions<M> | undefined
		readonly selection?: {readonly id: Option.Option<string>; readonly select: Press} | undefined
	}
) {
	const base = ui
		.List<M>()
		.key(options.key)
		.prop('modifiers', [listStyle('insetGrouped'), scrollEdgeEffectStyle('soft', 'vertical')])
	const selected = Option.match(Option.fromUndefinedOr(options.selection), {
		onNone: () => base,
		onSome: selection => selection.select(base.prop('selection', Option.toArray(selection.id)), 'selectionChange')
	})
	return Option.match(Option.fromUndefinedOr(options.search), {
		onNone: () => selected.children(options.rows),
		onSome: search => searchable(selected, search, options.rows)
	})
}
