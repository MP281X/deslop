import {Array, Effect, Equal, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {listStyle, navigationBarTitleDisplayMode, navigationTitle} from '@expo/ui/swift-ui/modifiers'
import {Component, Mount, UiSchema} from 'effect/ui'

type QueryState = {
	readonly __expo_shared_object_id__: number
	readonly getValue: () => unknown
	readonly release: () => void
	readonly setValue: (input: {value: string}) => void
}

const Message = UiSchema.TaggedEnum({Attached: {id: Schema.Int}, Focused: {focused: Schema.Boolean}})
type Focus = typeof Focus.Type
const Focus = Schema.Struct({searchFocused: Schema.Struct({focused: Schema.Boolean})})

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
						if (typed !== undefined) {
							pending.set(node, Array.drop(edits, typed + 1))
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

export const NativeField = Component.define({
	message: Message,
	model: Schema.Struct({focused: Schema.Boolean, id: Schema.OptionFromOptionalKey(Schema.Int)}),
	name: 'SearchField',
	restore: false
}).make({
	init: () => ({focused: false, id: Option.none()}),
	parts: (p, state) => ({
		bind: p.part((el, value: string) =>
			el
				.onMount(
					pipe(
						Attach({value}),
						Mount.map(id => Message.Attached({id}))
					)
				)
				.on('globalEvent', event => {
					if (Schema.is(Focus)(event)) return Message.Focused({focused: event.searchFocused.focused})
					return undefined
				})
		),
		id: state.id,
		// The open Duo's split view has no bottom bar for its sidebar: the field is the drawer under the sidebar's title there. Either field takes the `query` the list is filtered by again when a fold draws it anew.
		modifiers: (title: string, prompt: string, sidebar: boolean, query = '') => {
			// The title and grouped sections of Apple's standard layout, drawn before the field attaches so only the field arrives later.
			const heading = [
				navigationTitle(title),
				navigationBarTitleDisplayMode('large'),
				listStyle('insetGrouped'),
				{$type: 'keyboardDismiss'}
			]
			return Option.match(state.id, {
				onNone: () => heading,
				onSome: id => [
					...heading,
					{$type: 'searchable', placement: sidebar ? 'toolbar' : 'automatic', prompt, text: id},
					{$type: 'searchFocused', focused: state.focused},
					{$type: 'keptSearch', query, shrinks: !sidebar},
					...(sidebar
						? Array.empty()
						: [{$type: 'searchToolbarBehavior', behavior: 'minimize'}, {$type: 'bottomBarSearch'}])
				]
			})
		}
	}),
	update: {
		Attached: ($, event) => $.evolve({id: Option.some(event.id)}),
		Focused: ($, event) => $.evolve({focused: event.focused})
	}
})
