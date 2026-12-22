import {Option} from 'effect'

import type {SwiftUI} from './swift-ui.ts'

import {SIGN_OUT_FAILED} from '#src/shared/components.ts'
import type {FailureOptions, Press} from '#src/shared/model.ts'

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
