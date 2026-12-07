import type {Native} from '@effect/ui-native'

import {Function, Option} from 'effect'

import {native} from './host.ts'
import type {SwiftUIProps} from './host.ts'

declare const expo: {readonly __expo_app_identifier__?: string}

// A view of this package's own SwiftUI module, mounted like Expo UI's, in each app context the name Expo registered.
export function packageView<Known extends object>(name: string, events?: Native.ViewKind['events']) {
	const suffix = Option.match(Option.fromUndefinedOr(expo.__expo_app_identifier__), {
		onNone: Function.constant(''),
		onSome: identifier => `_${identifier}`
	})
	return native<SwiftUIProps<Known>>(
		`swiftUI:${name}`,
		`ViewManagerAdapter_DeslopComponents_${name}${suffix}`,
		undefined,
		events
	)
}
