import {Option, Predicate} from 'effect'

import type {Leaf} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import {SIGN_OUT_FAILED, failureAlert} from '#src/shared/components.ts'
import type {FailureAlertOptions, Press, QuestionOptions} from '#src/shared/model.ts'

// The system's alert over the whole screen, in Liquid Glass.
function systemAlert<M>(
	ui: SwiftUI,
	options: {
		readonly actions: readonly Leaf<M>[]
		readonly key: string
		readonly message?: string | undefined
		readonly title: string
	}
) {
	return ui
		.Alert<M>()
		.key(options.key)
		.prop('isPresented', true)
		.prop('title', options.title)
		.children(
			ui.Slot<M>().prop('name', 'trigger').children(ui.Text<M>().prop('text', '')),
			ui
				.Slot<M>()
				.prop('name', 'actions')
				.children(...options.actions),
			Predicate.isNotUndefined(options.message) &&
				ui.Slot<M>().prop('name', 'message').children(ui.Text<M>().prop('text', options.message))
		)
}

// A failed action: what failed as its title, the cause under it, OK, and Retry when asking again can help.
export function systemFailure<M>(ui: SwiftUI, alert: FailureAlertOptions) {
	return systemAlert<M>(ui, {
		actions: [
			alert.dismiss(
				ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'OK').prop('systemImage', 'checkmark'),
				'buttonPress'
			),
			...Option.toArray(
				Option.map(Option.fromUndefinedOr(alert.failure.retry), retry =>
					retry(ui.Button<M>().prop('label', 'Retry').prop('systemImage', 'arrow.clockwise'), 'buttonPress')
				)
			)
		],
		key: 'alert',
		message: alert.failure.cause,
		title: alert.label
	})
}

// A sign-out Gateway did not confirm can leave an admitted account usable: the system's alert says so, and OK keeps it closed until the problem changes.
export function accountAlert<M>(
	ui: SwiftUI,
	account: {readonly acknowledge: Press; readonly problem: Option.Option<string>}
) {
	return Option.getOrUndefined(
		Option.map(account.problem, cause =>
			systemFailure<M>(ui, failureAlert({cause, dismiss: account.acknowledge, title: SIGN_OUT_FAILED}))
		)
	)
}

// The question before something goes for good: Cancel, and the act in red.
export function systemQuestion<M>(ui: SwiftUI, question: QuestionOptions) {
	return systemAlert<M>(ui, {
		actions: [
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
		],
		key: 'question',
		title: question.title
	})
}
