import type {Native} from '@effect/ui-native'

import {Function, Option, Schema} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {
	buttonBorderShape,
	buttonStyle,
	controlSize,
	fixedSize,
	font,
	foregroundStyle,
	frame,
	lineLimit,
	listStyle
} from '@expo/ui/swift-ui/modifiers'
import {Component, UiSchema} from 'effect/ui'

import {KEPT_ROW, defaultSystem, neutralTint} from './expo-ui.ts'
import type {Modifier} from './host.ts'

export const system = defaultSystem(expoUiPackage)
export type PhoneHost = Native.H<never>

export const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

export function text(value: string, modifiers: readonly Modifier[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

// A titled section of the grouped list; its rows go in the section's content slot.
export function section(key: string, title: string, rows: Native.NoTextInput<never>) {
	return system
		.Section<never>()
		.key(key)
		.prop('title', title)
		.children(system.Slot<never>().prop('name', 'content').children(rows))
}

// A list's place, kept under its key when a fold or a rotation draws it anew, and the row it opens at, by its section's and its own place in the list; each new `reveal.request` scrolls the section `reveal.section` to the top.
export function keptScroll(
	key: string,
	options: {
		readonly at?: {readonly item: number; readonly section: number} | undefined
		readonly reveal?: {readonly request: number; readonly section: number} | undefined
	}
) {
	return {
		$type: 'keptScroll',
		item: options.at?.item ?? -1,
		key,
		reveal: options.reveal?.request ?? 0,
		revealSection: options.reveal?.section ?? -1,
		section: options.at?.section ?? -1
	}
}

const RevealMessage = UiSchema.TaggedEnum({Revealed: {}})

// How many times a tap has asked the list to scroll to a section of its own, for `keptScroll`'s reveal.
export const RevealState = Component.define({
	message: RevealMessage,
	model: Schema.Int,
	name: 'DeslopReveal',
	restore: false
}).make({
	init: Function.constant(0),
	parts: (p, request) => ({press: p.part((el, event: string) => el.on(event, RevealMessage.Revealed())), request}),
	update: {Revealed: $ => $.set($.model + 1)}
})

// A page's own list: its sections, in the grouped style of Settings, opened at the row `at` when given.
export function page(
	key: string,
	sections: Native.NoTextInput<never>,
	at: Option.Option<{readonly item: number; readonly section: number}>
) {
	return system
		.List<never>()
		.key(key)
		.prop('modifiers', [listStyle('insetGrouped'), keptScroll(key, {at: Option.getOrUndefined(at)})])
		.children(sections)
}

// A title over its secondary line, leading in the row, each on one line; reading text, such as a rule, passes its own cap.
export function titled(title: string, line: string, lines = 1) {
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

// The system's bordered button, in the neutral tint, compact as the App Store's GET, its label on one line: it sits on its row's own line.
export function bordered(label: string, modifiers: readonly Modifier[] = []) {
	return system
		.Button<never>()
		.prop('label', label)
		.prop('modifiers', [
			buttonStyle('bordered'),
			buttonBorderShape('capsule'),
			controlSize('small'),
			neutralTint,
			lineLimit(1),
			fixedSize({horizontal: true}),
			...modifiers
		])
}

// A title and its line beside the action that mends it, when it has one.
export function waitingRow(key: string, title: string, line: string, action: Option.Option<Native.NoTextInput<never>>) {
	return system
		.Stack<never>()
		.key(key)
		.prop('spacing', 12)
		.prop('modifiers', [KEPT_ROW])
		.children(titled(title, line), ...Option.toArray(action))
}
