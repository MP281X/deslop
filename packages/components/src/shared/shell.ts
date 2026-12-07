import {Option, pipe} from 'effect'

import type {Components} from '#src/shared/components.ts'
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
				Option.map(text => ui.notice(host, text)),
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
			readonly problem: string | undefined
		}
		readonly authenticate: Press
		// The app's own way out, when closing a selection would not leave the page it is on.
		readonly back?: Press
		readonly problem: {readonly back: boolean; readonly signIn: boolean; readonly text: string} | undefined
		readonly selection: Pick<Selection, 'back'>
		readonly signingIn: boolean
	},
	header?: C
) {
	const problem = screen.problem
	if (problem === undefined) return undefined
	const endRefused = !problem.back && !problem.signIn && screen.accountSignOut?.canEndRefusedSession === true
	const notice = screen.accountSignOut?.problem
	return problemScreen(host, ui, {
		header,
		signOut: Option.getOrUndefined(Option.liftPredicate(screen.accountSignOut, () => endRefused)),
		signOutProblem: Option.getOrUndefined(Option.liftPredicate(notice, text => text !== problem.text)),
		text: problem.text,
		...(problem.back ? {back: screen.back ?? screen.selection.back} : {}),
		...(problem.signIn ? {signIn: {press: screen.authenticate, running: screen.signingIn}} : {})
	})
}

// A sign-out the server did not confirm can leave an admitted account usable; keep the warning over the content.
export function accountNotice<H, C, S>(host: H, ui: Components<H, C, S>, text: string | undefined) {
	if (text === undefined) return undefined
	return ui.view(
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
		[ui.notice(host, text)]
	)
}

// An app's whole screen: the shell's problem when there is one, else its list beside its detail.
export function workspace<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	screen: Parameters<typeof shellProblem>[2] & {readonly id: string | undefined; readonly selection: Selection},
	options: Pick<ListOptions<C>, 'list'> &
		Pick<ListOptions<C>, 'detail'> &
		Pick<ListOptions<C>, 'sheet'> &
		Pick<ListOptions<C>, 'resizeList'>,
	header?: C
) {
	const problem = shellProblem(host, ui, screen, header)
	if (problem !== undefined) return problem
	return ui.listDetail(host, {
		...options,
		defaultId: options.detail === undefined ? undefined : screen.id,
		selection: screen.selection
	})
}
