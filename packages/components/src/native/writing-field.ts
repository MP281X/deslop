import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import type {ExpoUi} from './expo-ui.ts'
import {NativeField} from './search-binding.ts'

import type {Keyboard, Press} from '#src/shared/model.ts'

const KEYBOARDS = {decimal: 'decimal-pad', url: 'url'} as const

// A field in a form section of its own, as Settings draws one: its text binds to the screen's value and the keyboard fits what it holds.
export function formField<M>(
	h: Native.H<M>,
	system: ExpoUi,
	options: {
		disabled?: boolean
		input: Press
		key: string
		keyboard?: Keyboard | undefined
		label: string
		placeholder: string
		title?: string
		value: string
	}
) {
	return NativeField(h, {
		key: options.key,
		view: field => {
			const text = system
				.Field<M>()
				.prop('axis', 'horizontal')
				.prop('placeholder', options.placeholder)
				// Expo's field takes the shared text object's numeric id, absent until the field attaches.
				.prop('text', Option.getOrUndefined(field.id))
				.prop('modifiers', [
					{$type: 'accessibilityLabel', label: options.label},
					{$type: 'disabled', disabled: options.disabled === true},
					...Array.map(Array.fromNullishOr(options.keyboard), keyboard => ({
						$type: 'keyboardType',
						keyboardType: KEYBOARDS[keyboard]
					})),
					...(options.keyboard === 'url'
						? [
								{$type: 'textInputAutocapitalization', autocapitalization: 'never'},
								{$type: 'autocorrectionDisabled', disabled: true}
							]
						: Array.empty())
				])
			return system
				.Section<M>()
				.key(options.key)
				.prop('title', options.title)
				.children(
					system
						.Slot<M>()
						.prop('name', 'content')
						.children(field.bind(options.input(text, 'textChange'), options.value))
				)
		}
	})
}
