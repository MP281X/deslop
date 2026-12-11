import {Array, Option, Schema} from 'effect'

import {PlatformColor} from 'react-native'

import {Modifier} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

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

export function command<M>(
	ui: SwiftUI,
	item: ToolbarMenuItemOptions & {nativeSymbol?: ToolbarActionOptions['nativeSymbol']},
	choose: ToolbarOptions['choose'],
	look: {icon?: boolean; neutral?: boolean; swiped?: boolean} = {}
) {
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
			.prop('buttonRole', item.destructive === true && look.swiped !== true ? 'destructive' : undefined)
			.prop('modifiers', [
				...(look.icon === true ? iconModifiers(item.label) : Array.empty()),
				...(look.neutral === true ? [neutralTint] : Array.empty()),
				...(look.swiped === true && item.destructive === true
					? [Modifier.cases.tint.make({tint: PlatformColor('systemRed')})]
					: Array.empty()),
				Modifier.cases.disabled.make({disabled: item.disabled === true})
			]),
		'buttonPress',
		payload => {
			if (Schema.is(ButtonPress)(payload) && item.disabled !== true) return Option.some(item.id)
			return Option.none()
		}
	)
}

// A list row's actions where iOS's own lists keep them: under a trailing swipe, where a full swipe runs the first, and under a long press. The row carries its selection tag, so it still opens on a tap.
export function swipeRow<M>(
	ui: SwiftUI,
	id: string,
	content: Leaf<M>,
	items: readonly ToolbarMenuItemOptions[],
	choose: ToolbarOptions['choose']
) {
	if (Array.isReadonlyArrayEmpty(items)) return content
	return ui
		.Swipe<M>()
		.key(id)
		.prop('modifiers', [
			Modifier.cases.tag.make({tag: id}),
			Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
		])
		.children(
			ui.ContextMenu<M>().children(
				ui.Slot<M>().prop('name', 'trigger').children(content),
				ui
					.Slot<M>()
					.prop('name', 'items')
					.children(Array.map(items, item => command<M>(ui, item, choose)))
			),
			ui
				.Slot<M>()
				.prop('name', 'actions')
				.prop('extraProps', {allowsFullSwipe: true, edge: 'trailing'})
				.children(Array.map(items, item => command<M>(ui, item, choose, {swiped: true})))
		)
}
