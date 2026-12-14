import {Dimensions} from '@effect/ui-native/kit'

import {Number, Equal, Schema} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import {Dimensions as Window} from 'react-native'

import {reportDetailPane} from '#src/shared/panes.ts'

class Layout extends Schema.Class<Layout, {readonly brand: unique symbol}>('components/Layout')({
	beside: Schema.Boolean,
	rail: Schema.Boolean
}) {
	// The Duo's shorter side is 466 points folded and 669 open. Measure the window, not the space left above the keyboard.
	static of(window: Dimensions.Size) {
		const beside = Number.min(window.width, window.height) >= 600
		return Layout.make({beside, rail: beside && window.width > window.height})
	}
}
export type BesideMessage = typeof BesideMessage.Type
export const BesideMessage = UiSchema.TaggedEnum({Arranged: {layout: Layout}})

// The same size change drives the native split, toolbar placement and detail reads.
export const Beside = Component.define({
	message: BesideMessage,
	model: Layout,
	name: 'PaneBeside',
	restore: false
}).make({
	init: () => Layout.of(Window.get('window')),
	parts: (_p, state) => state,
	subscriptions: $ => [
		Dimensions.onChange(size => BesideMessage.Arranged({layout: Layout.of(size.window)})),
		$.model.beside && Subscription.make('detail-pane', reportDetailPane)
	],
	update: {Arranged: ($, event) => (Equal.equals($.model, event.layout) ? $ : $.set(event.layout))}
})
