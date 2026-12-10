import type {Native} from '@effect/ui-native'

import {Array, Equal, Option, Predicate, Schema, Stream} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import {Modifier} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {ToolbarOptions} from '#src/shared/model.ts'

export type RangeOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly ranges: readonly string[]
	readonly selected: string
}

type Range = typeof Range.Type
const Range = Schema.Struct({ranges: Schema.Array(Schema.String), selected: Schema.String})

// The range a screen draws over, left by `rangeRow` as its list renders: the menu belongs among the screen's actions, so the toolbar that draws it follows the range itself rather than the column's first render.
const rangeRegistry = AtomRegistry.make()
const rangeAtom = Atom.keepAlive(Atom.make(Option.none<Range>()))
const rangeStream = AtomRegistry.toStream(rangeRegistry, rangeAtom)

// The choice each range's menu sends, kept outside the atom so a new screen's handler does not redraw the menu.
const choice: {current: Option.Option<ToolbarOptions['choose']>} = {current: Option.none()}

export function placeRange(options: RangeOptions) {
	choice.current = Option.some(options.choose)
	const next = Option.some({ranges: [...options.ranges], selected: options.selected})
	if (Equal.equals(rangeRegistry.get(rangeAtom), next)) return
	rangeRegistry.set(rangeAtom, next)
}

const RangeMessage = UiSchema.TaggedEnum({Changed: {range: Schema.Option(Range)}})

const RangeModel = Component.define({
	message: RangeMessage,
	model: Schema.Option(Range),
	name: 'DesignRange',
	restore: false
}).make({
	init: () => rangeRegistry.get(rangeAtom),
	parts: (_p, range) => ({range}),
	subscriptions: () => [
		Subscription.make(
			'DesignRange',
			Stream.map(rangeStream, next => RangeMessage.Changed({range: next}))
		)
	],
	update: {Changed: ($, message) => $.set(message.range)}
})

// The split that follows the range: its list leaves the range as it renders, and the columns redraw the menu in the app's toolbar. The menu is the system's, the chosen range as its label over a stock inline picker that checks it.
export function rangeLayout<M, R = never>(
	h: Native.H<M>,
	ui: SwiftUI,
	view: (menu: Option.Option<Native.NoTextInput<M>>) => View.Content<M, R>
) {
	// RangeModel's own content carries the same requirements, which NoTextInput alone does not narrow to.
	return RangeModel(h, {
		key: 'range',
		view: state =>
			view(
				Option.map(state.range, options => {
					const picker = ui
						.Picker<M>()
						.key('range')
						.prop('label', 'Range')
						.prop('selection', options.selected)
						.prop('modifiers', [
							Modifier.cases.pickerStyle.make({style: 'inline'}),
							Modifier.cases.labelsHidden.make({})
						])
						.children(
							ui
								.Slot<M>()
								.prop('name', 'content')
								.children(
									Array.map(options.ranges, range =>
										ui
											.Text<M>()
											.key(range)
											.prop('text', range)
											.prop('modifiers', [Modifier.cases.tag.make({tag: range})])
									)
								)
						)
					const chosen = Option.match(choice.current, {
						onNone: () => picker,
						onSome: found =>
							found(picker, 'selectionChange', event =>
								Predicate.hasProperty(event, 'selection') && Predicate.isString(event.selection)
									? Option.some(event.selection)
									: Option.none()
							)
					})
					return ui
						.Menu<M>()
						.prop('label', options.selected)
						.prop('systemImage', 'clock')
						.prop('modifiers', [Modifier.cases.accessibilityLabel.make({label: `Range: ${options.selected}`})])
						.children(chosen)
				})
			)
	})
}
