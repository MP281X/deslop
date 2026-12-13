import type {Native} from '@effect/ui-native'

import {Array, Option, Schema} from 'effect'

import {Modifier} from './modifiers.ts'
import {NativeField} from './search-binding.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {Press} from '#src/shared/model.ts'

// What a field takes: a web address gets the URL keyboard, and an address or a key is never capitalised or corrected, so a pasted or typed one stays as it was.
export type FieldContent = typeof FieldContent.Type
const FieldContent = Schema.Literals(['key', 'text', 'url'])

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
					Modifier.cases.accessibilityLabel.make({label: options.label}),
					Modifier.cases.disabled.make({disabled: options.disabled === true}),
					...traitsOf(options.content ?? 'text')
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
