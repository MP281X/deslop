import type {Native} from '@effect/ui-native'

import {Function, Number, String, Array, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import {Modifier, SECONDARY, listSurface} from './modifiers.ts'
import {searchable} from './search-binding.ts'
import type {SearchOptions} from './search-binding.ts'
import {neutralTint, packageView} from './swift-ui.ts'
import type {SwiftUI, SwiftUIViewEncoded} from './swift-ui.ts'
import type {Theme} from './theme.ts'

import {countFormat} from '#src/shared/format.ts'
import type {Press, SFSymbol} from '#src/shared/model.ts'
import {State, iphonePalettes, type Scheme, type MeterTone} from '#src/shared/tokens.ts'
import type {Verdict} from '#src/shared/verdict.ts'

const OPENS_SYMBOL = {inside: 'chevron.forward', outside: 'arrow.up.right'} as const satisfies Record<Opens, SFSymbol>

export const CHART_HEIGHT = 110

// The gap between a row's mark and its text, as Settings draws it.
export const MARK_GAP = 12

// A row the open Duo can show beside its list before any tap. Selecting a row already selected changes nothing, so while it is only `shown`, `press` (bound to `globalEvent`) takes a tap on it as the choice: it then holds across a fold, as any other row's does. The row keeps one identity whether shown or chosen, so the tap keeps VoiceOver's focus and the selection on it.
export function shownRow<M>(
	ui: SwiftUI,
	content: Leaf<M>,
	options: {readonly id: string; readonly press: Press; readonly shown: boolean}
) {
	const group = ui.Group<M>().key(`${options.id}:row`)
	if (!options.shown) return group.children(content)
	return options.press(group.prop('modifiers', [Modifier.cases.onTapGesture.make({})]).children(content), 'globalEvent')
}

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

// A section's name: footnote semibold, as the web's 13 px group heading, in sentence case.
const HEADER = Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')})
const MONO_HEADER = Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('footnote')})

// A value, such as 184 MB or 3.4%, set in the system's mono as the web sets its figures, so columns of them align and read as data.
export const MONO_VALUE = Modifier.cases.font.make({
	design: Option.some('monospaced'),
	textStyle: Option.some('subheadline')
})
// A line of identifiers or figures under a name, such as a unit or `exit 1 · 3 restarts`, in the same mono a size down.
export const MONO_LINE = Modifier.cases.font.make({
	design: Option.some('monospaced'),
	textStyle: Option.some('footnote')
})

// The web's state mark: a small filled square in the state's ink, an outline for inactive, scaled with the text beside it. VoiceOver reads the label.
export function stateMark<M>(ui: SwiftUI, scheme: Scheme, state: State, label: string) {
	return ui
		.Image<M>()
		.prop('systemName', state === 'inactive' ? 'square' : 'square.fill')
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('caption2'), weight: Option.some('bold')}),
			Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme][state]}),
			Modifier.cases.accessibilityLabel.make({label})
		])
}

// What a chip says its state in: a state's own ink, or muted, as the web's chip without a tone, such as a listener's Listening.
export type ChipState = typeof ChipState.Type
export const ChipState = Schema.Literals([...State.literals, 'muted'])

// A named state, the web's chip: its square and word in the state's ink on a 13% tint of it, square-cornered. New is the one filled chip, its word in the canvas on the text colour with the fill as its mark. `spoken` is what VoiceOver reads when the word alone does not say what changed, such as `Changed to B12`.
export function statusChip<M>(ui: SwiftUI, scheme: Scheme, state: ChipState, label: string, spoken: string = label) {
	const filled = state === 'new'
	const tone = state === 'muted' ? 'ink2' : state
	const ink = filled ? iphonePalettes[scheme].canvas : iphonePalettes[scheme][tone]
	return ui
		.Stack<M>()
		.key(`chip:${state}`)
		.prop('spacing', 5)
		.prop('modifiers', [
			Modifier.cases.padding.make({
				bottom: Option.some(2),
				leading: Option.some(6),
				top: Option.some(2),
				trailing: Option.some(7)
			}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(3),
				shape: Option.some('roundedRectangle'),
				style: filled ? iphonePalettes[scheme].ink : `${ink}21`
			}),
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.accessibilityElement.make({children: 'ignore'}),
			Modifier.cases.accessibilityLabel.make({label: spoken})
		])
		.children(
			!filled &&
				ui
					.Image<M>()
					.prop('systemName', state === 'inactive' ? 'square' : 'square.fill')
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('caption2'), weight: Option.some('heavy')}),
						Modifier.cases.imageScale.make({scale: 'small'}),
						Modifier.cases.foregroundStyle.make({style: ink})
					]),
			ui
				.Text<M>()
				.prop('text', label)
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('medium')}),
					Modifier.cases.foregroundStyle.make({style: ink}),
					Modifier.cases.lineLimit.make({limit: 1})
				])
		)
}

