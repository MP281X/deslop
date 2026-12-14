import type {Native} from '@effect/ui-native'

import {String, Array, Option, Predicate, Schema, Struct} from 'effect'

import type {View} from 'effect/ui'

import {figureColumn, figureValue} from './figures.ts'
import type {FigureOptions} from './figures.ts'
import {MirrorChart} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'
import {LIST_SURFACE, Modifier, SECONDARY} from './modifiers.ts'
import {rangeMenu} from './range.ts'
import type {RangeOptions} from './range.ts'
import {searchable} from './search-binding.ts'
import type {SearchOptions} from './search-binding.ts'
import {neutralTint} from './swift-ui.ts'
import type {RowAlignment, SwiftUI, SwiftUIViewEncoded} from './swift-ui.ts'
import type {Theme} from './theme.ts'

import type {Press, SFSymbol} from '#src/shared/model.ts'
import {drawsChart} from '#src/shared/slots.ts'

const OPENS_SYMBOL = {inside: 'chevron.forward', outside: 'arrow.up.right'} as const satisfies Record<Opens, SFSymbol>

export const CHART_HEIGHT = 110

// The trailing mark of a row that opens something, which VoiceOver skips: the row's name already says where it goes.
export function opensMark<M>(ui: SwiftUI, opens: Opens) {
	return ui
		.Image<M>()
		.prop('systemName', OPENS_SYMBOL[opens])
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
			Modifier.cases.foregroundStyle.make({style: {hierarchical: 'tertiary'}}),
			Modifier.cases.accessibilityHidden.make({hidden: true})
		])
}

// What a tapped link row opens, which its trailing mark says: a page in this app, as the system's chevron, or one outside it, a site or a document, as the system's ↗.
export type Opens = typeof Opens.Type
export const Opens = Schema.Literals(['inside', 'outside'])

export type Content<M> = Native.NoTextInput<M>
export type Leaf<M> = Exclude<Content<M>, readonly unknown[]>
export type ButtonElement<M> = Native.ViewElement<
	M,
	never,
	Record<string, unknown>,
	string,
	SwiftUIViewEncoded<'Button'>
>

// A cell that is not drawn: false is no child at all. Named, so a cell is one type rather than a choice the schemas own.
export type NotDrawn = false

// A section's element, for a cell that is one only sometimes and no child at all otherwise.
export type SectionElement<M> = Native.Element<
	M,
	never,
	Record<string, unknown>,
	string,
	Native.ViewStyle,
	SwiftUIViewEncoded<'Section'>
>

// A numeric column moves below the label when rows stack at accessibility sizes.
export function countedSection<M>(
	ui: SwiftUI,
	theme: Theme,
	key: string,
	title: string,
	unit: string,
	rows: Content<M>
) {
	const header = theme.large
		? ui.Column<M>().prop('alignment', 'leading')
		: ui.Stack<M>().prop('alignment', 'firstTextBaseline')
	return ui
		.Section<M>()
		.key(key)
		.children(
			ui
				.Slot<M>()
				.prop('name', 'header')
				.children(
					header.children(
						ui.Text<M>().prop('text', title),
						!theme.large && ui.Spacer<M>(),
						ui
							.Text<M>()
							.prop('text', unit)
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY])
					)
				),
			ui.Slot<M>().prop('name', 'content').children(rows)
		)
}

// A grouped list's section: an optional header over its rows.
export function section<M>(ui: SwiftUI, key: string, title: string, rows: Content<M>) {
	return ui
		.Section<M>()
		.key(key)
		.prop('title', String.isEmpty(title) ? undefined : title)
		.children(ui.Slot<M>().prop('name', 'content').children(rows))
}

function rowText<M>(ui: SwiftUI, options: Parameters<typeof row<M>>[2], lines: readonly Modifier[]) {
	const quiet = Predicate.isUndefined(options.subtitleColor)
		? SECONDARY
		: Modifier.cases.foregroundStyle.make({style: options.subtitleColor})
	return ui
		.Column<M>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.children(
			ui
				.Text<M>()
				.prop('text', options.name)
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('body')}),
					...(options.wrap === true ? Array.empty<Modifier>() : lines),
					...(Predicate.isUndefined(options.color)
						? Array.empty<Modifier>()
						: [Modifier.cases.foregroundStyle.make({style: options.color})])
				]),
			Predicate.isUndefined(options.subtitle) || String.isEmpty(options.subtitle)
				? undefined
				: ui
						.Text<M>()
						.prop('text', options.subtitle)
						.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), quiet, ...lines])
		)
}

