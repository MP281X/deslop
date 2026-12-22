import type {Native} from '@effect/ui-native'

import {Option, String} from 'effect'

import {Modifier, SECONDARY} from './modifiers.ts'
import {packageView} from './swift-ui.ts'
import type {SwiftUI, SwiftUIViewEncoded} from './swift-ui.ts'

import {iphonePalettes, type Scheme, type State} from '#src/shared/tokens.ts'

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
// A line of identifiers or figures under a name, such as a unit or `exit 1 · 3 restarts`, in the system's mono as the web sets its figures.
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

// A list's section, its name over its rows in the secondary ink, as the web heads a group; an empty name draws none.
export function section<M>(ui: SwiftUI, key: string, title: string, rows: Content<M>) {
	return ui
		.Section<M>()
		.key(key)
		.children(
			!String.isEmpty(title) &&
				ui
					.Slot<M>()
					.prop('name', 'header')
					.children(ui.Text<M>().prop('text', title).prop('modifiers', [HEADER, SECONDARY])),
			ui.Slot<M>().prop('name', 'content').children(rows)
		)
}

// A line that says something and opens nothing, such as why a form was refused: its mark, then the whole of its words.
export function fact<M>(
	ui: SwiftUI,
	options: {readonly color: string; readonly id: string; readonly mark: Leaf<M>; readonly name: string}
) {
	return ui
		.Stack<M>()
		.key(options.id)
		.prop('spacing', 12)
		.children(
			options.mark,
			ui
				.Text<M>()
				.prop('text', options.name)
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('body')}),
					Modifier.cases.foregroundStyle.make({style: options.color})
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
