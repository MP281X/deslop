import {Dimensions} from '@effect/ui-native/kit'

import {Number, Schema} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {Dimensions as Window} from 'react-native'

import {reportDetailPane} from '#src/shared/panes.ts'

const BesideMessage = UiSchema.TaggedEnum({Arranged: {beside: Schema.Boolean}})

// The Duo's shorter side is 466 points folded and 669 open. Measure the window, not the space left above the keyboard.
function unfolded(window: Dimensions.Size) {
	return Number.min(window.width, window.height) >= 600
}

// The same size change drives the native split, toolbar placement and detail reads.
export const Beside = Component.define({
	message: BesideMessage,
	model: Schema.Boolean,
	name: 'PaneBeside',
	restore: false
}).make({
	init: () => unfolded(Window.get('window')),
	parts: (_p, beside) => ({beside}),
	subscriptions: $ => [
		Dimensions.onChange(size => BesideMessage.Arranged({beside: unfolded(size.window)})),
		$.model && Subscription.make('detail-pane', reportDetailPane)
	],
	update: {Arranged: ($, event) => $.set(event.beside)}
})
