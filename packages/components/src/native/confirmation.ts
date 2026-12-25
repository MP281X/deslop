import {Option, Predicate} from 'effect'

import type {Leaf} from './pane.ts'
import {pagePart} from './sidebar.ts'
import type {SwiftUI} from './swift-ui.ts'

import {failureAlert} from '#src/shared/components.ts'
import type {AccountSignOut, FailureAlertOptions, Press, QuestionOptions} from '#src/shared/model.ts'

// The system's alert over the whole screen, in Liquid Glass, once what stands there has closed, the alert before it too: iOS drops one asked for sooner.
function systemAlert<M>(
	ui: SwiftUI,
	options: {
		readonly actions: readonly Leaf<M>[]
		readonly key: string
		readonly message?: string | undefined
		readonly title: string
	}
) {
	const alert = ui
		.Alert<M>()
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
	return pagePart<M>().key(options.key).prop('over', true).children(alert)
}

// A failed action: what failed as its title, the cause under it, and OK.
export function systemFailure<M>(ui: SwiftUI, alert: FailureAlertOptions) {
	return systemAlert<M>(ui, {
		actions: [
			alert.dismiss(
				ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'OK').prop('systemImage', 'checkmark'),
				'buttonPress'
			)
		],
		// One failure can follow another: each is an alert of its own.
		key: alert.label,
		message: alert.cause,
		title: alert.label
	})
}

// A sign-in over what the iPhone kept can fail, and a sign-out Gateway did not confirm can leave an admitted account usable: the system's alert says so, until he presses OK.
export function accountAlert<M>(
	ui: SwiftUI,
	account: {readonly acknowledge: Press; readonly problem: AccountSignOut['problem']}
) {
	return Option.getOrUndefined(
		Option.map(account.problem, problem =>
			systemFailure<M>(ui, failureAlert({cause: problem.text, dismiss: account.acknowledge, title: problem.title}))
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
		// Its title follows live data while it stands open.
		key: 'question',
		title: question.title
	})
}
