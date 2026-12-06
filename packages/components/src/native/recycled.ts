import type {Native} from '@effect/ui-native'

import {Array, Equal, Function, HashMap, Number, Option, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'

import type {ExpoUi} from './expo-ui.ts'

type Range = typeof Range.Type
const Range = Schema.Struct({first: Schema.Int, last: Schema.Int, revision: Schema.Int})
type Keys = typeof Keys.Type
const Keys = Schema.Struct({keys: Schema.Array(Schema.String)})
const Message = UiSchema.TaggedEnum({Source: {}, Window: Range.fields})
const Window = Component.define({
	message: Message,
	model: Schema.Struct({capacity: Schema.Int, first: Schema.Int, ...Keys.fields, revision: Schema.Int}),
	name: 'SwiftListWindow',
	props: Keys,
	restore: false
}).make({
	init: $ => ({capacity: 21, first: 0, keys: $.props.keys, revision: 0}),
	parts: (p, state) => ({
		...state,
		watch: p.part(el =>
			el.on('windowChange', event => {
				if (Schema.is(Range)(event) && event.first >= 0 && event.last >= event.first) {
					return Message.Window(event)
				}
				return undefined
			})
		)
	}),
	subscriptions: $ => [
		!Equal.equals($.props.keys, $.model.keys) && Subscription.make('source', Stream.succeed(Message.Source()))
	],
	update: {
		Source: $ => $.evolve({keys: $.props.keys, revision: $.model.revision + 1}),
		Window: ($, event) => {
			if (event.revision !== $.model.revision) return $.model
			return $.evolve({
				capacity: Number.max($.model.capacity, event.last - event.first + 21),
				first: Number.max(0, event.first - 10)
			})
		}
	}
})

// Keep a row's mounted children when it moves; only windows from the current source may fill its slots.
export function recycled<M, T>(
	h: Native.H<M>,
	ui: ExpoUi,
	items: readonly T[],
	key: (item: T) => string,
	draw: (item: T) => Native.NoTextInput<M>,
	bind: (data: ReturnType<typeof ui.Data<M>>) => ReturnType<typeof ui.Data<M>> = Function.identity
) {
	const keys = Array.map(items, key)
	const byKey = HashMap.fromIterable(Array.map(items, item => [key(item), item] as const))
	return Window(h, {
		key: 'rows',
		props: {keys},
		view: window => {
			const capacity = Number.min(window.keys.length, window.capacity)
			const first = Number.min(window.first, window.keys.length - capacity)
			return window
				.watch(
					bind(
						ui
							.Data<M>()
							.prop('itemKeys', window.keys)
							.prop('revision', window.revision)
							.prop('estimatedItemSize', 72)
							// Rows come and go with the system's animation; sliding the window over the same rows is not a change.
							.prop('modifiers', [{$type: 'animation', animatedValue: window.revision, animation: {type: 'default'}}])
					)
				)
				.children(
					ui.Pool<M>().children(
						capacity > 0 &&
							Array.makeBy(capacity, slot => {
								const index = first + ((slot - (first % capacity) + capacity) % capacity)
								return pipe(
									Array.get(window.keys, index),
									Option.map(id =>
										ui
											.Item<M>()
											.key(id)
											.prop('itemKey', id)
											.prop('revision', window.revision)
											.prop('index', index)
											.children(pipe(HashMap.get(byKey, id), Option.map(draw), Option.getOrUndefined))
									),
									Option.getOrUndefined
								)
							})
					)
				)
		}
	})
}

export function systemText<M>(ui: ExpoUi, text: string, textStyle: string) {
	return ui
		.Text<M>()
		.prop('text', text)
		.prop('modifiers', [{$type: 'font', textStyle}])
}