// Views side by side that wrap onto as many lines as the width needs, such as a save's tags: none is cut short or scrolled sideways.
type FlowStackEncoded = {readonly lineSpacing: number; readonly spacing: number}
const flowStack = packageView<FlowStackEncoded>('FlowStackView', {})

// Chips that wrap onto more lines rather than run past the edge, with the web's 6 pt gap between them both ways.
export function chipFlow<M>(chips: readonly Leaf<M>[]) {
	return flowStack<M>()
		.prop('spacing', 6)
		.prop('lineSpacing', 6)
		.children(...chips)
}

// A tag that opens its page, as the web's tag link: its name in mono on a quiet fill, in the label colour or an app's `tint`, the whole chip a plain button, sized to its word so several share a line in `chipFlow`; a tag longer than the line ends in an ellipsis.
export function tagChip<M>(
	ui: SwiftUI,
	scheme: Scheme,
	options: {readonly label: string; readonly spoken: string; readonly tint?: string | undefined},
	press: (el: ButtonElement<M>) => Leaf<M>
) {
	return press(
		ui
			.Button<M>()
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				Modifier.cases.accessibilityLabel.make({label: options.spoken})
			])
			.children(
				ui
					.Text<M>()
					.prop('text', options.label)
					.prop('modifiers', [
						MONO_HEADER,
						Modifier.cases.foregroundStyle.make({style: options.tint ?? iphonePalettes[scheme].ink}),
						Modifier.cases.lineLimit.make({limit: 1}),
						Modifier.cases.padding.make({
							bottom: Option.some(3),
							leading: Option.some(7),
							top: Option.some(3),
							trailing: Option.some(7)
						}),
						Modifier.cases.background.make({
							cornerRadius: Option.some(4),
							shape: Option.some('roundedRectangle'),
							style: `${iphonePalettes[scheme].ink}14`
						})
					])
			)
	)
}

// A list's section: an optional header over its rows, as the web heads a group: its name in the secondary ink, and how many it holds in mono at the trailing edge.
export function section<M>(
	ui: SwiftUI,
	key: string,
	title: string,
	rows: Content<M>,
	options: {readonly count?: number | undefined} = {}
) {
	return ui
		.Section<M>()
		.key(key)
		.children(
			!String.isEmpty(title) &&
				ui
					.Slot<M>()
					.prop('name', 'header')
					.children(
						ui
							.Stack<M>()
							.prop('modifiers', [Modifier.cases.accessibilityElement.make({children: 'combine'})])
							.children(
								ui.Text<M>().prop('text', title).prop('modifiers', [HEADER, SECONDARY]),
								Predicate.isNotUndefined(options.count) && ui.Spacer<M>(),
								Predicate.isNotUndefined(options.count) &&
									ui
										.Text<M>()
										.prop('text', countFormat.format(options.count))
										.prop('modifiers', [MONO_HEADER, SECONDARY])
							)
					),
			ui.Slot<M>().prop('name', 'content').children(rows)
		)
}

// A line with the runs a search matched in the highlight ink, as the web marks them.
function matchedText<M>(ui: SwiftUI, scheme: Scheme, value: string, match: Match, base: readonly Modifier[]) {
	const highlight = Modifier.cases.foregroundStyle.make({
		style: scheme === 'dark' ? iphonePalettes.dark.highlight : iphonePalettes.light.warning
	})
	return Array.map(match(value), (run, index) =>
		ui
			.Text<M>()
			.key(`${index}:${run.match}`)
			.prop('text', run.text)
			.prop('modifiers', run.match ? [highlight] : base)
	)
}

// Expo composes nested Text into one SwiftUI value: a key that changes with the matched runs refreshes it.
function matchKey(scheme: Scheme, value: string, match: Match) {
	return `${scheme}:${pipe(
		match(value),
		Array.map(run => (run.match ? `[${run.text}]` : run.text)),
		Array.join('')
	)}`
}