// A system row: its mark, its name in the colour of its state, a line under the name when it needs one, at most one number and at most one action. It is the system's labelled content, so the number sits trailing in the secondary colour and can move below a long label. Names and subtitles get two lines except at accessibility sizes; `wrap` keeps a whole sentence. Every row's divider starts at its text, after the mark, as in Settings.
export function row<M>(
	ui: SwiftUI,
	theme: Theme,
	options: {
		readonly action?: Leaf<M> | undefined
		readonly color?: string | undefined
		readonly id: string
		readonly mark?: Leaf<M> | undefined
		readonly name: string
		// An action on this row is in flight: the row waits in place, dimmed, a spinner in its trailing place, until the write lands or fails; every other row stays usable.
		readonly pending?: boolean | undefined
		// A quiet line under the name, such as a train number or last active time.
		readonly subtitle?: string | undefined
		// The line under the name in the colour of what it reports, such as why a key was refused in the error colour; the name keeps its own.
		readonly subtitleColor?: string | undefined
		readonly value?: string | undefined
		// Allow multi-line wrapping for rows whose full sentence matters, such as log messages.
		readonly wrap?: boolean | undefined
	}
) {
	// At accessibility sizes two lines can cut off even the first word. Stack the mark and action so text can take the full width.
	const lines = theme.large ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit: 2})]
	const pending = options.pending === true
	const value =
		pending || Predicate.isUndefined(options.value) || String.isEmpty(options.value)
			? undefined
			: ui
					.Text<M>()
					.prop('text', options.value)
					.prop('modifiers', [SECONDARY, Modifier.cases.monospacedDigit.make({}), ...lines])
	const action = pending ? ui.Progress<M>().key('pending') : options.action
	const modifiers = [
		Modifier.cases.tag.make({tag: options.id}),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		...(pending
			? [Modifier.cases.opacity.make({value: 0.45}), Modifier.cases.disabled.make({disabled: true})]
			: Array.empty<Modifier>())
	]
	const text = rowText<M>(ui, options, lines)
	if (theme.large) {
		return ui
			.Column<M>()
			.key(options.id)
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.prop('modifiers', modifiers)
			.children(options.mark, text, value, action)
	}
	const label = ui.Stack<M>().prop('spacing', 12).children(options.mark, text)
	// A disclosure or ring must stay trailing, even when LabeledContent would move it below the name.
	if (Predicate.isNotUndefined(action) && Predicate.isUndefined(value)) {
		return ui
			.Stack<M>()
			.key(options.id)
			.prop('spacing', 8)
			.prop('modifiers', modifiers)
			.children(label, ui.Spacer<M>().prop('minLength', 0), action)
	}
	return ui
		.Labeled<M>()
		.key(options.id)
		.prop('modifiers', modifiers)
		.children(
			ui.Slot<M>().prop('name', 'label').children(label),
			ui
				.Slot<M>()
				.prop('name', 'content')
				.children(Predicate.isUndefined(action) ? value : ui.Stack<M>().prop('spacing', 8).children(value, action))
		)
}

// A row that says something and opens nothing, such as a span's attribute or a log line: it carries no selection tag, so a tap in a list that selects leaves the selection where it was.
export function fact<M>(ui: SwiftUI, theme: Theme, options: Omit<Parameters<typeof row<M>>[2], 'pending'>) {
	return row<M>(ui, theme, options).prop('modifiers', [])
}

// A row's one action, iOS 26's prominent Liquid Glass pill in the label colour, such as Sign In: the one control the row asks for.
export function rowAction<M>(
	ui: SwiftUI,
	options: {readonly disabled: boolean; readonly label: string},
	press: (el: ButtonElement<M>) => Leaf<M>
) {
	return press(
		ui
			.Button<M>()
			.prop('label', options.label)
			.prop('modifiers', [
				Modifier.cases.disabled.make({disabled: options.disabled}),
				Modifier.cases.buttonStyle.make({style: 'glassProminent'}),
				Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
				Modifier.cases.controlSize.make({size: 'small'}),
				neutralTint,
				Modifier.cases.fixedSize.make({horizontal: true})
			])
	)
}

