import type {Native} from '@effect/ui-native'

import {Option, pipe} from 'effect'

import type {SwiftUI} from './swift-ui.ts'

import type {SheetOptions} from '#src/shared/model.ts'

// A sheet's destructive action asks first, as the system's alert over it: Cancel, then the action in red.
function confirmationAlert<M, R>(
	ui: SwiftUI,
	sheet: SheetOptions<Native.NoTextInput<M, R>>,
	confirmation: NonNullable<SheetOptions<Native.NoTextInput<M, R>>['confirmation']>
) {
	return ui
		.Host<M>()
		.key('confirmation')
		.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1})
		.children(
			ui
				.Alert<M>()
				.prop('isPresented', true)
				.prop('title', sheet.label)
				.children(
					ui.Slot<M>().prop('name', 'trigger').children(ui.Text<M>().prop('text', ' ')),
					ui
						.Slot<M>()
						.prop('name', 'actions')
						.children(
							sheet.dismiss(ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'Cancel'), 'buttonPress'),
							confirmation.confirm(
								ui.Button<M>().prop('buttonRole', 'destructive').prop('label', confirmation.action),
								'buttonPress'
							)
						),
					confirmation.message !== undefined &&
						ui.Slot<M>().prop('name', 'message').children(ui.Text<M>().prop('text', confirmation.message))
				)
		)
}

export function systemConfirmation<M, R>(ui: SwiftUI, sheet: Option.Option<SheetOptions<Native.NoTextInput<M, R>>>) {
	return pipe(
		sheet,
		Option.filter(open => open.open && open.pending !== true),
		Option.flatMap(open =>
			Option.map(Option.fromUndefinedOr(open.confirmation), confirmation => ({confirmation, open}))
		),
		Option.map(found => confirmationAlert<M, R>(ui, found.open, found.confirmation)),
		Option.getOrUndefined
	)
}
