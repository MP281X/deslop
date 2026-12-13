import {Array} from 'effect'

import {command, iconModifiers, symbolOf} from './commands.ts'
import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'

import {Control} from '#src/shared/model.ts'
import type {ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'

export function toolbarControl<M>(
	ui: SwiftUI,
	action: ToolbarAction,
	choose: ToolbarOptions['choose'],
	look: {neutral?: boolean} = {}
) {
	if (!Control.isAnyOf(['Menu'])(action)) {
		return command<M>(ui, action, choose, {icon: true, neutral: look.neutral === true})
	}
	return ui
		.Menu<M>()
		.key(action.id)
		.prop('label', action.label)
		.prop('systemImage', symbolOf(action))
		.prop('modifiers', [
			...iconModifiers(action.label),
			...(look.neutral === true ? [neutralTint] : Array.empty()),
			Modifier.cases.disabled.make({disabled: action.disabled})
		])
		.children(Array.map(action.items, item => command<M>(ui, item, choose)))
}