// What a search matched in a row's words, run by run.
export type Match = (value: string) => readonly {readonly match: boolean; readonly text: string}[]

// A row's name: its text style, one line unless wrapping, the middle giving way for an identifier, its runs lit where a search matched.
function rowName<M>(ui: SwiftUI, theme: Theme, options: Parameters<typeof row<M>>[2], lines: readonly Modifier[]) {
	const limited = !Array.isReadonlyArrayEmpty(lines) && options.wrap !== true
	const modifiers = [
		Modifier.cases.font.make({textStyle: Option.some(options.headline === true ? 'headline' : 'body')}),
		...(limited ? [Modifier.cases.lineLimit.make({limit: options.nameLines ?? 1})] : []),
		...(options.nameMiddle === true ? [Modifier.cases.truncationMode.make({mode: 'middle'})] : []),
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(options.color), style => Modifier.cases.foregroundStyle.make({style}))
		)
	]
	return Option.match(Option.fromUndefinedOr(options.match), {
		onNone: () => ui.Text<M>().prop('text', options.name).prop('modifiers', modifiers),
		onSome: match =>
			ui
				.Text<M>()
				.key(matchKey(theme.scheme, options.name, match))
				.prop('modifiers', modifiers)
				.children(matchedText<M>(ui, theme.scheme, options.name, match, []))
	})
}

// The line under a row's name, in mono for identifiers, in the colour of what it reports, its detail after it in secondary ink.
function rowSubtitle<M>(ui: SwiftUI, theme: Theme, options: Parameters<typeof row<M>>[2], lines: readonly Modifier[]) {
	const subtitle = options.subtitle ?? ''
	if (String.isEmpty(subtitle)) return undefined
	const subtitleFont =
		options.subtitleMono === true ? MONO_LINE : Modifier.cases.font.make({textStyle: Option.some('subheadline')})
	const quiet = Predicate.isUndefined(options.subtitleColor)
		? SECONDARY
		: Modifier.cases.foregroundStyle.make({style: options.subtitleColor})
	const detail = options.subtitleDetail ?? ''
	// Expo composes nested Text into one SwiftUI value that keeps its first words: a key carrying the words refreshes it when they change, not only when their ink does.
	const runs = Option.match(Option.fromUndefinedOr(options.match), {
		onNone: () => ({
			key: `${options.subtitleColor ?? 'secondary'}:${subtitle}:${detail}`,
			text: ui.Text<M>().prop('text', subtitle).prop('modifiers', [quiet])
		}),
		onSome: match => ({
			key: `${matchKey(theme.scheme, subtitle, match)}:${detail}`,
			text: matchedText<M>(ui, theme.scheme, subtitle, match, [quiet])
		})
	})
	return ui
		.Text<M>()
		.key(runs.key)
		.prop('modifiers', [subtitleFont, ...(options.wrap === true ? [] : lines)])
		.children(runs.text, String.isNonEmpty(detail) && ui.Text<M>().prop('text', detail).prop('modifiers', [SECONDARY]))
}

// What trails a row's name: its one number in mono, and its action, its state chip, or the spinner of a write in flight.
function rowTrailing<M>(ui: SwiftUI, theme: Theme, options: Parameters<typeof row<M>>[2], lines: readonly Modifier[]) {
	const pending = options.pending === true
	const ink = Predicate.isUndefined(options.valueColor)
		? SECONDARY
		: Modifier.cases.foregroundStyle.make({style: options.valueColor})
	const figure =
		pending || Predicate.isUndefined(options.value) || String.isEmpty(options.value)
			? undefined
			: ui
					.Text<M>()
					.prop('text', options.value)
					.prop('modifiers', [MONO_VALUE, ink, ...lines])
	// A second figure under the first, trailing as it does, such as where a train's travellers sit under when it leaves; at accessibility sizes it stacks leading as the row does.
	const stack = theme.large ? 'leading' : 'trailing'
	const value =
		Predicate.isUndefined(figure) || Predicate.isUndefined(options.secondary)
			? figure
			: ui
					.Column<M>()
					.prop('alignment', stack)
					.prop('spacing', 2)
					.children(
						figure,
						ui
							.Text<M>()
							.prop('text', options.secondary)
							.prop('modifiers', [MONO_LINE, SECONDARY, ...lines])
					)
	// An action keeps its own width, so a narrow column shortens the name rather than wrapping a button's word.
	const sized =
		Predicate.isUndefined(options.action) || options.action === false
			? undefined
			: ui
					.Stack<M>()
					.prop('modifiers', [Modifier.cases.fixedSize.make({horizontal: true})])
					.children(options.action)
	const chip = Option.match(Option.fromUndefinedOr(options.chip), {
		onNone: Function.constUndefined,
		onSome: found => statusChip<M>(ui, theme.scheme, found.state, found.label)
	})

	return {action: pending ? ui.Progress<M>().key('pending') : (sized ?? chip), value}
}

