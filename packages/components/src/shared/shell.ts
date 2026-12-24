import {Option, pipe} from 'effect'

import {SIGN_OUT} from '#src/shared/components.ts'
import type {Components} from '#src/shared/components.ts'
import {NOT_FOUND} from '#src/shared/format.ts'
import type {AccountSignOut, Press, Selection} from '#src/shared/model.ts'

// The shell's own problem as the screen in place of an app's content, if the app has one: its sign-in, its refusal, or its link that leads nowhere.
export function shellProblem<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	screen: {
		readonly accountSignOut: AccountSignOut
		// The app's name, such as Deploy, which its sign-in leads with.
		readonly appName: string
		readonly authenticate: Press
		// The app's own way out, when closing a selection would not leave the page it is on.
		readonly back?: Press
		readonly problem: Option.Option<{
			readonly back: boolean
			readonly signIn: boolean
			readonly signInFailed: boolean
			readonly text: string
		}>
		readonly selection: Pick<Selection, 'back'>
		readonly signingIn: boolean
	}
) {
	return Option.map(screen.problem, problem => {
		const signOutProblem = Option.filter(screen.accountSignOut.problem, text => text !== problem.text)
		if (problem.signIn) {
			return ui.layout(host, {
				content: ui.signIn(host, {
					app: screen.appName,
					// Why the last sign-in, or the sign-out before it, failed.
					failure: problem.signInFailed ? Option.some(problem.text) : signOutProblem,
					press: screen.authenticate,
					running: screen.signingIn
				})
			})
		}
		return ui.layout(host, {
			content: ui.message(
				host,
				problem.back
					? {cause: problem.text, kind: 'missing', title: NOT_FOUND}
					: {cause: problem.text, kind: 'refused', title: 'Access denied'},
				[
					...(problem.back
						? [ui.button(host, {label: 'Back', press: screen.back ?? screen.selection.back, symbol: 'chevron.left'})]
						: []),
					...(!problem.back && screen.accountSignOut.canEndRefusedSession
						? [
								ui.button(host, {
									...SIGN_OUT,
									disabled: screen.accountSignOut.pending,
									press: screen.accountSignOut.press
								})
							]
						: []),
					...pipe(
						signOutProblem,
						Option.map(text => ui.notice(host, text)),
						Option.toArray
					)
				]
			)
		})
	})
}
