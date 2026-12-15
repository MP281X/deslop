import type {Native} from '@effect/ui-native'

import {Number, String, Array, Function, Option, Predicate, Schema, Struct} from 'effect'

import type {View} from 'effect/ui'
import {PlatformColor} from 'react-native'

import {figureColumn, figureValue} from './figures.ts'
import type {FigureOptions} from './figures.ts'
import {MirrorChart} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'
import {LIST_SURFACE, Modifier, SECONDARY} from './modifiers.ts'
import {searchable} from './search-binding.ts'
import type {SearchOptions} from './search-binding.ts'
import {neutralTint, packageView} from './swift-ui.ts'
import type {RowAlignment, SwiftUI, SwiftUIViewEncoded} from './swift-ui.ts'
import type {Theme} from './theme.ts'

import {STATE_SYMBOLS} from '#src/shared/model.ts'
import type {Press, SFSymbol} from '#src/shared/model.ts'
import {drawsChart} from '#src/shared/slots.ts'
import {iphonePalettes, stateTone, type State, type Scheme, type Tone} from '#src/shared/tokens.ts'

const OPENS_SYMBOL = {inside: 'chevron.forward', outside: 'arrow.up.right'} as const satisfies Record<Opens, SFSymbol>

export const CHART_HEIGHT = 110

// The gap between a row's mark and its text, as Settings draws it.
export const MARK_GAP = 12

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
					header.prop('modifiers', [SECONDARY]).children(
						ui.Text<M>().prop('text', title),
						!theme.large && ui.Spacer<M>(),
						ui
							.Text<M>()
							.prop('text', unit)
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')})])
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
		.children(
			!String.isEmpty(title) &&
				ui
					.Slot<M>()
					.prop('name', 'header')
					.children(ui.Text<M>().prop('text', title).prop('modifiers', [SECONDARY])),
			ui.Slot<M>().prop('name', 'content').children(rows)
		)
}

function rowText<M>(ui: SwiftUI, options: Parameters<typeof row<M>>[2], lines: readonly Modifier[]) {
	const textLines = options.wrap === true ? Array.empty<Modifier>() : lines
	const quiet = Predicate.isUndefined(options.subtitleColor)
		? SECONDARY
		: Modifier.cases.foregroundStyle.make({style: options.subtitleColor})
	return (
		ui
			.Column<M>()
			.prop('alignment', 'leading')
			.prop('spacing', 2)
			// VoiceOver reads the name and its line as one, before the row's action, as Settings does.
			.prop('modifiers', [
				Modifier.cases.accessibilityElement.make({children: 'combine'}),
				...(Predicate.isUndefined(options.label)
					? []
					: [Modifier.cases.accessibilityLabel.make({label: options.label})])
			])
			.children(
				ui
					.Text<M>()
					.prop('text', options.name)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some(options.headline === true ? 'headline' : 'body')}),
						...(!Array.isReadonlyArrayEmpty(lines) && options.wrap !== true
							? [Modifier.cases.lineLimit.make({limit: options.nameLines ?? 1})]
							: []),
						...(Predicate.isUndefined(options.color)
							? Array.empty<Modifier>()
							: [Modifier.cases.foregroundStyle.make({style: options.color})])
					]),
				Predicate.isUndefined(options.subtitle) || String.isEmpty(options.subtitle)
					? undefined
					: ui
							.Text<M>()
							// Expo composes nested Text into a single SwiftUI value. Refresh it when a run changes ink.
							.key(options.subtitleColor ?? 'secondary')
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), ...textLines])
							.children(
								ui.Text<M>().prop('text', options.subtitle).prop('modifiers', [quiet]),
								Predicate.isNotUndefined(options.subtitleDetail) &&
									ui.Text<M>().prop('text', options.subtitleDetail).prop('modifiers', [SECONDARY])
							),
				options.figures
			)
	)
}

// A row in Swift: the system's labelled content, or its value under its name in a column narrower than the folded screen.
const paneRow = packageView<{readonly acting: boolean; readonly gap: number; readonly marked: boolean}>(
	'PaneRowView',
	{}
)

