import {Option, Struct, pipe} from 'effect'

import {SIGN_OUT} from '#src/shared/components.ts'
import type {Components, MessageOptions} from '#src/shared/components.ts'
import {NOT_FOUND} from '#src/shared/format.ts'
import type {Press, Selection} from '#src/shared/model.ts'

// The screen in place of an app's content when the shell finds a refusal or a sign-in to make, a link that leads nowhere, or the app has a read to retry.
export function problemScreen<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	problem: MessageOptions & {
		readonly back?: Press
		readonly retry?: Press
		// The app's sign-in, by the app's name, such as Deploy: a `sign-in` message draws as the app's sign-in screen, its cause as why the last attempt failed.
		readonly signIn?: {readonly app: string; readonly press: Press; readonly running: boolean}
		readonly signOut?: {readonly pending: boolean; readonly press: Press} | undefined
		readonly signOutProblem?: string | undefined
	}
) {
	return pipe(
		Option.fromUndefinedOr(problem.signIn),
		Option.filter(() => problem.kind === 'sign-in'),
		Option.match({
			onNone: () =>
				ui.layout(host, {
					content: ui.message(host, problem, [
						...pipe(
							Option.fromUndefinedOr(problem.retry),
							Option.map(press => ui.button(host, {label: 'Retry', press, symbol: 'arrow.clockwise'})),
							Option.toArray
						),
						...pipe(
							Option.fromUndefinedOr(problem.back),
							Option.map(press => ui.button(host, {label: 'Back', press, symbol: 'chevron.left'})),
							Option.toArray
						),
						...pipe(
							Option.fromUndefinedOr(problem.signOut),
							Option.map(action =>
								ui.button(host, {
									disabled: action.pending,
									label: SIGN_OUT.label,
									press: action.press,
									symbol: SIGN_OUT.symbol
								})
							),
							Option.toArray
						),
						...pipe(
							Option.fromUndefinedOr(problem.signOutProblem),
							Option.map(text => ui.notice(host, text)),
							Option.toArray
						)
					])
				}),
			onSome: signIn =>
				ui.layout(host, {
					content: ui.signIn(host, {
						app: signIn.app,
						// Why the last sign-in, or the sign-out before it, failed.
						failure: Option.orElse(Option.fromUndefinedOr(problem.cause), () =>
							Option.fromUndefinedOr(problem.signOutProblem)
						),
						press: signIn.press,
						running: signIn.running,
						signOut: Option.fromUndefinedOr(problem.signOut)
					})
				})
		})
	)
}

// The shell's problem as a message: a sign-in to make, or why the last one failed; a refusal; a link that leads nowhere.
function messageOf(problem: {
	readonly back: boolean
	readonly signIn: boolean
	readonly signInFailed: boolean
	readonly text: string
}) {
	if (problem.back) return {cause: problem.text, kind: 'missing', title: NOT_FOUND} satisfies MessageOptions
	if (problem.signIn && problem.signInFailed) {
		return {cause: problem.text, kind: 'sign-in', title: 'Couldn’t sign in'} satisfies MessageOptions
	}
	if (problem.signIn) return {kind: 'sign-in', title: problem.text} satisfies MessageOptions
	return {cause: problem.text, kind: 'refused', title: 'Access denied'} satisfies MessageOptions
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
		const signOut = Option.fromUndefinedOr(screen.accountSignOut)
		return problemScreen(host, ui, {
			...messageOf(problem),
			signOut: Option.getOrUndefined(
				Option.filter(signOut, action => !problem.back && !problem.signIn && action.canEndRefusedSession)
			),
			signOutProblem: pipe(
				signOut,
				Option.flatMap(Struct.get('problem')),
				Option.filter(text => text !== problem.text),
				Option.getOrUndefined
			),
			...(problem.back ? {back: screen.back ?? screen.selection.back} : {}),
			...(problem.signIn ? {signIn: {app: screen.appName, press: screen.authenticate, running: screen.signingIn}} : {})
		})
	})
}
