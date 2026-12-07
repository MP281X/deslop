import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import type {ExpoUi, FieldElement} from './expo-ui.ts'
import {NativeField} from './search-binding.ts'

import type {Keyboard, Press} from '#src/shared/model.ts'

const KEYBOARDS = {decimal: 'decimal-pad', url: 'url'} as const

// A field in a form section of its own, as Settings draws one: its text or secret binds to the screen's value, the keyboard fits what it holds, and a footer says what went wrong.
export function formField<M>(
	h: Native.H<M>,
	system: ExpoUi,
	options: {
		autoFocus?: boolean
		disabled?: boolean
		// Where the screen hangs its own events on the field, such as its focus and its Go key.
		events?: (field: FieldElement<M>) => FieldElement<M>
		footer?: string | undefined
		input: Press
		key: string
		keyboard?: Keyboard | undefined
		// A field in a host of its own, beside the sheet's list, brings the keyboard's dismiss button itself.
		keyboardDismiss?: boolean
		label: string
		lines?: number
		maxLength?: number
		placeholder: string
		secret?: boolean
		// The keyboard's Go key reports it.
		submit?: boolean
		title?: string
		value: string
	}
) {
	return NativeField(h, {
		key: options.key,
		view: field => {
			const modifiers = [
				{$type: 'accessibilityLabel', label: options.label},
				{$type: 'disabled', disabled: options.disabled === true},
				...Array.map(Array.fromNullishOr(options.keyboard), keyboard => ({
					$type: 'keyboardType',
					keyboardType: KEYBOARDS[keyboard]
				})),
				...(options.keyboard === 'url' || options.secret === true
					? [
							{$type: 'textInputAutocapitalization', autocapitalization: 'never'},
							{$type: 'autocorrectionDisabled', disabled: true}
						]
					: Array.empty()),
				...(options.keyboardDismiss === true ? [{$type: 'keyboardAccessory'}] : Array.empty()),
				...(options.lines === undefined ? Array.empty() : [{$type: 'lineLimit', max: 12, min: options.lines}]),
				...(options.submit === true ? [{$type: 'submitLabel', submitLabel: 'go'}, {$type: 'onSubmit'}] : Array.empty())
			]
			const axis = options.lines === undefined ? 'horizontal' : 'vertical'
			// Expo's field takes the shared text object's numeric id, absent until the field attaches.
			const id = Option.getOrUndefined(field.id)
			const text =
				options.secret === true
					? system
							.Secure<M>()
							.prop('autoFocus', options.autoFocus === true)
							.prop('maxLength', options.maxLength)
							.prop('placeholder', options.placeholder)
							.prop('text', id)
							.prop('modifiers', modifiers)
					: system
							.Field<M>()
							.prop('axis', axis)
							.prop('autoFocus', options.autoFocus === true)
							.prop('maxLength', options.maxLength)
							.prop('placeholder', options.placeholder)
							.prop('text', id)
							.prop('modifiers', modifiers)
			return system
				.Section<M>()
				.key(options.key)
				.prop('title', options.title)
				.children(
					system
						.Slot<M>()
						.prop('name', 'content')
						.children(field.bind(options.input(options.events?.(text) ?? text, 'textChange'), options.value)),
					options.footer !== undefined &&
						system.Slot<M>().prop('name', 'footer').children(system.Text<M>().prop('text', options.footer))
				)
		}
	})
}
