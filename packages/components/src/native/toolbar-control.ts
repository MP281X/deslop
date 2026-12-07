import {Array} from 'effect'

import {command, iconModifiers, neutralTint} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'

import type {ToolbarActionOptions, ToolbarOptions} from '#src/shared/model.ts'

export function toolbarControl<M>(
	ui: ExpoUi,
	action: ToolbarActionOptions,
	choose: ToolbarOptions['choose'],
	look: {neutral?: boolean} = {}
) {
	if (action.menu === undefined) {
		return command<M>(ui, action, choose, {icon: true, neutral: look.neutral === true})
	}
	return ui
		.Menu<M>()
		.key(action.id)
		.prop('label', action.label)
		.prop('systemImage', action.nativeSymbol ?? action.symbol)
		.prop('modifiers', [
			...iconModifiers(action.label),
			...(look.neutral === true ? [neutralTint] : Array.empty()),
			{$type: 'disabled', disabled: action.disabled === true}
		])
		.children(Array.map(action.menu, item => command<M>(ui, item, choose)))
}