// A row that opens something on a tap, such as a service's address: the whole row is the system's button, its name in the label colour, the host or what the link reaches under it, and its trailing mark.
export function linkRow<M>(
	ui: SwiftUI,
	theme: Theme,
	options: Omit<Parameters<typeof row<M>>[2], 'action'> & {readonly opens: Opens},
	open: (el: ButtonElement<M>) => Leaf<M>
) {
	return open(
		ui
			.Button<M>()
			.key(options.id)
			.prop('modifiers', [Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}})])
			// The row opens, never selects: it carries no selection tag.
			.children(
				row(ui, theme, {...options, action: opensMark<M>(ui, options.opens)}).prop('modifiers', [
					Modifier.cases.contentShape.make({shape: 'rectangle'})
				])
			)
	)
}

// A row that folds a group, such as one app's operations: its name and how many it holds, then the system's chevron in the label colour, pointing down while the group is open. It folds and never selects; VoiceOver hears the label and whether the group is open.
export function disclosureRow<M>(
	ui: SwiftUI,
	theme: Theme,
	options: Omit<Parameters<typeof row<M>>[2], 'action'> & {readonly label: string; readonly open: boolean},
	toggle: (el: ButtonElement<M>) => Leaf<M>
) {
	return toggle(
		ui
			.Button<M>()
			.key(options.id)
			.prop('modifiers', [
				Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
				Modifier.cases.accessibilityLabel.make({label: `${options.label}, ${options.open ? 'expanded' : 'collapsed'}`})
			])
			.children(
				row(ui, theme, {
					...options,
					action: ui
						.Image<M>()
						.prop('systemName', options.open ? 'chevron.down' : 'chevron.forward')
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
							Modifier.cases.frame.make({width: Option.some(16)}),
							Modifier.cases.accessibilityHidden.make({hidden: true})
						])
				}).prop('modifiers', [Modifier.cases.contentShape.make({shape: 'rectangle'})])
			)
	)
}