// A system row: its mark, its name in the colour of its state, a line under the name when it needs one, at most one number and at most one action. It is the system's labelled content, so the number sits trailing in the secondary colour and can move below a long label. Names and subtitles keep one line, so comparable rows keep one height, and end in an ellipsis; accessibility sizes and `wrap` keep the whole text. Every row's divider starts at its text, after the mark, as in Settings.
export function row<M>(
	ui: SwiftUI,
	theme: Theme,
	options: {
		readonly action?: Leaf<M> | undefined
		readonly color?: string | undefined
		// Figures on their own line under the name, such as a service's readings in a column too narrow to set them beside it.
		readonly figures?: Leaf<M> | undefined
		readonly headline?: boolean
		readonly id: string
		readonly label?: string
		readonly mark?: Leaf<M> | undefined
		readonly name: string
		readonly nameLines?: number
		// An action on this row is in flight: the row waits in place, dimmed, a spinner in its trailing place, until the write lands or fails; every other row stays usable.
		readonly pending?: boolean | undefined
		// A quiet line under the name, such as a train number or last active time.
		readonly subtitle?: string | undefined
		// The line under the name in the colour of what it reports, such as why a key was refused in the error colour; the name keeps its own.
		readonly subtitleColor?: string | undefined
		// Detail following the status uses secondary ink even when the status is coloured.
		readonly subtitleDetail?: string | undefined
		readonly value?: string | undefined
		// Allow multi-line wrapping for rows whose full sentence matters, such as log messages.
		readonly wrap?: boolean | undefined
	}
) {
	// At accessibility sizes two lines can cut off even the first word. Stack the mark and action so text can take the full width.
	const lines = theme.large ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit: 1})]
	const pending = options.pending === true
	const value =
		pending || Predicate.isUndefined(options.value) || String.isEmpty(options.value)
			? undefined
			: ui
					.Text<M>()
					.prop('text', options.value)
					.prop('modifiers', [SECONDARY, Modifier.cases.monospacedDigit.make({}), ...lines])
	// An action keeps its own width, so a narrow column shortens the name rather than wrapping a button's word.
	const sized =
		Predicate.isUndefined(options.action) || options.action === false
			? undefined
			: ui
					.Stack<M>()
					.prop('modifiers', [Modifier.cases.fixedSize.make({horizontal: true})])
					.children(options.action)
	const action = pending ? ui.Progress<M>().key('pending') : sized
	const modifiers = [
		Modifier.cases.rowAnchor.make({key: options.id}),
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
	// An action stays trailing while the name keeps half the row, as a disclosure or ring always does; a column too narrow for both sets a wide one, such as Deny and Approve, under the name.
	if (Predicate.isNotUndefined(action) && Predicate.isUndefined(value)) {
		return paneRow<M>()
			.key(options.id)
			.prop('modifiers', modifiers)
			.prop('acting', true)
			.prop('gap', MARK_GAP)
			.prop('marked', Predicate.isNotUndefined(options.mark) && options.mark !== false)
			.children(options.mark, text, action)
	}
	// Beside a detail the value moves under the name, so the name keeps the width it has folded.
	return paneRow<M>()
		.key(options.id)
		.prop('modifiers', modifiers)
		.prop('gap', MARK_GAP)
		.prop('marked', Predicate.isNotUndefined(options.mark) && options.mark !== false)
		.children(
			options.mark,
			text,
			Predicate.isUndefined(action) ? value : ui.Stack<M>().prop('spacing', 8).children(value, action)
		)
}

// A row that says something and opens nothing, such as a span's attribute or a log line: it carries no selection tag, so a tap in a list that selects leaves the selection where it was.
export function fact<M>(ui: SwiftUI, theme: Theme, options: Omit<Parameters<typeof row<M>>[2], 'pending'>) {
	return row<M>(ui, theme, options).prop('modifiers', [Modifier.cases.rowAnchor.make({key: options.id})])
}

// A row's one action, iOS 26's prominent Liquid Glass pill in the label colour, such as Sign In: the one control the row asks for.
// The one action a row or a question leads with: a filled capsule in the neutral tint, its word in the background's ink, so it reads with or without transparency.
export const PROMINENT_ACTION = [
	Modifier.cases.foregroundStyle.make({style: PlatformColor('systemBackground')}),
	Modifier.cases.buttonStyle.make({style: 'glassProminent'}),
	Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
	neutralTint
]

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
				...PROMINENT_ACTION,
				Modifier.cases.controlSize.make({size: 'small'}),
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
			.prop('modifiers', [
				Modifier.cases.rowAnchor.make({key: options.id}),
				Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}})
			])
			// The row opens, never selects: it carries no selection tag.
			.children(
				row(ui, theme, {...options, action: opensMark<M>(ui, options.opens)}).prop('modifiers', [
					Modifier.cases.contentShape.make({shape: 'rectangle'})
				])
			)
	)
}

