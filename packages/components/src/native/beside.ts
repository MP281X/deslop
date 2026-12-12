import {Number, Schema} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {Dimensions} from 'react-native'

import {reportDetailPane} from '#src/shared/panes.ts'

type BesideEvent = typeof BesideEvent.Type
const BesideEvent = Schema.Struct({beside: Schema.Boolean})
const BesideMessage = UiSchema.TaggedEnum({Arranged: BesideEvent.fields})

// The Duo open is 669 points across its shorter side and folded 466, so a window that wide both ways is the open Duo, upright or sideways.
const UNFOLDED = 600

// Whether the split draws the detail beside the list, which the runtime hears as the detail pane shown, so its reads load before a tap. It starts from the window, so a cold launch on the open Duo draws both columns' bars where they stay, before the hinge reports.
export const Beside = Component.define({
	message: BesideMessage,
	model: Schema.Boolean,
	name: 'PaneBeside',
	restore: false
}).make({
	init: () => {
		const window = Dimensions.get('window')
		return Number.min(window.width, window.height) >= UNFOLDED
	},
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
