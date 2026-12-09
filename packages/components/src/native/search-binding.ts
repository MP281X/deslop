import type {Native} from '@effect/ui-native'

import {Array, Effect, Equal, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {listStyle, scrollEdgeEffectStyle} from '@expo/ui/swift-ui/modifiers'
import {Component, Mount, UiSchema} from 'effect/ui'

import type {SwiftUIPropsEncoded} from './host.ts'
import type {SwiftUIViewsEncoded} from './view-props.ts'

import type {Press} from '#src/shared/model.ts'

export type ListElement<M> = Native.ViewElement<
	M,
	never,
	Record<string, unknown>,
	string,
	SwiftUIPropsEncoded<SwiftUIViewsEncoded['List']>
>

type QueryState = {
	readonly __expo_shared_object_id__: number
	readonly getValue: () => unknown
	readonly release: () => void
	readonly setValue: (input: {value: string}) => void
}

const Message = UiSchema.TaggedEnum({Attached: {id: Schema.Int}})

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

// A list's search, as Mail's: the system's field, at the bottom of the iPhone, its text the screen's `query`. Each edit reaches `input` as a `searchText` event with its `value`; `scopes` are the choices under the field while it searches, such as Operations and Logs, each reaching `choose` as a `searchScope` event with its `value`.
export type SearchOptions<M> = {
	readonly host: Native.H<M>
	readonly input: Press
	readonly prompt: string
	readonly query: string
	readonly scopes?:
		| {
				readonly choose: Press
				readonly options: readonly {readonly id: string; readonly label: string}[]
				readonly selected: string
		  }
		| undefined
}

// The list with its search: the field binds to the screen's query once it attaches, and hears each edit and each scope chosen.
export function searchable<M>(list: ListElement<M>, search: SearchOptions<M>, rows: Native.NoTextInput<M>) {
	return NativeField(search.host, {
		key: 'search',
		view: field => {
			const scopes = Option.fromUndefinedOr(search.scopes)
			const searching = Option.match(field.id, {
				onNone: () => list,
				// The field takes the shared text object's numeric id, absent until it attaches.
				onSome: text =>
					list.prop('modifiers', [
						listStyle('insetGrouped'),
						scrollEdgeEffectStyle('soft', 'vertical'),
						{$type: 'searchable', placement: 'automatic', prompt: search.prompt, text},
						...Option.toArray(
							Option.map(scopes, found => ({
								$type: 'searchScopes',
								scopes: Array.map(found.options, option => ({id: option.id, label: option.label})),
								selected: found.selected
							}))
						)
					])
			})
			const scoped = Option.match(scopes, {
				onNone: () => searching,
				onSome: found => found.choose(searching, 'searchScope')
			})
			return field.bind(search.input(scoped, 'searchText'), search.query).children(rows)
		}
	})
}
