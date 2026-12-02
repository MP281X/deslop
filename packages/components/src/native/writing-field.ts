import type {Native} from '@effect/ui-native'

import type {ExpoUi} from './expo-ui.ts'
import {NativeField} from './search-binding.ts'

import type {Press} from '#src/shared/model.ts'

export function writingField(
	h: Native.H<never>,
	system: ExpoUi,
	options: {
		key: string
		value: string
		label: string
		input: Press
		autoFocus?: boolean
		maxLength?: number
		disabled?: boolean
	}
) {
	return NativeField(h, {
		key: options.key,
		view: field =>
			field.bind(
				options.input(
					system
						.Field<never>()
						.prop('axis', 'vertical')
						.prop('autoFocus', options.autoFocus === true)
						.prop('maxLength', options.maxLength)
						.prop('placeholder', options.label)
						.prop('text', field.id)
						.prop('modifiers', [
							{$type: 'textFieldStyle', style: 'roundedBorder'},
							{$type: 'lineLimit', max: 12, min: 4},
							{$type: 'accessibilityLabel', label: options.label},
							{$type: 'disabled', disabled: options.disabled === true}
						]),
					'textChange'
				),
				options.value
			)
	})
}
