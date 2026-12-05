import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function} from 'effect'

import type {ExpoUi} from './expo-ui.ts'
import {NativeField} from './search-binding.ts'

import type {Absent, Keyboard, Press} from '#src/shared/model.ts'

const KEYBOARDS = {decimal: 'decimal-pad', url: 'url'} as const

// A field in a form section of its own, as Settings draws one: its text or secret binds to the screen's value, the keyboard fits what it holds, and a footer says what went wrong.
export function formField<M>(
	h: Native.H<M>,
	system: ExpoUi,
	options: {
		key: string
		value: string
		label: string
		placeholder: string
		input: Press
		autoFocus?: boolean
		disabled?: boolean
		// Where the screen hangs its own events on the field, such as its focus and its Go key.
		events?: (field: Native.ViewElement<M>) => Native.ViewElement<M>
		footer?: string | Absent
		keyboard?: Keyboard | Absent
		// A field in a host of its own, beside the sheet's list, brings the keyboard's dismiss button itself.
		keyboardDismiss?: boolean
		lines?: number
		maxLength?: number
		secret?: boolean
		// The keyboard's Go key reports it.
		submit?: boolean
		title?: string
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
				...Boolean.match(options.keyboard === 'url' || options.secret === true, {
					onFalse: Array.empty,
					onTrue: () => [
						{$type: 'textInputAutocapitalization', autocapitalization: 'never'},
						{$type: 'autocorrectionDisabled', disabled: true}
					]
				}),
				...Boolean.match(options.keyboardDismiss === true, {
					onFalse: Array.empty,
					onTrue: () => [{$type: 'keyboardAccessory'}]
				}),
				...Boolean.match(options.lines === undefined, {
					onFalse: () => [{$type: 'lineLimit', max: 12, min: options.lines}],
					onTrue: Array.empty
				}),
				...Boolean.match(options.submit === true, {
					onFalse: Array.empty,
					onTrue: () => [{$type: 'submitLabel', submitLabel: 'go'}, {$type: 'onSubmit'}]
				})
			]
			const text = Boolean.match(options.secret === true, {
				onFalse: () =>
					system
						.Field<M>()
						.prop(
							'axis',
							Boolean.match(options.lines === undefined, {
								onFalse: Function.constant('vertical'),
								onTrue: Function.constant('horizontal')
							})
						)
						.prop('autoFocus', options.autoFocus === true)
						.prop('maxLength', options.maxLength)
						.prop('placeholder', options.placeholder)
						.prop('text', field.id)
						.prop('modifiers', modifiers),
				onTrue: () =>
					system
						.Secure<M>()
						.prop('autoFocus', options.autoFocus === true)
						.prop('maxLength', options.maxLength)
						.prop('placeholder', options.placeholder)
						.prop('text', field.id)
						.prop('modifiers', modifiers)
			})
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
