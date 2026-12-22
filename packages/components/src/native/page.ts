import type {Native} from '@effect/ui-native'

import {Array, Duration, Effect, Function, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'

import {Modifier} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {Press} from '#src/shared/model.ts'

// Expo's shared value object: Swift reads and writes `value`, the screen sets it.
type PlaceState = {
	readonly __expo_shared_object_id__: number
	readonly getValue: () => unknown
	readonly release: () => void
	readonly setValue: (input: {value: string}) => void
}

// The waits between placings, one after another, after a scroll view's id is bound: once it is on screen, then again at about 0.65, 1.4 and 2.9 s for a scroll view a slow fold rebuilt, such as the first unfold after launch, whose panel lights seconds after the hinge stops, unless the reader has moved it since.
const PLACINGS = [Duration.millis(150), Duration.millis(500), Duration.millis(750), Duration.millis(1500)]
// A frame, so SwiftUI sees the place cleared before it is set again.
const FRAME = Duration.millis(16)

declare const expo: {
	readonly modules: {readonly ExpoUI: {readonly ObservableState: new (initial: {value: string}) => PlaceState}}
}

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({Attached: {id: Schema.Int}, Placed: {}})

// Set the place after `wait`, cleared for a frame first so SwiftUI sees a change, unless the reader has scrolled to another line since.
const placeAfter = Effect.fnUntraced(function* (
	state: PlaceState,
	place: {readonly first: string; readonly value: string},
	wait: Duration.Duration
) {
	yield* Effect.sleep(wait)
	// A page whose place is its first line opens at its natural top.
	if (place.value === place.first) return
	// Only SwiftUI's own writes are undone: nothing yet, the top a rebuilt scroll view reports, or the place itself, which a scroll view built after it was set ignores without writing its own top, as the first unfold after launch does. A reader's scroll to another line stays.
	if (!Array.contains(['', place.first, place.value], state.getValue())) return
	state.setValue({value: ''})
	yield* Effect.sleep(FRAME)
	// A jump or a scroll during that frame wins over the place.
	const cleared = state.getValue()
	if (Predicate.isString(cleared) && String.isEmpty(cleared)) state.setValue({value: place.value})
})

// The shared value holding the line at the page's top. The screen's place replaces it; the reader's scrolling writes it in Swift. SwiftUI ignores the place a scroll view appears with, often writes its own top instead, and a fold can rebuild the scroll view after it was placed. So the value starts empty and takes the place a few times after the scroll view appears, each time cleared for a frame first so SwiftUI sees a change, unless the reader has scrolled to another line; only then is the page placed.
const Attach = Mount.makeStream(
	'NativePagePlace',
	{args: {first: Schema.String, value: Schema.String}},
	(_node: unknown, initial, changes) =>
		Stream.unwrap(
			Effect.gen(function* () {
				const state = yield* Effect.acquireRelease(
					Effect.sync(() => new expo.modules.ExpoUI.ObservableState({value: ''})),
					shared => Effect.sync(shared.release.bind(shared))
				)
				const placed = Stream.fromEffect(
					pipe(
						PLACINGS,
						Effect.forEach(wait => placeAfter(state, initial, wait), {concurrency: 1}),
						Effect.as(Message.Placed())
					)
				)
				const updated = changes.pipe(
					Stream.drop(1),
					Stream.map(next => {
						if (state.getValue() !== next.value) state.setValue({value: next.value})
					})
				)
				return Stream.concat(
					Stream.make(Message.Attached({id: state.__expo_shared_object_id__})),
					Stream.merge(placed, Stream.drain(updated))
				)
			})
		)
)

// The shared value once Swift holds it, and whether the page has reached its place: before that, its scroll reports are the rebuilt view's own top.
const NativePlace = Component.define({
	message: Message,
	model: Schema.Struct({id: Schema.OptionFromOptionalKey(Schema.Int), placed: Schema.Boolean}),
	name: 'PagePlace',
	restore: false
}).make({
	init: () => ({id: Option.none(), placed: false}),
	parts: (p, model) => ({
		bind: p.part((el, place: {readonly first: string; readonly value: string}) => el.onMount(Attach(place))),
		id: model.id,
		placed: model.placed
	}),
	update: {Attached: ($, event) => $.evolve({id: Option.some(event.id)}), Placed: $ => $.evolve({placed: true})}
})

// A reading page that scrolls as one document, such as a CV. Swift names its line `n` as `key:n`. The line at its top is the screen's `place`, so a fold or a rotation keeps it there to the line, and each scroll reports the new one to `moved` as a `globalEvent`.
export function anchoredPage<M>(
	h: Native.H<M>,
	ui: SwiftUI,
	options: {readonly key: string; readonly lines: readonly Leaf<M>[]; readonly moved: Press; readonly place: string}
) {
	return NativePlace(h, {
		key: options.key,
		view: field => {
			const column = ui
				.Column<M>()
				.prop('alignment', 'leading')
				.prop('spacing', 0)
				.prop('modifiers', [
					Modifier.cases.scrollTargetLayout.make({}),
					Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
				])
				.children(
					Array.map(options.lines, (line, index) =>
						ui
							.Column<M>()
							.key(`${options.key}:${index}`)
							.prop('alignment', 'leading')
							.prop('spacing', 0)
							.prop('modifiers', [
								Modifier.cases.id.make({id: `${options.key}:${index}`}),
								Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
							])
							.children(line)
					)
				)
			// The scroll view appears only once its place is bound, so one rebuilt by a fold opens at the part it was on rather than at the top.
			return field.bind(ui.Group<M>(), {first: `${options.key}:0`, value: options.place}).children(
				Option.match(field.id, {
					onNone: Function.constNull,
					onSome: id => {
						const scroll = ui.Scroll<M>().prop('modifiers', [
							// Lines of text pass under the title, where a soft edge leaves them legible enough to collide with it: the hard edge is the system's for dense text.
							Modifier.cases.scrollEdgeEffectStyle.make({edges: 'top', style: 'hard'}),
							Modifier.cases.scrollEdgeEffectStyle.make({edges: 'bottom', style: 'soft'}),
							Modifier.cases.scrollPosition.make({anchor: 'top', id})
						])
						return (field.placed ? options.moved(scroll, 'globalEvent') : scroll).children(column)
					}
				})
			)
		}
	})
}
