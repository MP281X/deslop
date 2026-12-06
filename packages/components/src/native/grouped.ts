import type {Native} from '@effect/ui-native'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {buttonStyle, font, foregroundStyle, frame, lineLimit, listStyle} from '@expo/ui/swift-ui/modifiers'

import {KEPT_ROW, defaultSystem, neutralTint} from './expo-ui.ts'

export const system = defaultSystem(expoUiPackage)
export type PhoneHost = Native.H<never>

export const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

export function text(value: string, modifiers: readonly object[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

// A titled section of the grouped list; its rows go in the section's content slot.
export function section(key: string, title: string, rows: Native.NoTextInput<never>, footer?: string) {
	return system
		.Section<never>()
		.key(key)
		.prop('title', title)
		.children(
			system.Slot<never>().prop('name', 'content').children(rows),
			footer !== undefined && system.Slot<never>().prop('name', 'footer').children(text(footer))
		)
}

// A list's place, kept under its key when a fold or a rotation draws it anew, and the row it opens at, by its section's and its own place in the list.
export function keptScroll(key: string, at?: {readonly item: number; readonly section: number}) {
	return {$type: 'keptScroll', item: at?.item ?? -1, key, section: at?.section ?? -1}
}

// A page's own list: its sections, in the grouped style of Settings, opened at the row `at` when given.
export function page(
	key: string,
	sections: Native.NoTextInput<never>,
	at?: {readonly item: number; readonly section: number}
) {
	return system
		.List<never>()
		.key(key)
		.prop('modifiers', [listStyle('insetGrouped'), keptScroll(key, at)])
		.children(sections)
}

// A title over its secondary line, leading in the row.
export function titled(title: string, line: string, lines = 2) {
	return system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
		.children(
			text(title, [font({textStyle: 'body'}), lineLimit(lines)]),
			line !== '' && text(line, [font({textStyle: 'footnote'}), SECONDARY, lineLimit(1)])
		)
}

// The system's bordered button, in the neutral tint.
export function bordered(label: string, modifiers: readonly object[] = []) {
	return system
		.Button<never>()
		.prop('label', label)
		.prop('modifiers', [buttonStyle('bordered'), neutralTint, ...modifiers])
}

// A title and its line beside the action that mends it, when it has one.
export function waitingRow(key: string, title: string, line: string, action?: Native.NoTextInput<never>) {
	return system
		.Stack<never>()
		.key(key)
		.prop('spacing', 12)
		.prop('modifiers', [KEPT_ROW])
		.children(titled(title, line), action)
}
