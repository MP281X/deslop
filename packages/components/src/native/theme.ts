import type {Native} from '@effect/ui-native'
import {Appearance} from '@effect/ui-native/kit'

import {Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Appearance as SystemAppearance} from 'react-native'

import {iphonePalettes, Scheme} from '#src/shared/tokens.ts'

// The screen's backdrop, which its panes fill. It names no size, so a fold lays it out in the frame the window changes in, without waiting for JavaScript. A commit that changed nothing but its colour would keep the layout from before a fold; the accent below it always changes with the scheme.
export function frame(theme: Theme) {
	return {backgroundColor: iphonePalettes[theme.scheme].canvas, flex: 1} as const satisfies Native.ViewStyle
}

// What every native renderer draws from: the colour scheme, following the system.
export class Theme extends Schema.Class<Theme, {readonly brand: unique symbol}>('components/Theme')({scheme: Scheme}) {
	// What the system shows now.
	static current(this: void) {
		return Theme.make({scheme: SystemAppearance.getColorScheme() === 'dark' ? 'dark' : 'light'})
	}
}

export const ThemeMessage = UiSchema.TaggedEnum({Changed: {scheme: Scheme}})
const Themed = Component.define({message: ThemeMessage, model: Theme, name: 'NativeTheme', restore: false}).make({
	// The first render reads the system synchronously; the subscription follows it from there.
	init: Theme.current,
	parts: (_p, model) => model,
	subscriptions: () => [Appearance.onChange(scheme => ThemeMessage.Changed({scheme}))],
	update: {Changed: ($, message) => ($.model.scheme === message.scheme ? $ : $.set(Theme.make(message)))}
})

export function NativeTheme<M, R>(h: Native.H<M>, draw: (theme: Theme) => View.Content<M, R>) {
	return Themed(h, {key: 'native-theme', view: draw})
}