const paneRow = packageView<{readonly acting: boolean; readonly gap: number; readonly marked: boolean}>(
	'PaneRowView',
	{}
)

// A system row: its mark, its name in the colour of its state, a line under the name when it needs one, at most one number and at most one action. It is the system's labelled content, so the number sits trailing in the secondary colour and can move below a long label. Names and subtitles keep one line, so comparable rows keep one height, and end in an ellipsis; accessibility sizes and `wrap` keep the whole text.
// What a tap on a row does: a list row selects, so it carries the selection tag; a fact says something and opens nothing, so it carries none; a button's label leaves its anchor to the button.
export type RowRole = typeof RowRole.Type
export const RowRole = Schema.Literals(['fact', 'label', 'select'])

export function row<M>(
	ui: SwiftUI,
	theme: Theme,
	options: {
		readonly action?: Leaf<M> | undefined
		// The state the row reports in words, as the web's chip: trailing, tinted, beside any value.
		readonly chip?: {readonly label: string; readonly state: ChipState} | undefined
		readonly color?: string | undefined
		// Figures on their own line under the name, such as a service's readings in a column too narrow to set them beside it.
		readonly figures?: Leaf<M> | undefined
		readonly headline?: boolean
		readonly id: string
		readonly label?: string
		readonly mark?: Leaf<M> | undefined
		// What a search matched in the name and the line under it, in the highlight ink.
		readonly match?: Match | undefined
		readonly name: string
		readonly nameLines?: number
		// The name is an identifier whose end tells rows apart, such as `dualos-local-…-api`: it gives way in the middle.
		readonly nameMiddle?: boolean | undefined
		// An action on this row is in flight: the row waits in place, dimmed, a spinner in its trailing place, until the write lands or fails; every other row stays usable.
		readonly pending?: boolean | undefined
		readonly role?: RowRole | undefined
		// A second figure under the value, smaller, such as a seat under a departure time.
		readonly secondary?: string | undefined
		// The tag a tap selects when it is another row's, such as the service an address reaches; the row's own id by default.
		readonly selects?: string | undefined
		// A quiet line under the name, such as a train number or last active time.
		readonly subtitle?: string | undefined
		// The line under the name in the colour of what it reports, such as why a key was refused in the error colour; the name keeps its own.
		readonly subtitleColor?: string | undefined
		// Detail following the status uses secondary ink even when the status is coloured.
		readonly subtitleDetail?: string | undefined
		// The line under the name holds identifiers or figures, set in mono as the web sets them.
		readonly subtitleMono?: boolean | undefined
		readonly value?: string | undefined
		// The value in the colour of what it reports, such as a departure that moved in the warning colour; secondary ink otherwise.
		readonly valueColor?: string | undefined
		// Allow multi-line wrapping for rows whose full sentence matters, such as log messages.
		readonly wrap?: boolean | undefined
	}
) {
	// At accessibility sizes two lines can cut off even the first word. Stack the mark and action so text can take the full width.
	const lines = theme.large ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit: 1})]
	const pending = options.pending === true
	const trailing = rowTrailing<M>(ui, theme, options, lines)
	const role = options.role ?? 'select'
	const modifiers = [
		...(role === 'label'
			? []
			: [
					Modifier.cases.rowAnchor.make({
						key: options.id,
						selects: Option.liftPredicate(options.selects ?? options.id, () => role === 'select')
					})
				]),
		...(role === 'select' ? [Modifier.cases.tag.make({tag: options.selects ?? options.id})] : []),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		// Both stay in the list whether or not a write waits: SwiftUI keeps a modifier the list drops, so a row that waited would stay dimmed. Changing their values keeps the row's identity, and with it VoiceOver's focus and the list's selection.
		Modifier.cases.opacity.make({value: pending ? 0.45 : 1}),
		Modifier.cases.disabled.make({disabled: pending})
	]
	const text = ui
		.Column<M>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		// VoiceOver reads the name and its line as one, before the row's action, as Settings does.
		.prop('modifiers', [
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			...Option.toArray(
				Option.map(Option.fromUndefinedOr(options.label), label => Modifier.cases.accessibilityLabel.make({label}))
			)
		])
		.children(rowName<M>(ui, theme, options, lines), rowSubtitle<M>(ui, theme, options, lines), options.figures)
	if (theme.large) {
		return ui
			.Column<M>()
			.key(options.id)
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.prop('modifiers', modifiers)
			.children(options.mark, text, trailing.value, trailing.action)
	}
	// An action stays trailing while the name keeps half the row, as a disclosure or ring always does; a column too narrow for both sets a wide one, such as Deny and Approve, under the name.
	if (Predicate.isNotUndefined(trailing.action) && Predicate.isUndefined(trailing.value)) {
		return paneRow<M>()
			.key(options.id)
			.prop('modifiers', modifiers)
			.prop('acting', true)
			.prop('gap', MARK_GAP)
			.prop('marked', Predicate.isNotUndefined(options.mark) && options.mark !== false)
			.children(options.mark, text, trailing.action)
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
			Predicate.isUndefined(trailing.action)
				? trailing.value
				: ui.Stack<M>().prop('spacing', 8).children(trailing.value, trailing.action)
		)
}

