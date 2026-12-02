import {Component, UiSchema} from '@effect/ui'

import {Function, Option, Record, Schema, pipe} from 'effect'

type Sample = typeof Sample.Type
const Sample = Schema.Struct({readingOffset: Schema.Struct({y: Schema.Finite})})
const Message = UiSchema.TaggedEnum({Scrolled: {id: Schema.String, keepOthers: Schema.Boolean, y: Schema.Finite}})

// Keep the reader's place above the two SwiftUI navigation trees a hinge transition exchanges.
export const DetailScroll = Component.define({
	message: Message,
	model: Schema.Record(Schema.String, Schema.Finite),
	name: 'DetailScroll',
	restore: false
}).make({
	init: () => ({}),
	parts: (p, positions) => ({
		modifiers(id: string) {
			return [
				{
					$type: 'readingOffset',
					remember: true,
					y: pipe(positions, Record.get(id), Option.getOrElse(Function.constant(0)))
				}
			]
		},
		watch: p.part((el, id: string, keepOthers?: boolean) =>
			el.on('globalEvent', event => {
				if (Schema.is(Sample)(event)) {
					return Message.Scrolled({id, keepOthers: keepOthers === true, y: event.readingOffset.y})
				}
				return undefined
			})
		)
	}),
	update: {Scrolled: ($, sample) => $.set({...(sample.keepOthers && $.model), [sample.id]: sample.y})}
})
