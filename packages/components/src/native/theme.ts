import type {Native} from '@effect/ui-native'
import {Appearance, Dimensions} from '@effect/ui-native/kit'

import {Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Appearance as SystemAppearance, PixelRatio} from 'react-native'

import {iphonePalettes, Scheme} from '#src/shared/tokens.ts'

// The screen's backdrop, which its panes fill.
export function frame(scheme: Scheme) {
	return {backgroundColor: iphonePalettes[scheme].canvas, flex: 1, minHeight: 0} as const satisfies Native.ViewStyle
}

// Accessibility text sizes, where rows stack and lines stop clamping.
function largeText(scale: number) {
	return scale >= 1.5
}

// What every native renderer draws from: the colour scheme and whether text is at an accessibility size, both following the system.
export class Theme extends Schema.Class<Theme, {readonly brand: unique symbol}>('components/Theme')({
	large: Schema.Boolean,
	scheme: Scheme
}) {
	// What the system shows now: its colour scheme and text size.
	static current(this: void) {
		return Theme.make({
			large: largeText(PixelRatio.getFontScale()),
			scheme: SystemAppearance.getColorScheme() === 'dark' ? 'dark' : 'light'
		})
	}
}

export type ThemeMessage = typeof ThemeMessage.Type
export const ThemeMessage = UiSchema.TaggedEnum({Changed: {scheme: Scheme}, Resized: {large: Schema.Boolean}})
const Themed = Component.define({message: ThemeMessage, model: Theme, name: 'NativeTheme', restore: false}).make({
	// The first render reads the system synchronously; the subscriptions follow it from there.
	init: Theme.current,
	parts: (_p, model) => model,
	subscriptions: () => [
		Appearance.onChange(scheme => ThemeMessage.Changed({scheme})),
		Dimensions.onChange(size => ThemeMessage.Resized({large: largeText(size.window.fontScale)}))
	],
	update: {
		Changed: ($, message) =>
			$.model.scheme === message.scheme ? $ : $.set(Theme.make({large: $.model.large, scheme: message.scheme})),
		Resized: ($, message) =>
			$.model.large === message.large ? $ : $.set(Theme.make({large: message.large, scheme: $.model.scheme}))
	}
})

export function NativeTheme<M, R>(h: Native.H<M>, draw: (theme: Theme) => View.Content<M, R>) {
	return Themed(h, {key: 'native-theme', view: draw})
}