// A chart and its reading. The column toolbar owns the time range.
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
		readonly key?: string
		readonly pick: View.Part<string, []>
		readonly total: Option.Option<{readonly unit: string; readonly value: string}>
	}
): NotDrawn | SectionElement<M> {
	const drawn = Predicate.isUndefined(options.chart) || drawsChart(options.chart)
	const accessible = theme.large
	if (!drawn && Option.isNone(options.total)) return false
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
	return section<M>(
		ui,
		options.key ?? 'chart',
		'',
		ui
			.Column<M>()
			.key('chart')
			.prop('alignment', 'leading')
			.prop('spacing', 12)
			.children(
				Option.getOrUndefined(figure),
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

// A disclosure group's element, for a screen that keeps whether the group is open in its own state.
export type DisclosureElement<M> = Native.ViewElement<
	M,
	never,
	Record<string, unknown>,
	string,
	SwiftUIViewEncoded<'Disclosure'>
>

// A group that folds, as the system's disclosure group: its mark and name, then its count or the one thing worth knowing about it in the secondary colour, over its rows. It opens first when `open`; a tap opens or closes it in place, and `toggle` hears it as `isExpandedChange` when the screen keeps the state, so the group stays open through a fold.
export function disclosure<M>(
	ui: SwiftUI,
	options: {
		readonly key: string
		readonly mark?: Leaf<M> | undefined
		readonly open: boolean
		readonly rows: Content<M>
		readonly title: string
		readonly value: string
	},
	toggle: (el: DisclosureElement<M>) => Leaf<M> = Function.identity
) {
	return toggle(
		ui
			.Disclosure<M>()
			.key(options.key)
			.prop('isExpanded', options.open)
			.prop('modifiers', [Modifier.cases.rowAnchor.make({key: options.key})])
			.children(
				ui
					.Slot<M>()
					.prop('name', 'label')
					// The same row as `row`, so in a narrow column the value moves under the name instead of breaking it.
					.children(
						paneRow<M>()
							.prop('gap', MARK_GAP)
							.prop('marked', Predicate.isNotUndefined(options.mark) && options.mark !== false)
							.children(
								options.mark,
								ui.Text<M>().prop('text', options.title),
								ui
									.Text<M>()
									.prop('text', options.value)
									.prop('modifiers', [SECONDARY, Modifier.cases.monospacedDigit.make({})])
							)
					),
				options.rows
			)
	)
}

// The grouped list a column scrolls, in the inset style of Settings; `selection` names the row whose detail is shown, or the rows, such as a run and the span under it. A tap selects its row alone.
export function list<M>(
	ui: SwiftUI,
	options: {
		readonly key: string
		readonly meterRows?: boolean
		readonly rows: Content<M>
		readonly search?: SearchOptions<M> | undefined
		readonly selection?: {readonly id: Option.Option<string> | readonly string[]; readonly select: Press} | undefined
	}
) {
	const surface = options.meterRows === true ? [...LIST_SURFACE, Modifier.cases.meterRows.make({})] : LIST_SURFACE
	const base = ui.List<M>().key(options.key).prop('modifiers', surface)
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

export function stateMark<M>(ui: SwiftUI, scheme: Scheme, state: State, label: string) {
	return ui
		.Image<M>()
		.prop('systemName', STATE_SYMBOLS[state])
		.prop('modifiers', [
			Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme][stateTone(state)]}),
			Modifier.cases.accessibilityLabel.make({label})
		])
}

// A state with its word, read once by VoiceOver.
export function stateLabel<M>(ui: SwiftUI, scheme: Scheme, state: State, label: string) {
	return ui
		.Stack<M>()
		.prop('spacing', 4)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
			Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme][stateTone(state)]}),
			Modifier.cases.fixedSize.make({horizontal: true})
		])
		.children(
			ui
				.Image<M>()
				.prop('systemName', STATE_SYMBOLS[state])
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('caption2')}),
					Modifier.cases.accessibilityHidden.make({hidden: true})
				]),
			ui.Text<M>().prop('text', label)
		)
}

const ring = packageView<{label: string; size: number; tint: string; value: number}>('MeterRingView', {})

export function meter<M>(
	ui: SwiftUI,
	scheme: Scheme,
	fraction: number,
	options: {readonly label: string; readonly ring?: number; readonly tone?: Tone}
) {
	const tint = iphonePalettes[scheme][options.tone ?? 'ink2']
	const value = Number.clamp(fraction, {maximum: 1, minimum: 0})
	if (Predicate.isNotUndefined(options.ring)) {
		return ring<M>().prop('label', options.label).prop('size', options.ring).prop('tint', tint).prop('value', value)
	}
	return ui
		.Progress<M>()
		.prop('value', value)
		.prop('modifiers', [
			Modifier.cases.tint.make({tint}),
			Modifier.cases.accessibilityLabel.make({label: options.label})
		])
}

// A column in a list of comparable quantities. The number gives the exact value and the bar shares its scale with the other rows.
export function readingBar<M>(
	ui: SwiftUI,
	scheme: Scheme,
	options: {
		readonly fraction: number
		readonly tint?: string
		readonly tone?: Tone
		readonly value: string
		readonly width: number
	}
) {
	return ui
		.Column<M>()
		.prop('alignment', 'trailing')
		.prop('spacing', 4)
		.prop('modifiers', [Modifier.cases.frame.make({width: Option.some(options.width)})])
		.children(
			ui
				.Text<M>()
				.prop('text', options.value)
				.prop('modifiers', [
					Modifier.cases.monospacedDigit.make({}),
					Modifier.cases.lineLimit.make({limit: 1}),
					Modifier.cases.minimumScaleFactor.make({factor: 0.75}),
					Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme][options.tone ?? 'ink2']})
				]),
			ui
				.Progress<M>()
				.prop('value', Number.clamp(options.fraction, {maximum: 1, minimum: 0}))
				.prop('modifiers', [
					Modifier.cases.tint.make({tint: options.tint ?? iphonePalettes[scheme][options.tone ?? 'ink2']}),
					Modifier.cases.accessibilityHidden.make({hidden: true})
				])
		)
}

// A timeline with gaps. Its rows carry the same times and states for VoiceOver.
export const segmentedMeter = packageView<{
	readonly segments: readonly {
		readonly end: number
		readonly start: number
		readonly tint: string
		readonly value: number
	}[]
}>('SegmentedMeterView', {})
