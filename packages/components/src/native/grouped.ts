import type {Native} from '@effect/ui-native'

import {Modifier} from './modifiers.ts'
import {system} from './swift-ui.ts'

export type PhoneHost = Native.H<never>

export const SECONDARY = Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})

export function text(value: string, modifiers: readonly Modifier[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}
