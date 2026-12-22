import {Number, Array, Effect, Equal, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'

type QueryState = {
	readonly __expo_shared_object_id__: number
	readonly getValue: () => unknown
	readonly release: () => void
	readonly setValue: (input: {value: string}) => void
}

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({Attached: {id: Schema.Int}})

declare const expo: {
	readonly modules: {readonly ExpoUI: {readonly ObservableState: new (initial: {value: string}) => QueryState}}
}
// A native field may have typed several more characters before Effect renders its first edit.
const pending = new WeakMap<object, readonly string[]>()
export function nativeEdit(node: object, value: string) {
	pending.set(node, Array.append(pending.get(node) ?? [], value))
}
const Attach = Mount.makeStream('NativeSearch', {args: {value: Schema.String}}, (node: unknown, initial, changes) =>
	Stream.unwrap(
		Effect.gen(function* () {
			const state = yield* Effect.acquireRelease(
				Effect.sync(() => new expo.modules.ExpoUI.ObservableState(initial)),
				shared => Effect.sync(shared.release.bind(shared))
			)
			const updated = changes.pipe(
				Stream.drop(1),
				Stream.map(next => {
					if (Predicate.isObject(node)) {
						const edits = pending.get(node) ?? []
						const typed = Option.getOrUndefined(Array.findFirstIndex(edits, Equal.equals(next.value)))
						if (Predicate.isNotUndefined(typed)) {
							pending.set(node, Array.drop(edits, Number.increment(typed)))
							return
						}
						pending.delete(node)
					}
					if (state.getValue() !== next.value) state.setValue(next)
				})
			)
			return Stream.concat(Stream.make(state.__expo_shared_object_id__), Stream.drain(updated))
		})
	)
)

// A field's text as Expo's shared text object, which the field edits in place and the screen's value replaces.
export const NativeField = Component.define({
	message: Message,
	model: Schema.OptionFromOptionalKey(Schema.Int),
	name: 'SearchField',
	restore: false
}).make({
	init: () => Option.none(),
	parts: (p, id) => ({
		bind: p.part((el, value: string) =>
			el.onMount(
				pipe(
					Attach({value}),
					Mount.map(attached => Message.Attached({id: attached}))
				)
			)
		),
		id
	}),
	update: {Attached: ($, event) => $.set(Option.some(event.id))}
})
