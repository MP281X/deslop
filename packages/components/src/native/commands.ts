import {Array, Option, Schema} from 'effect'

import {PlatformColor} from 'react-native'

import {confirmFrom} from './confirmation.ts'
import type {AnchoredConfirmation} from './confirmation.ts'
import {Modifier} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {checkedActions} from '#src/shared/model.ts'
import type {ToolbarActionOptions, ToolbarMenuItemOptions, ToolbarOptions} from '#src/shared/model.ts'

type ButtonPress = typeof ButtonPress.Type
const ButtonPress = Schema.Struct({target: Schema.Finite, timeStamp: Schema.Finite})

export function iconModifiers(label: string) {
	return [
		Modifier.cases.labelStyle.make({style: 'iconOnly'}),
		Modifier.cases.accessibilityLabel.make({label}),
		Modifier.cases.frame.make({height: Option.some(44), width: Option.some(44)})
	]
}

// A swiped action's fill: red for what can't be undone, the app's tint for any other, as Mail fills its own.
function swipeTint(item: ToolbarMenuItemOptions, tint: Option.Option<string>) {
	if (item.destructive === true) return Option.some(Modifier.cases.tint.make({tint: PlatformColor('systemRed')}))
	return Option.map(tint, found => Modifier.cases.tint.make({tint: found}))
}

export function command<M>(
	ui: SwiftUI,
	item: ToolbarMenuItemOptions & {nativeSymbol?: ToolbarActionOptions['nativeSymbol']},
	choose: ToolbarOptions['choose'],
	look: {icon?: boolean; neutral?: boolean; swiped?: {readonly tint: Option.Option<string>}} = {}
) {
	const neutral = look.neutral === true ? [neutralTint] : Array.empty<Modifier>()
	if (item.checked !== undefined) {
		return choose(
			// A menu's choice as the system draws it: every label in one column, the system's check beside the chosen one.
			ui
				.Toggle<M>()
				.key(item.id)
				.prop('label', item.label)
				.prop('systemImage', item.nativeSymbol ?? item.symbol)
				.prop('isOn', item.checked)
				.prop('modifiers', [Modifier.cases.disabled.make({disabled: item.disabled === true})]),
			'isOnChange',
			() => (item.disabled === true ? Option.none() : Option.some(item.id))
		)
	}
	return choose(
		ui
			.Button<M>()
			.key(item.id)
			.prop('label', item.label)
			.prop('systemImage', item.nativeSymbol ?? item.symbol)
			// A destructive role in a swipe lets UIKit take the row out at once, before the confirmation, so the later removal finds one row fewer than the list holds: the swipe takes the red tint alone.
			.prop('buttonRole', item.destructive === true && look.swiped === undefined ? 'destructive' : undefined)
			.prop('modifiers', [
				...(look.icon === true ? iconModifiers(item.label) : Array.empty()),
				...(item.destructive === true && look.swiped === undefined
					? [
							Modifier.cases.foregroundStyle.make({style: PlatformColor('systemRed')}),
							Modifier.cases.tint.make({tint: PlatformColor('systemRed')})
						]
					: neutral),
				...Option.toArray(Option.flatMap(Option.fromUndefinedOr(look.swiped), swiped => swipeTint(item, swiped.tint))),
				Modifier.cases.disabled.make({disabled: item.disabled === true})
			]),
		'buttonPress',
		payload => {
			if (Schema.is(ButtonPress)(payload) && item.disabled !== true) return Option.some(item.id)
			return Option.none()
		}
	)
}

// A list row's actions where iOS's own lists keep them: under a trailing swipe, where a full swipe runs the first, and under a long press. The row carries its selection tag, so it still opens on a tap. While one of them is `pending` on this row, the row (drawn with `row`'s own `pending`) waits in place and offers none.
export function swipeRow<M>(
	ui: SwiftUI,
	options: {
		readonly actions: readonly ToolbarMenuItemOptions[]
		readonly choose: ToolbarOptions['choose']
		// The question a destructive action asks, grown out of this row when it asks.
		readonly confirmation?: AnchoredConfirmation | undefined
		readonly content: Leaf<M>
		readonly id: string
		readonly pending?: boolean | undefined
		// The app's accent, which fills each action that isn't destructive.
		readonly tint?: string | undefined
	}
) {
	if (Array.isReadonlyArrayEmpty(checkedActions(options.actions))) return options.content
	const items =
		options.pending === true ? Array.map(options.actions, item => ({...item, disabled: true})) : options.actions
	return ui
		.Swipe<M>()
		.key(options.id)
		.prop('modifiers', [
			Modifier.cases.tag.make({tag: options.id}),
			Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
		])
		.children(
			ui.ContextMenu<M>().children(
				ui
					.Slot<M>()
					.prop('name', 'trigger')
					.children(
						options.confirmation === undefined
							? options.content
							: confirmFrom<M>(ui, options.content, options.confirmation)
					),
				ui
					.Slot<M>()
					.prop('name', 'items')
					.children(Array.map(items, item => command<M>(ui, item, options.choose)))
			),
			ui
				.Slot<M>()
				.prop('name', 'actions')
				.prop('extraProps', {allowsFullSwipe: true, edge: 'trailing'})
				.children(
					Array.map(items, item =>
						command<M>(ui, item, options.choose, {swiped: {tint: Option.fromUndefinedOr(options.tint)}})
					)
				)
		)
}
