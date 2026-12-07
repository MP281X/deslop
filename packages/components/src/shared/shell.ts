import {Option, pipe} from 'effect'

import type {Components, ListDetailDrawing} from '#src/shared/components.ts'
import type {ListOptions, Press, Selection} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'

// The screen in place of an app's content when the shell finds a refusal or a sign-in to make, a link that leads nowhere, or the app has a read to retry.
export function problemScreen<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	problem: {
		readonly back?: Press
		readonly header?: C | undefined
		readonly retry?: Press
		readonly signIn?: {readonly press: Press; readonly running: boolean}
		readonly signOut?: {readonly pending: boolean; readonly press: Press} | undefined
		readonly signOutProblem?: string | undefined
		readonly text: string
	}
) {
	const signingIn = problem.signIn?.running === true
	return ui.layout(host, {
		content: ui.message(host, signingIn ? 'Signing in…' : problem.text, [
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
				Option.map(text => ui.notice(host, text, Option.none())),
				Option.toArray
			)
		]),
		header: problem.header
	})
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
		readonly problem: Option.Option<{readonly back: boolean; readonly signIn: boolean; readonly text: string}>
		readonly selection: Pick<Selection, 'back'>
		readonly signingIn: boolean
	},
	header: Option.Option<C>
) {
	return Option.map(screen.problem, problem => {
		const signOut = Option.fromUndefinedOr(screen.accountSignOut)
		return problemScreen(host, ui, {
			header: Option.getOrUndefined(header),
			signOut: Option.getOrUndefined(
				Option.filter(signOut, action => !problem.back && !problem.signIn && action.canEndRefusedSession)
			),
			signOutProblem: pipe(
				signOut,
				Option.flatMap(action => action.problem),
				Option.filter(text => text !== problem.text),
				Option.getOrUndefined
			),
			text: problem.text,
			...(problem.back ? {back: screen.back ?? screen.selection.back} : {}),
			...(problem.signIn ? {signIn: {press: screen.authenticate, running: screen.signingIn}} : {})
		})
	})
}

// A sign-out the server did not confirm can leave an admitted account usable; keep the warning over the content.
export function accountNotice<H, C, S>(host: H, ui: Components<H, C, S>, notice: Option.Option<string>) {
	return Option.map(notice, text =>
		ui.view(
			host,
			{
				style: {
					backgroundColor: colors.surface,
					borderRadius: 8,
					bottom: 40,
					left: 12,
					pointerEvents: 'none',
					position: 'absolute',
					right: 12,
					zIndex: 1
				}
			},
			[ui.notice(host, text, Option.none())]
		)
	)
}

// An app's whole screen: the shell's problem when there is one, else its list beside its detail.
export function workspace<H, C, S>(
	host: H,
	ui: Components<H, C, S> & ListDetailDrawing<H, C, S>,
	screen: Parameters<typeof shellProblem>[2] & {readonly id: Option.Option<string>; readonly selection: Selection},
	options: Pick<ListOptions<C>, 'list'> &
		Pick<ListOptions<C>, 'detail'> &
		Pick<ListOptions<C>, 'sheet'> &
		Pick<ListOptions<C>, 'resizeList'>,
	header: Option.Option<C>
) {
	return Option.getOrElse(shellProblem(host, ui, screen, header), () =>
		ui.listDetail(host, {
			...options,
			defaultId: options.detail === undefined ? undefined : Option.getOrUndefined(screen.id),
			selection: screen.selection
		})
	)
}
