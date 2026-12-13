import {Dimensions} from '@effect/ui-native/kit'

import {Number, Schema} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {Dimensions as Window} from 'react-native'

import {reportDetailPane} from '#src/shared/panes.ts'

type Layout = typeof Layout.Type
const Layout = Schema.Struct({beside: Schema.Boolean, rail: Schema.Boolean})
const BesideMessage = UiSchema.TaggedEnum({Arranged: Layout.fields})

// The Duo's shorter side is 466 points folded and 669 open. Measure the window, not the space left above the keyboard.
function layout(window: Dimensions.Size) {
	const beside = Number.min(window.width, window.height) >= 600
	return {beside, rail: beside && window.width > window.height} satisfies Layout
}

// The same size change drives the native split, toolbar placement and detail reads.
export const Beside = Component.define({
	message: BesideMessage,
	model: Layout,
	name: 'PaneBeside',
	restore: false
}).make({
	init: () => layout(Window.get('window')),
	parts: (_p, state) => state,
	subscriptions: $ => [
		Dimensions.onChange(size => BesideMessage.Arranged(layout(size.window))),
		$.model.beside && Subscription.make('detail-pane', reportDetailPane)
	],
	update: {Arranged: ($, event) => $.set({beside: event.beside, rail: event.rail})}
})
