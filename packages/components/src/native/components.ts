import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import {box} from './box.ts'
import {Layout} from './design.ts'
import {drawAs} from './drawing.ts'
import {Modifier, SECONDARY} from './modifiers.ts'
import type {TextStyle} from './modifiers.ts'
import {systemText} from './recycled.ts'
import {unavailableView} from './states.ts'
import {NO_SEPARATOR, hosted, system} from './swift-ui.ts'

import type {Components, MessageKind} from '#src/shared/components.ts'
import type {PaneLeaf, SFSymbol} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Hue, Scheme} from '#src/shared/styles.ts'

// A whole-screen message's symbol; work under way has none, its spinner says it.
const MESSAGE_SYMBOLS = {
	failure: 'exclamationmark.triangle',
	missing: 'questionmark.folder',
	refused: 'hand.raised',
	'sign-in': 'person.crop.circle',
	waiting: 'hourglass'
} as const satisfies Record<Exclude<MessageKind, 'busy'>, SFSymbol>

// The drawing for one app: its hue tints the chart.
export function nativeComponents<M>(appearance: {
	hue: Hue
	scheme: Scheme
}): Components<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>> {
	const scheme = appearance.scheme
	// Charts draw in the app's own tint, whichever screen builds them.
	drawAs(appearance.hue, scheme)
	// Metadata and notices read in the secondary colour, as on the web.
	function quietText(text: string, textStyle: TextStyle) {
		return systemText<M>(system, text, textStyle).prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some(textStyle)}),
			SECONDARY
		])
	}
	function mount(child: Native.NoTextInput<M>) {
		return system.Host<M>().prop('matchContentsVertical', true).prop('modifiers', [NO_SEPARATOR]).children(child)
	}

	return {
		button: (_h, options) =>
			mount(
				options
					.press(system.Button<M>(), 'buttonPress')
					.prop('label', options.label)
					.prop('buttonRole', options.destructive === true ? 'destructive' : undefined)
					.prop('modifiers', [
						Modifier.cases.buttonStyle.make({style: 'glass'}),
						Modifier.cases.disabled.make({disabled: options.disabled === true}),
						Modifier.cases.accessibilityLabel.make({label: options.label})
					])
			),
		caption: (_h, text) => mount(quietText(text, 'caption')),
		layout: (h, options) => Layout<M, never>(h, options, scheme),
		logs: (_h, text) =>
			mount(
				systemText<M>(system, text, 'caption').prop('modifiers', [
					Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('caption')})
				])
			),
		message: (h, options, actions) =>
			mount(
				unavailableView<M>(
					system,
					{
						cause: options.cause,
						title: options.title,
						...(options.kind !== 'busy' && {symbol: MESSAGE_SYMBOLS[options.kind]})
					},
					// Work under way, such as a sign-in, waits on a spinner; every other message offers its buttons.
					options.kind === 'busy' ? [system.Progress<M>()] : Array.map(actions, action => hosted(h, system, action))
				)
			),
		notice: (_h, text) => mount(system.Column<M>().children(quietText(text, 'callout'))),
		paragraph: (_h, text, alert) =>
			mount(
				systemText<M>(system, text, 'body').prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('body')}),
					...(alert ? [Modifier.cases.foregroundStyle.make({style: palettes[scheme].error})] : [])
				])
			),
		view: (h, options, children) => box(h, system, scheme, options, children)
	}
}
