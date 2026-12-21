import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import type {View} from 'effect/ui'
import {PlatformColor} from 'react-native'

import {Layout} from './design.ts'
import {Modifier, SECONDARY} from './modifiers.ts'
import {systemText} from './recycled.ts'
import {unavailableView} from './states.ts'
import {NO_SEPARATOR, hosted, system} from './swift-ui.ts'

import {MESSAGE_SYMBOLS, SIGN_IN, SIGN_OUT, appMarkOf} from '#src/shared/components.ts'
import type {Components, SignInOptions} from '#src/shared/components.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/tokens.ts'

// A SwiftUI drawing sized to its content inside the screen's host.
function mount<M>(child: Native.NoTextInput<M>) {
	return system.Host<M>().prop('matchContentsVertical', true).prop('modifiers', [NO_SEPARATOR]).children(child)
}

// How wide the sign-in's column reads on an open Duo, so its button stays a thumb's reach wide.
const SIGN_IN_WIDTH = 400
// The way in: a full-width capsule in the text colour, its label in the background's, as tall as the system's large buttons.
const SIGN_IN_BUTTON = 50

// The app's sign-in, grounded on the screen: its mark on a tile, its name, how one signs in, then one full-width Continue with GitHub that waits on a spinner while the sign-in runs.
function signInView<M>(options: SignInOptions) {
	const tile = Option.match(appMarkOf(options.app), {
		onNone: () =>
			system
				.Image<M>()
				.prop('systemName', 'person.crop.circle')
				.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('title')}), SECONDARY]),
		onSome: source =>
			system.sourceImage<M>(source, [Modifier.cases.frame.make({height: Option.some(40), width: Option.some(40)})])
	})
	const label = system
		.Text<M>()
		.prop('text', options.running ? SIGN_IN.running : SIGN_IN.action)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('headline')}),
			Modifier.cases.foregroundStyle.make({style: PlatformColor('systemBackground')}),
			Modifier.cases.frame.make({height: Option.some(SIGN_IN_BUTTON)}),
			Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
			Modifier.cases.background.make({shape: Option.some('capsule'), style: PlatformColor('label')}),
			Modifier.cases.contentShape.make({shape: 'capsule'})
		])
	return mount(
		system
			.Column<M>()
			.prop('alignment', 'center')
			.prop('spacing', 0)
			.prop('modifiers', [
				Modifier.cases.padding.make({leading: Option.some(24), trailing: Option.some(24)}),
				Modifier.cases.frame.make({maxWidth: Option.some(SIGN_IN_WIDTH)}),
				Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)})
			])
			.children(
				system
					.Stack<M>()
					.prop('modifiers', [
						Modifier.cases.frame.make({height: Option.some(64), width: Option.some(64)}),
						Modifier.cases.background.make({
							cornerRadius: Option.some(16),
							shape: Option.some('roundedRectangle'),
							style: PlatformColor('tertiarySystemFill')
						}),
						Modifier.cases.accessibilityHidden.make({hidden: true}),
						Modifier.cases.padding.make({bottom: Option.some(16)})
					])
					.children(tile),
				system
					.Text<M>()
					.prop('text', options.app)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('title'), weight: Option.some('bold')}),
						Modifier.cases.accessibilityAddTraits.make({traits: ['isHeader']}),
						Modifier.cases.padding.make({bottom: Option.some(6)})
					]),
				system
					.Text<M>()
					.prop('text', SIGN_IN.subtitle)
					.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
				...Option.toArray(
					Option.map(options.failure, cause =>
						system
							.Text<M>()
							.prop('text', cause)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('footnote')}),
								Modifier.cases.foregroundStyle.make({style: PlatformColor('systemRed')}),
								Modifier.cases.padding.make({top: Option.some(12)})
							])
					)
				),
				options
					.press(system.Button<M>(), 'buttonPress')
					.prop('modifiers', [
						Modifier.cases.buttonStyle.make({style: 'plain'}),
						Modifier.cases.disabled.make({disabled: options.running}),
						Modifier.cases.accessibilityLabel.make({label: options.running ? SIGN_IN.running : SIGN_IN.action}),
						Modifier.cases.padding.make({top: Option.some(32)})
					])
					.children(label),
				...Option.toArray(
					Option.map(options.signOut, signOut =>
						signOut
							.press(system.Button<M>(), 'buttonPress')
							.prop('label', SIGN_OUT.label)
							.prop('systemImage', SIGN_OUT.symbol)
							.prop('modifiers', [
								Modifier.cases.buttonStyle.make({style: 'plain'}),
								Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
								SECONDARY,
								Modifier.cases.disabled.make({disabled: signOut.pending}),
								Modifier.cases.frame.make({minHeight: Option.some(44)}),
								Modifier.cases.padding.make({top: Option.some(12)})
							])
					)
				)
			)
	)
}

export function nativeComponents<M>(
	scheme: Scheme
): Components<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>> {
	return {
		button: (_h, options) =>
			mount(
				options
					.press(system.Button<M>(), 'buttonPress')
					.prop('label', options.label)
					.prop('systemImage', options.symbol)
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
		notice: (_h, text) => mount(system.Column<M>().children(systemText<M>(system, text, 'callout', [SECONDARY]))),
		signIn: (_h, options) => signInView<M>(options)
	}
}
