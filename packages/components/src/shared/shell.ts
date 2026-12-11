import {Option, pipe} from 'effect'

import type {Components, MessageOptions} from '#src/shared/components.ts'
import type {Press, Selection} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'

// The screen in place of an app's content when the shell finds a refusal or a sign-in to make, a link that leads nowhere, or the app has a read to retry.
export function problemScreen<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	problem: MessageOptions & {
		readonly back?: Press
		readonly retry?: Press
		readonly signIn?: {readonly press: Press; readonly running: boolean}
		readonly signOut?: {readonly pending: boolean; readonly press: Press} | undefined
		readonly signOutProblem?: string | undefined
	}
) {
	const signingIn = problem.signIn?.running === true
	return ui.layout(host, {
		content: ui.message(host, signingIn ? {kind: 'busy', title: 'Signing in…'} : problem, [
			...pipe(
				Option.fromUndefinedOr(problem.signIn),
				Option.filter(() => !signingIn),
				Option.map(signIn => ui.button(host, {label: 'Continue with GitHub', press: signIn.press})),
				Option.toArray
			),
			...pipe(
				Option.fromUndefinedOr(problem.retry),
				Option.map(press => ui.button(host, {label: 'Retry', press})),
				Option.toArray
			),
			...pipe(
				Option.fromUndefinedOr(problem.back),
				Option.map(press => ui.button(host, {label: 'Back', press})),
				Option.toArray
			),
			...pipe(
				Option.fromUndefinedOr(problem.signOut),
				Option.map(action => ui.button(host, {disabled: action.pending, label: 'Sign out', press: action.press})),
				Option.toArray
			),
			...pipe(
				Option.fromUndefinedOr(problem.signOutProblem),
				Option.map(text => ui.notice(host, text)),
				Option.toArray
			)
		])
	})
}

// The shell's problem as a message: a sign-in to make, or why the last one failed; a refusal; a link that leads nowhere.
function messageOf(problem: {
	readonly back: boolean
	readonly signIn: boolean
	readonly signInFailed: boolean
	readonly text: string
}) {
	if (problem.back) return {cause: problem.text, kind: 'missing', title: 'Not Found'} satisfies MessageOptions
	if (problem.signIn && problem.signInFailed) {
		return {cause: problem.text, kind: 'sign-in', title: 'Couldn’t Sign In'} satisfies MessageOptions
	}
	if (problem.signIn) return {kind: 'sign-in', title: problem.text} satisfies MessageOptions
	return {cause: problem.text, kind: 'refused', title: 'Access Denied'} satisfies MessageOptions
}

// The shell's own problem as a screen, if the app has one: its sign-in, its refusal, or its link that leads nowhere.
export function shellProblem<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	screen: {
		readonly accountSignOut?: {
			readonly canEndRefusedSession: boolean
			readonly pending: boolean
			readonly press: Press
			readonly problem: Option.Option<string>
		}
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
		const signOut = Option.fromUndefinedOr(screen.accountSignOut)
		return problemScreen(host, ui, {
			...messageOf(problem),
			signOut: Option.getOrUndefined(
				Option.filter(signOut, action => !problem.back && !problem.signIn && action.canEndRefusedSession)
			),
			signOutProblem: pipe(
				signOut,
				Option.flatMap(action => action.problem),
				Option.filter(text => text !== problem.text),
				Option.getOrUndefined
			),
			...(problem.back ? {back: screen.back ?? screen.selection.back} : {}),
			...(problem.signIn ? {signIn: {press: screen.authenticate, running: screen.signingIn}} : {})
		})
	})
}

// A sign-out the server did not confirm can leave an admitted account usable; the web keeps the warning over the content, where the iPhone shows `accountAlert`.
export function accountNotice<H, C, S>(host: H, ui: Components<H, C, S>, notice: Option.Option<string>) {
	return Option.map(notice, text =>
		ui.view(
			host,
			{
				style: {
					backgroundColor: colors.surface,
					borderColor: colors.rule,
					borderRadius: 8,
					borderWidth: 1,
					bottom: 40,
					left: 12,
					pointerEvents: 'none',
					position: 'absolute',
					right: 12,
					zIndex: 1
				}
			},
			[ui.notice(host, text)]
		)
	)
}
