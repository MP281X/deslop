import type {Native} from '@effect/ui-native'
import {Appearance, Dimensions} from '@effect/ui-native/kit'

import {Equal, Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Dimensions as SystemDimensions, Appearance as SystemAppearance, PixelRatio} from 'react-native'

import {iphonePalettes, Scheme} from '#src/shared/tokens.ts'

// The screen's backdrop, which its panes fill, sized to the window it measured. A fold resizes the surface under a committed tree, and a later commit, such as an appearance change, can lay a flexible root out at the pose before; a root sized by the window it last measured never takes another pose's size.
export function frame(theme: Theme) {
	return {
		backgroundColor: iphonePalettes[theme.scheme].canvas,
		height: theme.height,
		width: theme.width
	} as const satisfies Native.ViewStyle
}

// Accessibility text sizes, where rows stack and lines stop clamping.
function largeText(scale: number) {
	return scale >= 1.5
}

// What every native renderer draws from: the colour scheme, whether text is at an accessibility size and the window's size, all following the system.
export class Theme extends Schema.Class<Theme, {readonly brand: unique symbol}>('components/Theme')({
	height: Schema.Finite,
	large: Schema.Boolean,
	scheme: Scheme,
	width: Schema.Finite
}) {
	// What the system shows now: its colour scheme, text size and window.
	static current(this: void) {
		const window = SystemDimensions.get('window')
		return Theme.make({
			height: window.height,
			large: largeText(PixelRatio.getFontScale()),
			scheme: SystemAppearance.getColorScheme() === 'dark' ? 'dark' : 'light',
			width: window.width
		})
	}
}

export type ThemeMessage = typeof ThemeMessage.Type
export const ThemeMessage = UiSchema.TaggedEnum({
	Changed: {scheme: Scheme},
	Resized: {height: Schema.Finite, large: Schema.Boolean, width: Schema.Finite}
})
const Themed = Component.define({message: ThemeMessage, model: Theme, name: 'NativeTheme', restore: false}).make({
	// The first render reads the system synchronously; the subscriptions follow it from there.
	init: Theme.current,
	parts: (_p, model) => model,
	subscriptions: () => [
		Appearance.onChange(scheme => ThemeMessage.Changed({scheme})),
		Dimensions.onChange(size =>
			ThemeMessage.Resized({
				height: size.window.height,
				large: largeText(size.window.fontScale),
				width: size.window.width
			})
		)
	],
	update: {
		Changed: ($, message) =>
			$.model.scheme === message.scheme
				? $
				: $.set(
						Theme.make({height: $.model.height, large: $.model.large, scheme: message.scheme, width: $.model.width})
					),
		Resized: ($, message) => {
			const resized = Theme.make({
				height: message.height,
				large: message.large,
				scheme: $.model.scheme,
				width: message.width
			})
			return Equal.equals($.model, resized) ? $ : $.set(resized)
		}
	}
})

export function NativeTheme<M, R>(h: Native.H<M>, draw: (theme: Theme) => View.Content<M, R>) {
	return Themed(h, {key: 'native-theme', view: draw})
}
