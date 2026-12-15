import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import {Layout} from './design.ts'
import {Modifier, SECONDARY} from './modifiers.ts'
import {systemText} from './recycled.ts'
import {unavailableView} from './states.ts'
import {NO_SEPARATOR, hosted, system} from './swift-ui.ts'

import type {Components, MessageKind} from '#src/shared/components.ts'
import type {PaneLeaf, SFSymbol} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/tokens.ts'

// A whole-screen message's symbol; work under way has none, its spinner says it.
const MESSAGE_SYMBOLS = {
	failure: 'exclamationmark.triangle',
	missing: 'questionmark.folder',
	refused: 'hand.raised',
	'sign-in': 'person.crop.circle',
	waiting: 'hourglass'
} as const satisfies Record<Exclude<MessageKind, 'busy'>, SFSymbol>

export function nativeComponents<M>(
	scheme: Scheme
): Components<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>> {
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
		layout: (h, options) => Layout<M, never>(h, options, scheme),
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
		// A notice reads in the secondary colour, as on the web.
		notice: (_h, text) =>
			mount(
				system
					.Column<M>()
					.children(
						systemText<M>(system, text, 'callout').prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('callout')}),
							SECONDARY
						])
					)
			)
	}
}
