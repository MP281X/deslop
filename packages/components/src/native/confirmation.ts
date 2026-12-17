import {Option} from 'effect'

import {Modifier} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import {SIGN_OUT_FAILED} from '#src/shared/components.ts'
import type {FailureOptions, Press, SFSymbol} from '#src/shared/model.ts'

// A failed action, as the system's alert over the whole screen in Liquid Glass: what failed as its title, the cause under it, OK, and Retry when asking again can help.
export function systemFailure<M>(ui: SwiftUI, title: string, dismiss: Press, failure: FailureOptions) {
	return ui
		.Alert<M>()
		.key('alert')
		.prop('isPresented', true)
		.prop('title', title)
		.children(
			ui.Slot<M>().prop('name', 'trigger').children(ui.Text<M>().prop('text', '')),
			ui
				.Slot<M>()
				.prop('name', 'actions')
				.children(
					dismiss(
						ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'OK').prop('systemImage', 'checkmark'),
						'buttonPress'
					),
					...Option.toArray(
						Option.map(Option.fromUndefinedOr(failure.retry), retry =>
							retry(ui.Button<M>().prop('label', 'Retry').prop('systemImage', 'arrow.clockwise'), 'buttonPress')
						)
					)
				),
			ui.Slot<M>().prop('name', 'message').children(ui.Text<M>().prop('text', failure.cause))
		)
}

// A sign-out Gateway did not confirm can leave an admitted account usable: the system's alert says so, and OK keeps it closed until the problem changes.
export function accountAlert<M>(
	ui: SwiftUI,
	account: {readonly acknowledge: Press; readonly problem: Option.Option<string>}
) {
	return Option.getOrUndefined(
		Option.map(account.problem, cause => systemFailure<M>(ui, SIGN_OUT_FAILED, account.acknowledge, {cause}))
	)
}

// A destructive action asked from a button or a row's swipe: the question, the action in red, and the press that confirms it or closes the dialog.
export type AnchoredConfirmation = {
	readonly action: string
	readonly asked: boolean
	readonly confirm: Press
	readonly dismiss: Press
	// The action's SF Symbol beside its word, such as `trash` for Delete.
	readonly symbol: SFSymbol
	readonly title: string
}

// The question before a destructive action, as the system's glass dialog grown out of what asked, never a centred alert over the whole screen. The trigger stays wrapped whether or not it asks, so its row keeps its identity. A question whose action was withdrawn since, such as a delete when the connection drops, stays open with only Cancel answering.
export function confirmFrom<M>(
	ui: SwiftUI,
	trigger: Leaf<M>,
	confirmation: AnchoredConfirmation & {readonly message?: string; readonly withdrawn?: boolean}
) {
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
			...Option.toArray(
				Option.map(Option.fromUndefinedOr(confirmation.message), message =>
					ui.Slot<M>().prop('name', 'message').children(ui.Text<M>().prop('text', message))
				)
			),
			ui
				.Slot<M>()
				.prop('name', 'actions')
				.children(
					confirmation.confirm(
						ui
							.Button<M>()
							.prop('buttonRole', 'destructive')
							.prop('label', confirmation.action)
							.prop('systemImage', confirmation.symbol)
							.prop('modifiers', [Modifier.cases.disabled.make({disabled: confirmation.withdrawn === true})]),
						'buttonPress'
					),
					confirmation.dismiss(
						ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'Cancel').prop('systemImage', 'xmark'),
						'buttonPress'
					)
				)
		)
}