// A row that says something and opens nothing, such as a span's attribute or a log line: it carries no selection tag, so a tap in a list that selects leaves the selection where it was.
export function fact<M>(ui: SwiftUI, theme: Theme, options: Omit<Parameters<typeof row<M>>[2], 'pending'>) {
	return row<M>(ui, theme, {...options, role: 'fact'})
}

// A row's one action, iOS 26's prominent Liquid Glass pill in the label colour, such as Sign In: the one control the row asks for.
// The one action a row or a question leads with: a filled capsule in the neutral tint, its word in the background's ink, so it reads with or without transparency.
export const PROMINENT_ACTION = [
	Modifier.cases.foregroundStyle.make({style: PlatformColor('systemBackground')}),
	Modifier.cases.buttonStyle.make({style: 'glassProminent'}),
	Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
	neutralTint
]

// The capsule a row's action draws: filled in the neutral tint, else clear glass, its word in red for a refusal and in the label colour otherwise.
function actionLook(options: {readonly destructive?: boolean | undefined; readonly secondary?: boolean | undefined}) {
	if (options.destructive !== true && options.secondary !== true) return PROMINENT_ACTION
	return [
		Modifier.cases.buttonStyle.make({style: 'glass'}),
		Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
		Modifier.cases.foregroundStyle.make({
			style: options.destructive === true ? PlatformColor('systemRed') : {hierarchical: 'primary'}
		}),
		neutralTint
	]
}

export function rowAction<M>(
	ui: SwiftUI,
	options: {
		// The answer that refuses, such as Deny beside Approve: the clear glass capsule, its symbol and word in red.
		readonly destructive?: boolean | undefined
		readonly disabled: boolean
		readonly label: string
		// The quieter of two actions side by side, such as Hide beside a chart: the same capsule in clear glass, its word in the label colour.
		readonly secondary?: boolean | undefined
		// A full label for VoiceOver when the word alone does not say whom it acts on, such as `Approve @nora`.
		readonly spoken?: string | undefined
		// The SF Symbol drawn before the word, such as `checkmark` for Approve.
		readonly symbol: SFSymbol
	},
	press: (el: ButtonElement<M>) => Leaf<M>
) {
	// The symbol and word drawn as the label itself: the system's label for a title and image lays out by its context, and inside a row it stood the image alone in a capsule the row's height.
	return press(
		ui
			.Button<M>()
			.prop('modifiers', [
				Modifier.cases.disabled.make({disabled: options.disabled}),
				...actionLook(options),
				Modifier.cases.accessibilityLabel.make({label: options.spoken ?? options.label}),
				Modifier.cases.controlSize.make({size: 'small'}),
				Modifier.cases.fixedSize.make({horizontal: true, vertical: Option.some(true)})
			])
			.children(
				ui
					.Stack<M>()
					.prop('spacing', 4)
					.children(
						ui.Image<M>().prop('systemName', options.symbol),
						ui
							.Text<M>()
							.prop('text', options.label)
							.prop('modifiers', [Modifier.cases.lineLimit.make({limit: 1})])
					)
			)
	)
}

