import {Array, Option} from 'effect'

import {command, titledLabel} from './commands.ts'
import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {Control} from '#src/shared/model.ts'
import type {ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'

// An action in a toolbar, as its SF Symbol and its word in one glass button, where the system would draw the symbol alone. An overflow, whose ellipsis everyone reads, draws the symbol alone.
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
	const overflow = Option.contains(symbol, 'ellipsis')
	return ui
		.Menu<M>()
		.key(action.id)
		.prop('modifiers', [
			Modifier.cases.accessibilityLabel.make({label: action.label}),
			...(look.neutral === true ? [neutralTint] : Array.empty()),
			Modifier.cases.disabled.make({disabled: action.disabled})
		])
		.children(
			ui
				.Slot<M>()
				.prop('name', 'label')
				.children(overflow ? ui.Image<M>().prop('systemName', 'ellipsis') : titledLabel<M>(ui, action.label, symbol)),
			...Array.map(action.items, item => command<M>(ui, item, choose))
		)
}
