import {Array} from 'effect'

import type {DuoDisplayParts} from './duo.ts'
import {GLASS, command, iconModifiers, neutralTint} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'

import type {ToolbarActionOptions, ToolbarOptions} from '#src/shared/model.ts'

export type RetainedMenu = {id: string; state: DuoDisplayParts}

export function toolbarControl<M>(
	ui: ExpoUi,
	action: ToolbarActionOptions,
	choose: ToolbarOptions['choose'],
	menu?: RetainedMenu,
	look: {
		// Above the keyboard an action keeps its label beside its symbol, as a text button does.
		labelled?: boolean
		neutral?: boolean
	} = {}
) {
	if (action.menu === undefined) {
		return command<M>(ui, action, choose, {icon: look.labelled !== true, neutral: look.neutral === true})
	}
	const modifiers = [
		...iconModifiers(action.label),
		...(look.neutral === true ? [neutralTint] : Array.empty()),
		{$type: 'disabled', disabled: action.disabled === true}
	]
	if (menu?.id === action.id) {
		return menu.state
			.dismiss(ui.Popover<M>().key(action.id).prop('isPresented', menu.state.chooserOpen), 'isPresentedChange')
			.children(
				ui
					.Slot<M>()
					.prop('name', 'trigger')
					.children(
						menu.state.present(
							ui
								.Button<M>()
								.prop('label', action.label)
								.prop('systemImage', action.nativeSymbol ?? action.symbol)
								.prop('modifiers', modifiers),
							'buttonPress',
							!menu.state.chooserOpen
						)
					),
				ui
					.Slot<M>()
					.prop('name', 'popover')
					.children(
						ui
							.Scroll<M>()
							.prop('modifiers', [{$type: 'frame', maxHeight: 360}])
							.children(
								ui
									.Column<M>()
									.prop('spacing', 8)
									.prop('modifiers', [{$type: 'padding', all: 12}])
									.children(
										Array.map(action.menu ?? [], item =>
											menu.state.present(command<M>(ui, item, choose), 'buttonPress', false)
										)
									)
							)
					)
			)
	}
	return ui
		.Menu<M>()
		.key(action.id)
		.prop('label', action.label)
		.prop('systemImage', action.nativeSymbol ?? action.symbol)
		.prop('modifiers', modifiers)
		.children(Array.map(action.menu, item => command<M>(ui, item, choose)))
}

// A split view's sidebar on the open Duo has no bottom bar of iOS's to hold the list's buttons, so they stand in a glass capsule at its foot.
export function glassToolbar<M>(ui: ExpoUi, toolbar: ToolbarOptions, menu?: RetainedMenu) {
	return ui
		.Stack<M>()
		.prop('spacing', 0)
		.prop('modifiers', [GLASS])
		.children(
			Array.map(toolbar.actions, action => toolbarControl<M>(ui, action, toolbar.choose, menu, {neutral: true}))
		)
}
