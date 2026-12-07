import {Native} from '@effect/ui-native'

import {Function, Schema} from 'effect'

import type {CommonViewModifierProps, HStackProps} from '@expo/ui/swift-ui'

// What a prop a view does not name carries to Swift or React Native: plain data, so an Option, a Schema or a function does not compile.
export type PropValueEncoded = Schema.Json | undefined

// A view's own props with their types, and plain data under any other name.
export type NativePropsEncoded<Known extends object> = Known & Readonly<Record<string, PropValueEncoded>>

export type Modifier = NonNullable<CommonViewModifierProps['modifiers']>[number]
// Where a row's children line up across it.
export type RowAlignment = HStackProps['alignment']

// Every SwiftUI view takes Expo UI's modifiers, beside the props Expo UI types for that view.
export type SwiftUIPropsEncoded<Known extends object> = NativePropsEncoded<
	Known & {readonly modifiers?: readonly Modifier[] | undefined}
>

export function native<Props extends object>(
	tag: string,
	viewName: string,
	kind: {readonly events?: Native.ViewKind['events']; readonly props?: Native.ViewKind['props']} = {}
): <M>() => Native.ViewElement<M, never, Record<string, unknown>, string, Props> {
	// The registered builder has no handlers until a component adds its own.
	return Function.constant(
		Native.defineView(() => new Native.ViewElement<never, never, Record<string, unknown>, string, Props>(tag), {
			events: kind.events,
			props: kind.props,
			viewName
		})
	)
}

export type ResizeMode = typeof ResizeMode.Type
const ResizeMode = Schema.Literals(['contain', 'cover'])

// React Native's image view, by the props it hands to the platform.
export type NativeImageEncoded = Native.ViewProps & {
	readonly resizeMode?: ResizeMode
	readonly source?: readonly {uri: string}[]
}

export const NativeImage = native<NativePropsEncoded<NativeImageEncoded>>('designImage', 'RCTImageView')
