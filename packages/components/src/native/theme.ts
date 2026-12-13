import type {Native} from '@effect/ui-native'
import {Appearance, Dimensions} from '@effect/ui-native/kit'

import {Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Appearance as SystemAppearance, PixelRatio} from 'react-native'

import {palettes, Scheme} from '#src/shared/styles.ts'

// The screen's backdrop, which its panes fill.
export function frame(scheme: Scheme) {
	return {backgroundColor: palettes[scheme].canvas, flex: 1, minHeight: 0} as const satisfies Native.ViewStyle
}

export function largeText(scale = PixelRatio.getFontScale()) {
	return scale >= 1.5
}

const ThemeMessage = UiSchema.TaggedEnum({Changed: {scheme: Scheme}, Resized: {large: Schema.Boolean}})
const Theme = Component.define({
	message: ThemeMessage,
	model: Schema.Struct({large: Schema.Boolean, scheme: Scheme}),
	name: 'NativeTheme',
	restore: false
}).make({
	// The first render reads the system synchronously; the subscriptions follow it from there.
	init: () => ({large: largeText(), scheme: SystemAppearance.getColorScheme() === 'dark' ? 'dark' : 'light'}),
	parts: (_p, model) => model,
	subscriptions: () => [
		Appearance.onChange(scheme => ThemeMessage.Changed({scheme})),
		Dimensions.onChange(size => ThemeMessage.Resized({large: largeText(size.window.fontScale)}))
	],
	update: {
		Changed: ($, message) => ($.model.scheme === message.scheme ? $ : $.evolve({scheme: message.scheme})),
		Resized: ($, message) => ($.model.large === message.large ? $ : $.evolve({large: message.large}))
	}
})

export function NativeTheme<M, R>(h: Native.H<M>, draw: (scheme: Scheme) => View.Content<M, R>) {
	return Theme(h, {key: 'native-theme', view: theme => draw(theme.scheme)})
}
