import type {Native} from '@effect/ui-native'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {foregroundStyle} from '@expo/ui/swift-ui/modifiers'

import {defaultSystem} from './expo-ui.ts'
import type {Modifier} from './host.ts'

export const system = defaultSystem(expoUiPackage)
export type PhoneHost = Native.H<never>

export const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

export function text(value: string, modifiers: readonly Modifier[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}
