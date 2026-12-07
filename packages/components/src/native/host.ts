import {Native} from '@effect/ui-native'

import {Function, Schema} from 'effect'

import type {CommonViewModifierProps, HStackProps, ImageProps} from '@expo/ui/swift-ui'

import type {Absent} from '#src/shared/model.ts'

// What a prop a view does not name carries to Swift or React Native: plain data, so an Option, a Schema or a function does not compile.
export type PropValue = Schema.Json | Absent

// A view's own props with their types, and plain data under any other name.
export type NativeProps<Known extends object> = Known & Readonly<Record<string, PropValue>>

export type Modifier = NonNullable<CommonViewModifierProps['modifiers']>[number]
// The name of a symbol SF Symbols ships, so a misspelt one does not compile.
export type SFSymbol = NonNullable<ImageProps['systemName']>
// Where a row's children line up across it.
export type RowAlignment = HStackProps['alignment']

// Every SwiftUI view takes Expo UI's modifiers, beside the props Expo UI types for that view.
export type SwiftUIProps<Known extends object> = NativeProps<
	Known & {readonly modifiers?: readonly Modifier[] | Absent}
>

export function native<Props extends object>(
	tag: string,
	viewName: string,
	props?: Native.ViewKind['props'],
	events?: Native.ViewKind['events']
): <M>() => Native.ViewElement<M, never, Record<string, unknown>, string, Props> {
	// The registered builder has no handlers until a component adds its own.
	return Function.constant(
		Native.defineView(() => new Native.ViewElement<never, never, Record<string, unknown>, string, Props>(tag), {
			events,
			props,
			viewName
		})
	)
}

type ResizeMode = typeof ResizeMode.Type
const ResizeMode = Schema.Literals(['contain', 'cover'])

export const NativeImage = native<
	NativeProps<Native.ViewProps & {readonly resizeMode?: ResizeMode; readonly source?: readonly {uri: string}[]}>
>('designImage', 'RCTImageView')
