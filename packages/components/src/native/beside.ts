import {Function, Schema} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'

import {reportDetailPane} from '#src/shared/panes.ts'

type BesideEvent = typeof BesideEvent.Type
const BesideEvent = Schema.Struct({beside: Schema.Boolean})
const BesideMessage = UiSchema.TaggedEnum({Arranged: BesideEvent.fields})

// Whether the split draws the detail beside the list, which the runtime hears as the detail pane shown, so its reads load before a tap.
export const Beside = Component.define({
	message: BesideMessage,
	model: Schema.Boolean,
	name: 'PaneBeside',
	restore: false
}).make({
	init: Function.constFalse,
	parts: (p, beside) => ({
		arranged: p.part(el =>
			el.on('beside', payload =>
				Schema.is(BesideEvent)(payload) ? BesideMessage.Arranged({beside: payload.beside}) : undefined
			)
		),
		beside
	}),
	subscriptions: $ => [$.model && Subscription.make('detail-pane', reportDetailPane)],
	update: {Arranged: ($, event) => $.set(event.beside)}
})
