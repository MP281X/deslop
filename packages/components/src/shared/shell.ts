import {Option} from 'effect'

import {SIGN_OUT} from '#src/shared/components.ts'
import type {Components} from '#src/shared/components.ts'
import {NOT_FOUND} from '#src/shared/format.ts'
import type {Press, Selection} from '#src/shared/model.ts'

// What stands in place of an app's content: `signIn` a sign-in, `back` a link that leads nowhere, `waiting` an account to approve, and none of them a refusal.
export type ShellProblem = {
	readonly back: boolean
	readonly signIn: boolean
	readonly signInFailed: boolean
	readonly text: string
	readonly waiting: boolean
}

// The shell's own problem as the screen in place of an app's content, if the app has one: its sign-in, its refusal, its wait for approval, or its link that leads nowhere.
export function shellProblem<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	screen: {
		readonly accountSignOut: {readonly press: Press}
		// The app's name, such as Deploy, which its sign-in leads with.
		readonly appName: string
		readonly authenticate: Press
		// The app's own way out, when closing a selection would not leave the page it is on.
		readonly back?: Press
		readonly problem: Option.Option<ShellProblem>
		readonly selection: Pick<Selection, 'back'>
		readonly signingIn: boolean
	}
) {
	return Option.map(screen.problem, problem => {
		if (problem.signIn) {
			return ui.layout(host, {
				content: ui.signIn(host, {
					app: screen.appName,
					// Why the last sign-in, or the sign-out before it, failed.
					failure: problem.signInFailed ? Option.some(problem.text) : Option.none(),
					press: screen.authenticate,
					running: screen.signingIn
				})
			})
		}
		if (problem.back) {
			return ui.layout(host, {
				content: ui.message(host, {cause: problem.text, kind: 'missing', title: NOT_FOUND}, [
					ui.button(host, {label: 'Back', press: screen.back ?? screen.selection.back, symbol: 'chevron.left'})
				])
			})
		}
		// Whoever is not let in may have signed in with the wrong account.
		return ui.layout(host, {
			content: ui.message(
				host,
				problem.waiting
					? {kind: 'waiting', title: problem.text}
					: {cause: problem.text, kind: 'refused', title: 'Access denied'},
				[ui.button(host, {...SIGN_OUT, press: screen.accountSignOut.press})]
			)
		})
	})
}
