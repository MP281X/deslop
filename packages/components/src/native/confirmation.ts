import {Option} from 'effect'

import type {Leaf} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import {SIGN_OUT_FAILED} from '#src/shared/components.ts'
import type {FailureOptions, Press, QuestionOptions} from '#src/shared/model.ts'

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

// The question before something goes for good, as the system's alert: Cancel, and the act in red. One asked inside a sheet takes the button that asks as its `trigger`, so the alert stands over the sheet.
export function systemQuestion<M>(
	ui: SwiftUI,
	question: QuestionOptions,
	trigger: Leaf<M> = ui.Text<M>().prop('text', '')
) {
	return ui
		.Alert<M>()
		.key('question')
		.prop('isPresented', true)
		.prop('title', question.title)
		.children(
			ui.Slot<M>().prop('name', 'trigger').children(trigger),
			ui
				.Slot<M>()
				.prop('name', 'actions')
				.children(
					question.dismiss(
						ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'Cancel').prop('systemImage', 'xmark'),
						'buttonPress'
					),
					question.confirm(
						ui
							.Button<M>()
							.prop('buttonRole', 'destructive')
							.prop('label', question.act.label)
							.prop('systemImage', question.act.symbol),
						'buttonPress'
					)
				)
		)
}
