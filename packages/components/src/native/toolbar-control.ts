import {Array} from 'effect'

import {TITLE_AND_ICON, command, symbolOf} from './commands.ts'
import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {Control} from '#src/shared/model.ts'
import type {ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'

// An action in a toolbar, as its SF Symbol and its word in one glass button, where the system would draw the symbol alone.
export function toolbarControl<M>(
	ui: SwiftUI,
	action: ToolbarAction,
	choose: ToolbarOptions['choose'],
	look: {neutral?: boolean} = {}
) {
	if (!Control.isAnyOf(['Menu'])(action)) {
		return command<M>(ui, action, choose, {neutral: look.neutral === true, titled: true})
	}
	return ui
		.Menu<M>()
		.key(action.id)
		.prop('label', action.label)
		.prop('systemImage', symbolOf(action))
		.prop('modifiers', [
			TITLE_AND_ICON,
			...(look.neutral === true ? [neutralTint] : Array.empty()),
			Modifier.cases.disabled.make({disabled: action.disabled})
		])
		.children(Array.map(action.items, item => command<M>(ui, item, choose)))
}