// The button a whole row is: anchored where the list scrolls back to it, in the label colour, and, while its row waits dimmed with its spinner, taking no second tap.
function rowButton<M>(
	ui: SwiftUI,
	options: {readonly id: string; readonly pending?: boolean | undefined},
	modifiers: readonly Modifier[]
) {
	return ui
		.Button<M>()
		.key(options.id)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: options.id}),
			Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
			Modifier.cases.disabled.make({disabled: options.pending === true}),
			...modifiers
		])
}

// A row that opens something on a tap, such as a service's address: the whole row is the system's button, its name in the label colour, the host or what the link reaches under it, and its trailing mark.
export function linkRow<M>(
	ui: SwiftUI,
	theme: Theme,
	options: Omit<Parameters<typeof row<M>>[2], 'action'> & {readonly opens: Opens},
	open: (el: ButtonElement<M>) => Leaf<M>
) {
	return open(
		rowButton<M>(ui, options, [])
			// The row opens, never selects: it carries no selection tag.
			// Its state chip stays beside the mark that says where it opens.
			.children(
				row(ui, theme, {
					...options,
					action: Option.match(Option.fromUndefinedOr(options.chip), {
						onNone: () => opensMark<M>(ui, options.opens),
						onSome: found =>
							ui
								.Stack<M>()
								.prop('spacing', 8)
								.children(statusChip<M>(ui, theme.scheme, found.state, found.label), opensMark<M>(ui, options.opens))
					}),
					role: 'label'
				})
			)
	)
}

// A row's own disclosure when a tap on the row opens something else, such as a service's processes under it while the row opens its detail: one chevron in the secondary ink that turns down while it shows what it holds under the row and back when a second tap hides it, as the web's does. Its 44 pt target is its own, so the rest of the row still selects; VoiceOver reads the label.
export function disclosure<M>(
	ui: SwiftUI,
	options: {readonly expanded: boolean; readonly label: string},
	toggle: (el: ButtonElement<M>) => Leaf<M>
) {
	return toggle(
		ui
			.Button<M>()
			.prop('label', options.label)
			.prop('systemImage', 'chevron.right')
			.prop('modifiers', [
				Modifier.cases.rotationEffect.make({angle: options.expanded ? 90 : 0}),
				Modifier.cases.animation.make({animatedValue: options.expanded, animation: {type: 'snappy'}}),
				Modifier.cases.labelStyle.make({style: 'iconOnly'}),
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
				SECONDARY,
				Modifier.cases.frame.make({height: Option.some(44), width: Option.some(44)}),
				Modifier.cases.contentShape.make({shape: 'rectangle'})
			])
	)
}

// The one disclosure chevron, in the secondary ink: right while shut, turned down while what it holds shows, as the web's does. `modifiers` follow its own, such as hiding it from VoiceOver beside words that say it.
export function turningChevron<M>(
	ui: SwiftUI,
	options: {readonly expanded: boolean; readonly modifiers?: readonly Modifier[]}
) {
	return ui
		.Image<M>()
		.prop('systemName', 'chevron.right')
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
			SECONDARY,
			Modifier.cases.rotationEffect.make({angle: options.expanded ? 90 : 0}),
			Modifier.cases.animation.make({animatedValue: options.expanded, animation: {type: 'snappy'}}),
			...(options.modifiers ?? [])
		])
}

// A row that opens what it holds in place under it, such as a session's last day: the whole row is the button, a second tap shuts it, and its chevron turns down while it is open, as the web's does. Under it the caller sets what it holds.
export function foldRow<M>(
	ui: SwiftUI,
	theme: Theme,
	options: Omit<Parameters<typeof row<M>>[2], 'action'> & {
		readonly expanded: boolean
		readonly toggle: (el: ButtonElement<M>) => Leaf<M>
	}
) {
	return options.toggle(
		rowButton<M>(ui, options, [
			Modifier.cases.accessibilityLabel.make({
				label: `${options.label ?? options.name}, ${options.expanded ? 'Collapse' : 'Expand'}`
			})
		]).children(
			row<M>(ui, theme, {
				...Struct.omit(options, ['expanded', 'toggle']),
				action: turningChevron<M>(ui, {expanded: options.expanded}),
				id: `${options.id}:row`,
				role: 'label'
			})
		)
	)
}