// The one chart over the range, under its figure when it has one: the total large, such as `7.1M tokens`, a line under it when the chart has one more fact, and the range as a small glass pull-down at the row's trailing edge, in the chart's own column. With `figures`, the header is columns, each number over its label, the total's first with its unit as its label, such as Memory · Disk · Load. Upward bars carry the app's tint and downward bars the error colour; only a range selector without a time axis omits the plot.
export function chartCell<M>(
	ui: SwiftUI,
	theme: Theme,
	options: {
		// Omit the plot while waiting for the first sample. Reserve its real height without inventing bars.
		readonly chart?: MirrorOptions | undefined
		// A second fact under the figure, such as a problem in its colour.
		readonly detail?: {readonly color: string; readonly text: string} | undefined
		readonly figures?: readonly FigureOptions[] | undefined

		// The chart is an older read held while a new one is on its way: it stays at full strength, its figure hidden until the new range arrives.
		readonly held?: boolean | undefined
		readonly pick: View.Part<string, []>
		readonly range?: RangeOptions | undefined
		readonly total: Option.Option<{readonly unit: string; readonly value: string}>
	}
): NotDrawn | SectionElement<M> {
	const drawn = Predicate.isUndefined(options.chart) || drawsChart(options.chart)
	const accessible = theme.large
	if (!drawn && Option.isNone(options.total) && Predicate.isUndefined(options.range)) return false
	const held = Predicate.isUndefined(options.chart) || options.held === true
	function headerRow(alignment: RowAlignment) {
		return accessible ? ui.Column<M>().prop('alignment', 'leading') : ui.Stack<M>().prop('alignment', alignment)
	}
	const figureGap = accessible ? 8 : 24
	const figure = Option.map(options.total, total =>
		ui
			.Column<M>()
			.prop('alignment', 'leading')
			.prop('spacing', 2)
			.children(
				Predicate.isUndefined(options.figures)
					? headerRow('firstTextBaseline')
							.prop('spacing', 4)
							.children(
								figureValue<M>(ui, total.value, {held}),
								ui
									.Text<M>()
									.prop('text', total.unit)
									.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('body')}), SECONDARY])
							)
					: headerRow('top')
							.prop('spacing', figureGap)
							.children(
								figureColumn<M>(ui, {label: total.unit, value: total.value}, {held}),
								...Array.map(options.figures, found => figureColumn<M>(ui, found, {held: false}))
							),
				Predicate.isNotUndefined(options.detail) &&
					ui
						.Text<M>()
						.prop('text', options.detail.text)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
							Modifier.cases.monospacedDigit.make({}),
							Modifier.cases.foregroundStyle.make({style: options.detail.color}),
							...(held
								? [Modifier.cases.opacity.make({value: 0}), Modifier.cases.accessibilityHidden.make({hidden: true})]
								: Array.empty<Modifier>())
						])
			)
	)
	const range = Option.map(Option.fromUndefinedOr(options.range), found => rangeMenu<M>(ui, found))
	return section<M>(
		ui,
		'chart',
		'',
		ui
			.Column<M>()
			.key('chart')
			.prop('alignment', 'leading')
			.prop('spacing', 12)
			.children(
				(Option.isSome(figure) || Option.isSome(range)) &&
					headerRow('center')
						.key('figure')
						.prop('spacing', 12)
						.children(Option.getOrUndefined(figure), !accessible && ui.Spacer<M>(), Option.getOrUndefined(range)),
				drawn &&
					ui
						.Column<M>()
						// The axis labels stop growing where they would overlap.
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(CHART_HEIGHT)}),
							Modifier.cases.dynamicTypeSize.make({max: 'xxxLarge'})
						])
						.children(
							Predicate.isUndefined(options.chart)
								? ui.Progress<M>().prop('modifiers', [Modifier.cases.delayedProgress.make({})])
								: options.pick(
										MirrorChart<M>({
											...options.chart,
											// VoiceOver names an unnamed chart by what its figure counts, such as `tokens`.
											label: options.chart.label ?? Option.getOrUndefined(Option.map(options.total, Struct.get('unit')))
										})
									)
						)
			)
	)
}

// A group that folds, as the system's disclosure group: its name, then its count or the one thing worth knowing about it in the secondary colour, over its rows. It opens first when it holds what the screen shows and keeps whether it is open itself after that.
export function disclosure<M>(
	ui: SwiftUI,
	options: {
		readonly key: string
		readonly open: boolean
		readonly rows: Content<M>
		readonly title: string
		readonly value: string
	}
) {
	return ui
		.Disclosure<M>()
		.key(options.key)
		.prop('isExpanded', options.open)
		.children(
			ui
				.Slot<M>()
				.prop('name', 'label')
				.children(
					ui
						.Stack<M>()
						.prop('spacing', 8)
						.children(
							ui.Text<M>().prop('text', options.title),
							ui.Spacer<M>().prop('minLength', 0),
							ui
								.Text<M>()
								.prop('text', options.value)
								.prop('modifiers', [SECONDARY, Modifier.cases.monospacedDigit.make({})])
						)
				),
			options.rows
		)
}

// The grouped list a column scrolls, in the inset style of Settings; `selection` names the row whose detail is shown, or the rows, such as a run and the span under it. A tap selects its row alone.
export function list<M>(
	ui: SwiftUI,
	options: {
		readonly key: string
		readonly rows: Content<M>
		readonly search?: SearchOptions<M> | undefined
		readonly selection?: {readonly id: Option.Option<string> | readonly string[]; readonly select: Press} | undefined
	}
) {
	const base = ui.List<M>().key(options.key).prop('modifiers', LIST_SURFACE)
	const selected = Option.match(Option.fromUndefinedOr(options.selection), {
		onNone: () => base,
		onSome: selection =>
			selection.select(
				base.prop('selection', Option.isOption(selection.id) ? Option.toArray(selection.id) : selection.id),
				'selectionChange'
			)
	})
	return Option.match(Option.fromUndefinedOr(options.search), {
		onNone: () => selected.children(options.rows),
		onSome: search => searchable(selected, search, options.rows)
	})
}
