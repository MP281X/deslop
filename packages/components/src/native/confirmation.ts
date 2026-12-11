import type {Native} from '@effect/ui-native'

import {Option, pipe} from 'effect'

import type {Leaf} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {FailureOptions, Press, SheetOptions} from '#src/shared/model.ts'

// The system's alert over the whole screen, in Liquid Glass: its title, its one-line message, and its buttons.
function systemAlert<M>(
	ui: SwiftUI,
	options: {readonly message: Option.Option<string>; readonly title: string},
	actions: readonly Native.NoTextInput<M>[]
) {
	return ui
		.Host<M>()
		.key('alert')
		.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1})
		.children(
			ui
				.Alert<M>()
				.prop('isPresented', true)
				.prop('title', options.title)
				.children(
					ui.Slot<M>().prop('name', 'trigger').children(ui.Text<M>().prop('text', ' ')),
					ui
						.Slot<M>()
						.prop('name', 'actions')
						.children(...actions),
					...Option.toArray(
						Option.map(options.message, text =>
							ui.Slot<M>().prop('name', 'message').children(ui.Text<M>().prop('text', text))
						)
					)
				)
		)
}

// A failed action, as the system's alert: what failed as its title, the cause under it, OK, and Retry when asking again can help.
function failureAlert<M>(ui: SwiftUI, title: string, dismiss: Press, failure: FailureOptions) {
	return systemAlert<M>(ui, {message: Option.some(failure.cause), title}, [
		dismiss(ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'OK'), 'buttonPress'),
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(failure.retry), retry =>
				retry(ui.Button<M>().prop('label', 'Retry'), 'buttonPress')
			)
		)
	])
}

// A sheet's destructive action asks first, as the system's alert over it: Cancel, then the action in red. A failure is an alert too, never a sheet.
export function systemConfirmation<M, R>(ui: SwiftUI, sheet: Option.Option<SheetOptions<Native.NoTextInput<M, R>>>) {
	return pipe(
		sheet,
		Option.filter(open => open.open && open.pending !== true),
		Option.flatMap(open => {
			if (open.failure !== undefined) return Option.some(failureAlert<M>(ui, open.label, open.dismiss, open.failure))
			return Option.map(Option.fromUndefinedOr(open.confirmation), confirmation =>
				systemAlert<M>(ui, {message: Option.fromUndefinedOr(confirmation.message), title: open.label}, [
					open.dismiss(ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'Cancel'), 'buttonPress'),
					confirmation.confirm(
						ui.Button<M>().prop('buttonRole', 'destructive').prop('label', confirmation.action),
						'buttonPress'
					)
				])
			)
		}),
		Option.getOrUndefined
	)
}

// A sign-out Auth did not confirm can leave an admitted account usable: the system's alert says so, and OK keeps it closed until the problem changes.
export function accountAlert<M>(
	ui: SwiftUI,
	account: {readonly acknowledge: Press; readonly problem: Option.Option<string>}
) {
	return Option.getOrUndefined(
		Option.map(account.problem, cause =>
			failureAlert<M>(ui, 'Couldn’t Finish Signing Out', account.acknowledge, {cause})
		)
	)
}

// A destructive action asked from a button or a row's swipe: the question, the action in red, and the press that confirms it or closes the dialog.
export type AnchoredConfirmation = {
	readonly action: string
	readonly asked: boolean
	readonly confirm: Press
	readonly dismiss: Press
	readonly title: string
}

// The question before a destructive action, as the system's glass dialog grown out of what asked, never a centred alert over the whole screen. The trigger stays wrapped whether or not it asks, so its row keeps its identity.
export function confirmFrom<M>(ui: SwiftUI, trigger: Leaf<M>, confirmation: AnchoredConfirmation) {
	return confirmation
		.dismiss(
			ui
				.Confirmation<M>()
				.prop('title', confirmation.title)
				.prop('titleVisibility', 'visible')
				.prop('isPresented', confirmation.asked),
			'isPresentedChange'
		)
		.children(
			ui.Slot<M>().prop('name', 'trigger').children(trigger),
			ui
				.Slot<M>()
				.prop('name', 'actions')
				.children(
					confirmation.confirm(
						ui.Button<M>().prop('buttonRole', 'destructive').prop('label', confirmation.action),
						'buttonPress'
					),
					confirmation.dismiss(ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'Cancel'), 'buttonPress')
				)
		)
}
