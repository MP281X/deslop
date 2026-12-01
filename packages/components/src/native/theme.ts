import {Component, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'

import {Effect, Option, Predicate, Queue, Record, Stream, pipe} from 'effect'

import {addChangeListener, getColorScheme} from 'react-native/Libraries/Utilities/Appearance'

import {designVariables, palettes, Scheme, styles} from '#src/shared/styles.ts'

const REFERENCES: Record<Scheme, Record<string, string>> = Record.map(palettes, (_palette, scheme) =>
	Record.fromIterableWith(designVariables(scheme), entry => [`var(${entry[0]})`, entry[1]])
)

export function nativeColor(scheme: Scheme, color: string) {
	return pipe(
		REFERENCES[scheme],
		Record.get(color),
		Option.getOrElse(() => color)
	)
}

export function nativeStyle<S extends Record.ReadonlyRecord<string, unknown>>(scheme: Scheme, style: S) {
	return {
		...style,
		...Record.map(style, value => {
			if (Predicate.isString(value)) return nativeColor(scheme, value)
			return value
		})
	}
}

function resolveDrawing(scheme: Scheme) {
	const resolved = {...styles}
	// The resolver changes only color strings, never their type or other properties.
	const entries: Record<string, Native.TextStyle> = resolved
	for (const key of Record.keys(styles)) entries[key] = nativeStyle(scheme, styles[key])
	return resolved
}

const DRAWINGS = Record.map(palettes, (_palette, scheme) => resolveDrawing(scheme))

export function nativeStyles(scheme: Scheme) {
	return DRAWINGS[scheme]
}

function schemeOf(value: ReturnType<typeof getColorScheme>) {
	if (value === 'dark') return 'dark'
	return 'light'
}

function currentScheme() {
	return schemeOf(getColorScheme())
}

const ThemeMessage = UiSchema.TaggedEnum({Changed: {scheme: Scheme}})
const Theme = Component.define({message: ThemeMessage, model: Scheme, name: 'NativeTheme'}).make({
	init: currentScheme,
	parts: (_p, scheme) => ({scheme}),
	subscriptions: () => [
		Subscription.make(
			'NativeTheme',
			pipe(
				Stream.callback<Scheme>(queue =>
					Effect.acquireRelease(
						Effect.sync(() => {
							const listener = addChangeListener(event => {
								Queue.offerUnsafe(queue, schemeOf(event.colorScheme))
							})
							Queue.offerUnsafe(queue, currentScheme())
							return listener
						}),
						listener => Effect.sync(() => listener.remove())
					)
				),
				Stream.changes,
				Stream.map(scheme => ThemeMessage.Changed({scheme}))
			)
		)
	],
	update: {
		Changed: ($, message) => {
			if ($.model === message.scheme) return $
			return $.set(message.scheme)
		}
	}
})

export function NativeTheme<M, R>(h: Native.H<M>, draw: (scheme: Scheme) => View.Content<M, R>) {
	return Theme(h, {key: 'native-theme', view: theme => draw(theme.scheme)})
}
