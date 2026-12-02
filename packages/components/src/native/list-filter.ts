import {Component, UiSchema} from '@effect/ui'

import {Function, Predicate, Schema, String} from 'effect'

const Message = UiSchema.TaggedEnum({Changed: {value: Schema.String}})

// Filter only the visible rows; the route still owns the selection.
export const ListFilter = Component.define({
	message: Message,
	model: Schema.String,
	name: 'ListFilter',
	restore: false
}).make({
	init: Function.constant(''),
	parts: (p, value) => ({
		clear: p.part((el, event: string) => el.on(event, Message.Changed({value: ''}))),
		input: p.part((el, event: string) =>
			el.on(event, payload => {
				if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
					return Message.Changed({value: payload.value})
				}
				return undefined
			})
		),
		matches: (text: string) => String.includes(String.toLowerCase(String.trim(value)))(String.toLowerCase(text)),
		value
	}),
	update: {Changed: ($, message) => $.set(message.value)}
})
