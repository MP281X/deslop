import type {Native} from '@effect/ui-native'

import {Function, Number, Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'

import type {ExpoUi} from './expo-ui.ts'

// The approved look has plain rows: no system divider between them.
export const NO_SEPARATOR = {$type: 'listRowSeparator', visibility: 'hidden'}

type Geometry = typeof Geometry.Type
const Geometry = Schema.Struct({onScrollGeometryChange: Schema.Struct({contentHeight: Schema.Finite})})
const Measured = UiSchema.TaggedEnum({Sized: {height: Schema.Finite}})

const RowHeight = Component.define({
	message: Measured,
	model: Schema.Finite,
	name: 'NativeRowHeight',
	restore: false
}).make({
	init: Function.constant(60),
	parts: (p, height) => ({
		height,
		measure: p.part(el =>
			el.on('globalEvent', event => {
				if (!Schema.is(Geometry)(event) || event.onScrollGeometryChange.contentHeight <= 0) return undefined
				const next = Number.max(44, Math.ceil(event.onScrollGeometryChange.contentHeight))
				if (next === height) return undefined
				return Measured.Sized({height: next})
			})
		)
	}),
	update: {Sized: ($, input) => $.set(input.height)}
})

// A row supplied to an app-drawn scroll view still needs a List for the system swipe gesture.
export function singleRow<M, R>(h: Native.H<M>, ui: ExpoUi, row: Native.NoTextInput<M, R>) {
	return RowHeight(h, {
		view: size =>
			size
				.measure(
					ui
						.List<M>()
						.prop('modifiers', [
							{$type: 'listStyle', style: 'plain'},
							{$type: 'scrollDisabled', disabled: true},
							{$type: 'frame', height: size.height},
							{$type: 'onScrollGeometryChange'}
						])
				)
				.children(
					ui
						.Group<M>()
						.prop('modifiers', [{$type: 'listRowInsets', bottom: 0, leading: 0, top: 0, trailing: 0}, NO_SEPARATOR])
						.children(row)
				)
	})
}
