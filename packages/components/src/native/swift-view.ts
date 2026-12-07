import type {Native} from '@effect/ui-native'

import {Function, Option} from 'effect'

import {native} from './host.ts'
import type {SwiftUIPropsEncoded} from './host.ts'

declare const expo: {readonly __expo_app_identifier__?: string}

// A view of a SwiftUI module, ours or the app's own, mounted like Expo UI's, in each app context the name Expo registered.
export function packageView<Known extends object>(
	name: string,
	events: Native.ViewKind['events'],
	module = 'DeslopComponents'
) {
	const suffix = Option.match(Option.fromUndefinedOr(expo.__expo_app_identifier__), {
		onNone: Function.constant(''),
		onSome: identifier => `_${identifier}`
	})
	return native<SwiftUIPropsEncoded<Known>>(`swiftUI:${name}`, `ViewManagerAdapter_${module}_${name}${suffix}`, {
		events
	})
}
