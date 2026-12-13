import type {Native} from '@effect/ui-native'

import {Array, Option, Schema} from 'effect'

import {Modifier} from './modifiers.ts'
import {NativeField} from './search-binding.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {Press} from '#src/shared/model.ts'

// What a field takes: a web address gets the URL keyboard, and an address or a key is never capitalised or corrected, so a pasted or typed one stays as it was. A key is drawn by the system's secure field, which shows dots and reads no characters aloud.
export type FieldContent = typeof FieldContent.Type
export const FieldContent = Schema.Literals(['key', 'text', 'url'])

function traitsOf(content: FieldContent) {
	if (content === 'text') return Array.empty<Modifier>()
	return [
		Modifier.cases.textInputAutocapitalization.make({autocapitalization: 'never'}),
		Modifier.cases.autocorrectionDisabled.make({disabled: true}),
		...(content === 'url' ? [Modifier.cases.keyboardType.make({keyboardType: 'url'})] : Array.empty<Modifier>())
	]
}

// A field in a form section of its own, as Settings draws one: its text binds to the screen's value.
export function formField<M>(
	h: Native.H<M>,
	system: SwiftUI,
	options: {
		// Takes the keyboard as it appears, such as when a field changes between secure and plain while it is edited.
		autoFocus?: boolean
		content?: FieldContent
		disabled?: boolean
		input: Press
		key: string
		label: string
		placeholder: string
		title?: string
		value: string
	}
) {
	const content = options.content ?? 'text'
	// A field that turns secure or plain is a new view with a new text object, attached afresh with the screen's value.
	return NativeField(h, {
		key: `${options.key}:${content}`,
		view: field => {
			const text = (content === 'key' ? system.SecureField<M>() : system.Field<M>().prop('axis', 'horizontal'))
				.prop('autoFocus', options.autoFocus === true)
				.prop('placeholder', options.placeholder)
				// Expo's field takes the shared text object's numeric id, absent until the field attaches; a field drawn anew keeps the screen's value.
				.prop('text', Option.getOrUndefined(field.id))
				.prop('modifiers', [
					Modifier.cases.accessibilityLabel.make({label: options.label}),
					Modifier.cases.disabled.make({disabled: options.disabled === true}),
					...traitsOf(content)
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