// The row a home leads with, always in its place so nothing under it moves: `Everything ok` with its check, opening nothing, or how many need a look, their names on its line, a tap opening them under it and a second closing them, its chevron turning as the web's does.
export function verdictRow<M>(
	ui: SwiftUI,
	theme: Theme,
	options: {
		readonly expanded: boolean
		// Rows answered on this page, kept under the verdict until it is left even once it says Everything ok.
		readonly kept?: boolean
		readonly toggle: (el: ButtonElement<M>) => Leaf<M>
		readonly verdict: Verdict
	}
) {
	const mark = ui
		.Image<M>()
		.prop('systemName', options.verdict.ok ? 'checkmark.circle' : 'exclamationmark.triangle')
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('body')}),
			options.verdict.ok
				? SECONDARY
				: Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].warning})
		])
	if (options.verdict.ok && options.kept !== true) {
		return row<M>(ui, theme, {id: 'verdict', mark, name: options.verdict.title, role: 'fact'})
	}
	return foldRow<M>(ui, theme, {
		expanded: options.expanded,
		id: 'verdict',
		label: pipe([options.verdict.title, options.verdict.line], Array.filter(String.isNonEmpty), Array.join(', ')),
		mark,
		name: options.verdict.title,
		subtitle: options.verdict.line,
		toggle: options.toggle
	})
}

// The list a column scrolls, plain and edge to edge as the web's rows, or `grouped` in Apple's inset groups on the black canvas; `selection` names the row whose detail is shown, or the rows, such as a run and the span under it. A tap selects its row alone.
export function list<M>(
	ui: SwiftUI,
	options: {
		readonly grouped?: boolean | undefined
		readonly key: string
		readonly meterRows?: boolean
		readonly rows: Content<M>
		readonly search?: SearchOptions<M> | undefined
		readonly selection?: {readonly id: Option.Option<string> | readonly string[]; readonly select: Press} | undefined
	}
) {
	const ids = Option.match(Option.fromUndefinedOr(options.selection), {
		onNone: () => Array.empty<string>(),
		onSome: selection => (Option.isOption(selection.id) ? Option.toArray(selection.id) : selection.id)
	})
	const surface = {grouped: options.grouped === true, meterRows: options.meterRows === true, selected: ids}
	const base = ui.List<M>().key(options.key).prop('modifiers', listSurface(surface))
	const selected = Option.match(Option.fromUndefinedOr(options.selection), {
		onNone: () => base,
		onSome: selection => selection.select(base.prop('selection', ids), 'selectionChange')
	})
	return Option.match(Option.fromUndefinedOr(options.search), {
		onNone: () => selected.children(options.rows),
		onSome: search => searchable(selected, search, options.rows, surface)
	})
}

const ring = packageView<{label: string; size: number; symbol: string; tint: string; value: number}>(
	'MeterRingView',
	{}
)

export function meter<M>(
	ui: SwiftUI,
	scheme: Scheme,
	fraction: number,
	options: {
		readonly label: string
		// Placed after the meter's own, such as a frame or hiding it from VoiceOver beside words that say it.
		readonly modifiers?: readonly Modifier[]
		readonly ring?: {readonly size: number; readonly symbol: string}
		readonly tone?: MeterTone
	}
) {
	const tint = iphonePalettes[scheme][options.tone ?? 'ink2']
	const value = Number.clamp(fraction, {maximum: 1, minimum: 0})
	if (Predicate.isNotUndefined(options.ring)) {
		return ring<M>()
			.prop('label', options.label)
			.prop('size', options.ring.size)
			.prop('symbol', options.ring.symbol)
			.prop('tint', tint)
			.prop('value', value)
			.prop('modifiers', options.modifiers ?? [])
	}
	return ui
		.Progress<M>()
		.prop('value', value)
		.prop('modifiers', [
			Modifier.cases.meterTrack.make({}),
			Modifier.cases.tint.make({tint}),
			Modifier.cases.accessibilityLabel.make({label: options.label}),
			...(options.modifiers ?? [])
		])
}
