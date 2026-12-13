import type {Native} from '@effect/ui-native'
import {Dimensions} from '@effect/ui-native/kit'

import {Effect, Option, Predicate, Queue, Record, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Appearance, PixelRatio} from 'react-native'

import {designVariables, palettes, Scheme, styles} from '#src/shared/styles.ts'

const REFERENCES: Record<Scheme, Record<string, string>> = Record.map(palettes, (_palette, scheme) =>
	Record.fromIterableWith(designVariables(palettes[scheme]), entry => [`var(${entry[0]})`, entry[1]])
)

export function nativeColor(scheme: Scheme, color: string) {
	return pipe(
		REFERENCES[scheme],
		Record.get(color),
		Option.getOrElse(() => color)
	)
}

export const NATIVE_STYLES = Record.map(palettes, (_palette, scheme) => {
	const resolved = {...styles}
	// The resolver changes only color strings, never their type or other properties.
	const entries: Record<string, Record.ReadonlyRecord<string, unknown>> = resolved
	for (const key of Record.keys(styles)) {
		const style: Record.ReadonlyRecord<string, unknown> = styles[key]
		entries[key] = Record.map(style, value => {
			if (Predicate.isString(value)) return nativeColor(scheme, value)
			return value
		})
	}
	return resolved
})

function schemeOf(value: ReturnType<typeof Appearance.getColorScheme>) {
	if (value === 'dark') return 'dark'
	return 'light'
}

function currentScheme() {
	return schemeOf(Appearance.getColorScheme())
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
	init: () => ({large: largeText(), scheme: currentScheme()}),
	parts: (_p, model) => model,
	subscriptions: () => [
		Dimensions.onChange(size => ThemeMessage.Resized({large: largeText(size.window.fontScale)})),
		Subscription.make(
			'NativeTheme',
			Stream.callback<Scheme>(queue =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const listener = Appearance.addChangeListener(event => {
							Queue.offerUnsafe(queue, schemeOf(event.colorScheme))
						})
						Queue.offerUnsafe(queue, currentScheme())
						return listener
					}),
					listener => Effect.sync(() => listener.remove())
				)
			).pipe(
				Stream.changes,
				Stream.map(scheme => ThemeMessage.Changed({scheme}))
			)
		)
	],
	update: {
		Changed: ($, message) => $.evolve({scheme: message.scheme}),
		Resized: ($, message) => ($.model.large === message.large ? $ : $.evolve({large: message.large}))
	}
})

export function NativeTheme<M, R>(h: Native.H<M>, draw: (scheme: Scheme) => View.Content<M, R>) {
	return Theme(h, {key: 'native-theme', view: theme => draw(theme.scheme)})
}
