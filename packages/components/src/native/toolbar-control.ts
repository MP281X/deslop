import type {Native} from '@effect/ui-native'

import {Array, Option, pipe} from 'effect'

import type {DuoDisplayParts} from './duo.ts'
import {GLASS, command, iconModifiers, neutralTint} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'

import type {ToolbarActionOptions, ToolbarOptions} from '#src/shared/model.ts'

export type RetainedMenu = {id: string; state: DuoDisplayParts}

export function toolbarControl<M>(
	ui: ExpoUi,
	action: ToolbarActionOptions,
	choose: ToolbarOptions['choose'],
	look: {
		// Above the keyboard an action keeps its label beside its symbol, as a text button does.
		labelled?: boolean
		menu?: RetainedMenu | undefined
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
	return pipe(
		Option.fromUndefinedOr(look.menu),
		Option.filter(menu => menu.id === action.id),
		Option.match({
			onNone: () =>
				ui
					.Menu<M>()
					.key(action.id)
					.prop('label', action.label)
					.prop('systemImage', action.nativeSymbol ?? action.symbol)
					.prop('modifiers', modifiers)
					.children(Array.map(action.menu ?? [], item => command<M>(ui, item, choose))),
			onSome: menu =>
				menu.state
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
		})
	)
}

// A split view's sidebar on the open Duo has no bottom bar of iOS's to hold the list's buttons, so they stand in a glass capsule at its foot.
export function glassToolbar<M>(ui: ExpoUi, toolbar: ToolbarOptions, options: {menu?: RetainedMenu | undefined}) {
	return ui
		.Stack<M>()
		.prop('spacing', 0)
		.prop('modifiers', [GLASS])
		.children(
			Array.map(toolbar.actions, action =>
				toolbarControl<M>(ui, action, toolbar.choose, {menu: options.menu, neutral: true})
			)
		)
}

// A menu that picks one of its choices, each drawn with `choice`: the system checks the chosen one, and every label keeps the same column. Its face is the label and symbol, or the drawing given.
export function choiceMenu<M>(
	ui: ExpoUi,
	options: {
		readonly choices: readonly Native.NoTextInput<M>[]
		readonly description?: string | undefined
		readonly face?: Native.NoTextInput<M> | undefined
		readonly key: string
		readonly label: string
		readonly symbol?: string | undefined
	}
) {
	return ui
		.Menu<M>()
		.key(options.key)
		.prop('label', options.label)
		.prop('systemImage', options.face === undefined ? options.symbol : undefined)
		.prop('modifiers', [
			...(options.description === undefined
				? Array.empty()
				: [{$type: 'accessibilityLabel', label: options.description}]),
			neutralTint,
			// Its label keeps one line, as the system's controls do.
			{$type: 'lineLimit', limit: 1}
		])
		.children(
			options.face !== undefined && ui.Slot<M>().prop('name', 'label').children(options.face),
			...options.choices
		)
}
