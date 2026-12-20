import {Array, Option} from 'effect'

import {command, titledLabel} from './commands.ts'
import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {Control} from '#src/shared/model.ts'
import type {ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'

// An action in a toolbar, as its SF Symbol and its word in one glass button, where the system would draw the symbol alone. An overflow, whose ellipsis everyone reads, is the system's own labelled menu, so the rail draws the symbol and VoiceOver reads the word.
export function toolbarControl<M>(
	ui: SwiftUI,
	action: ToolbarAction,
	choose: ToolbarOptions['choose'],
	look: {neutral?: boolean} = {}
) {
	if (!Control.isAnyOf(['Menu'])(action)) {
		return command<M>(ui, action, choose, {neutral: look.neutral === true, titled: true})
	}
	const symbol = Option.orElse(action.nativeSymbol, () => action.symbol)
	const items = Array.map(action.items, item => command<M>(ui, item, choose))
	const modifiers = [
		Modifier.cases.accessibilityLabel.make({label: action.label}),
		...(look.neutral === true ? [neutralTint] : Array.empty()),
		Modifier.cases.disabled.make({disabled: action.disabled})
	]
	if (Option.contains(symbol, 'ellipsis')) {
		return ui
			.Menu<M>()
			.key(action.id)
			.prop('label', action.label)
			.prop('systemImage', 'ellipsis')
			.prop('modifiers', modifiers)
			.children(...items)
	}
	return ui
		.Menu<M>()
		.key(action.id)
		.prop('modifiers', modifiers)
		.children(
			ui
				.Slot<M>()
				.prop('name', 'label')
				.children(titledLabel<M>(ui, action.label, symbol)),
			...items
		)
}
