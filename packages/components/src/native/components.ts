import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import type {View} from 'effect/ui'

import {box} from './box.ts'
import {Layout} from './design.ts'
import {drawAs} from './drawing.ts'
import {defaultSystem, hosted} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {systemText} from './recycled.ts'
import {NO_SEPARATOR} from './row-action.ts'

import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import type {Hue, Scheme} from '#src/shared/styles.ts'

// The drawing for one app: its hue tints the chart.
export function nativeComponents<M>(appearance: {
	hue: Hue
	scheme: Scheme
	system?: ExpoUi
}): Components<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>> {
	const scheme = appearance.scheme
	// Charts draw in the app's own tint, whichever screen builds them.
	drawAs(appearance.hue, scheme)
	const system = appearance.system ?? defaultSystem(expoUiPackage)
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
						{$type: 'buttonStyle', style: 'glass'},
						{$type: 'disabled', disabled: options.disabled === true},
						{$type: 'accessibilityLabel', label: options.label}
					])
			),
		caption: (_h, text) => mount(systemText<M>(system, text, 'caption')),
		layout: (h, options) => Layout<M, never>(h, options, scheme),
		logs: (_h, text) =>
			mount(
				systemText<M>(system, text, 'caption').prop('modifiers', [
					{$type: 'font', design: 'monospaced', textStyle: 'caption'}
				])
			),
		message: (h, text, actions) =>
			mount(
				system
					.Unavailable<M>()
					.prop('title', text)
					.prop('systemImage', 'exclamationmark.circle')
					.children(
						system
							.Slot<M>()
							.prop('name', 'actions')
							// A message with nothing to press is one the screen waits on, such as a sign-in.
							.children(
								Array.isReadonlyArrayEmpty(actions)
									? system.Progress<M>()
									: Array.map(actions, action => hosted(h, system, action))
							)
					)
			),
		notice: (_h, text) => mount(system.Column<M>().children(systemText<M>(system, text, 'callout'))),
		paragraph: (_h, text) => mount(systemText<M>(system, text, 'body')),
		regularSheetHeight: Option.some(0.58),
		view: (h, options, children) => box(h, system, scheme, options, children)
	}
}
